BEGIN;

-- A published auction can disappear only while upcoming and before any
-- participation or payment history exists. The audit survives the deletion.
CREATE FUNCTION public.can_delete_upcoming_auction(auction public."Auction") RETURNS boolean
LANGUAGE sql VOLATILE SET search_path=public,pg_temp AS $$
  SELECT COALESCE(
    (auction)."publishedAt" <= checked.now AND (auction).status IN ('SCHEDULED','LIVE')
      AND (auction)."startsAt" > checked.now AND (auction)."endsAt" > (auction)."startsAt"
      AND (auction)."acceptedBidCount" = 0 AND (auction)."bidSequence" = 0
      AND NOT EXISTS (SELECT 1 FROM "Bid" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "AuctionHold" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "BidBatchOrder" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "ChapaCheckout" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "ArifPayCheckout" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "AuctionSettlement" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "PublicAuctionResult" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "WinnerPresentation" WHERE "auctionId"=(auction).id)
      AND NOT EXISTS (SELECT 1 FROM "FulfillmentCase" WHERE "auctionId"=(auction).id), false)
  FROM (SELECT clock_timestamp() AT TIME ZONE 'UTC' AS now) checked;
$$;
REVOKE ALL ON FUNCTION public.can_delete_upcoming_auction(public."Auction") FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lowwin_runtime') THEN
    GRANT EXECUTE ON FUNCTION public.can_delete_upcoming_auction(public."Auction") TO lowwin_runtime;
  END IF;
END;
$$;

CREATE FUNCTION public.guard_published_auction_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF OLD."publishedAt" IS NOT NULL AND (
    NOT public.can_delete_upcoming_auction(OLD) OR NOT EXISTS (
      SELECT 1 FROM "AdminAudit" audit
      JOIN "user" u ON u.id=audit."actorId"
      JOIN "StaffMember" s ON s."userId"=u.id
      WHERE audit.target=OLD.id AND audit.action='DELETEUPCOMING'
        AND audit.xmin::text::bigint=txid_current() % 4294967296
        AND audit.details->'before'->>'code'=OLD.code
        AND u.role='admin' AND u."emailVerified" AND u."telegramId" IS NULL AND s.active
    )
  ) THEN
    RAISE EXCEPTION 'Only an audited, unused upcoming auction can be deleted' USING ERRCODE='LW001';
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER guard_published_auction_delete BEFORE DELETE ON "Auction"
  FOR EACH ROW EXECUTE FUNCTION public.guard_published_auction_delete();

-- Clean up listing configuration with its parent. Financial and outcome
-- foreign keys continue to restrict deletion.
DO $$
DECLARE
  child record;
BEGIN
  FOR child IN SELECT c.conrelid::regclass AS relation,c.conname,c.confupdtype
    FROM pg_constraint c
    WHERE c.contype='f' AND c.confrelid='public."Auction"'::regclass
      AND c.conrelid IN ('public."AuctionDraft"'::regclass,'public."AuctionTerms"'::regclass,
        'public."AuctionFeeRevision"'::regclass,'public."AuctionControlRevision"'::regclass,
        'public."AuctionPolicyTransition"'::regclass,'public."AuctionFavorite"'::regclass)
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I, ADD CONSTRAINT %I
      FOREIGN KEY ("auctionId") REFERENCES public."Auction"(id) ON DELETE CASCADE%s',
      child.relation,child.conname,child.conname,
      CASE WHEN child.confupdtype='c' THEN ' ON UPDATE CASCADE' ELSE '' END);
  END LOOP;
END;
$$;

CREATE FUNCTION public.guard_auction_config_delete() RETURNS trigger
LANGUAGE plpgsql SET search_path=public,pg_temp AS $$
BEGIN
  IF pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM "Auction" WHERE id=OLD."auctionId") THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Auction configuration cannot be deleted directly';
END;
$$;

DROP TRIGGER immutable_auction_terms ON "AuctionTerms";
CREATE TRIGGER immutable_auction_terms BEFORE UPDATE ON "AuctionTerms"
  FOR EACH ROW EXECUTE FUNCTION protect_v5_terms_transition();

DROP TRIGGER immutable_auction_fee_revision ON "AuctionFeeRevision";
CREATE TRIGGER immutable_auction_fee_revision BEFORE UPDATE ON "AuctionFeeRevision"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_change();

DROP TRIGGER immutable_auction_control_revision ON "AuctionControlRevision";
CREATE TRIGGER immutable_auction_control_revision BEFORE UPDATE ON "AuctionControlRevision"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_change();

DROP TRIGGER v5_immutable ON "AuctionPolicyTransition";
CREATE TRIGGER v5_immutable BEFORE UPDATE ON "AuctionPolicyTransition"
  FOR EACH ROW EXECUTE FUNCTION reject_immutable_change();

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['AuctionTerms','AuctionFeeRevision','AuctionControlRevision','AuctionPolicyTransition']
  LOOP
    EXECUTE format('CREATE TRIGGER guard_auction_config_delete BEFORE DELETE ON %I FOR EACH ROW EXECUTE FUNCTION public.guard_auction_config_delete()',table_name);
  END LOOP;
END;
$$;

-- Catalog edits may move an open listing to the product's new category.
-- Prize changes still require the original replacement revision.
CREATE OR REPLACE FUNCTION protect_published_auction() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  checked_at timestamp;
BEGIN
  IF OLD."publishedAt" IS NOT NULL THEN
    IF NEW."startsAt" IS DISTINCT FROM OLD."startsAt" THEN
      checked_at := clock_timestamp() AT TIME ZONE 'UTC';
      IF NOT (
        OLD.status IN ('SCHEDULED', 'LIVE')
        AND NEW.status = OLD.status
        AND OLD."publishedAt" <= checked_at
        AND OLD."startsAt" IS NOT NULL
        AND OLD."startsAt" > checked_at
        AND OLD."endsAt" IS NOT NULL
        AND OLD."endsAt" > OLD."startsAt"
        AND NEW."startsAt" IS NOT NULL
        AND NEW."startsAt" > checked_at
        AND NEW."startsAt" < OLD."startsAt"
        AND NEW."endsAt" IS NOT DISTINCT FROM OLD."endsAt"
        AND OLD."acceptedBidCount" = 0
        AND NEW."acceptedBidCount" = OLD."acceptedBidCount"
        AND NEW."controlVersion" = OLD."controlVersion" + 1
        AND NOT EXISTS (SELECT 1 FROM "AuctionSettlement" WHERE "auctionId" = OLD.id)
        AND NOT EXISTS (SELECT 1 FROM "PublicAuctionResult" WHERE "auctionId" = OLD.id)
        AND EXISTS (
          SELECT 1 FROM "AuctionControlRevision" r
          JOIN "user" u ON u.id = r."actorId"
          JOIN "StaffMember" s ON s."userId" = u.id
          WHERE r."auctionId" = OLD.id
            AND r.version = NEW."controlVersion"
            AND r.kind = 'START_TIME'
            AND (r."before"->>'startsAt')::timestamptz = (OLD."startsAt" AT TIME ZONE 'UTC')
            AND (r."after"->>'startsAt')::timestamptz = (NEW."startsAt" AT TIME ZONE 'UTC')
            AND length(btrim(r.reason)) > 0
            AND u.role = 'admin' AND u."emailVerified" AND u."telegramId" IS NULL AND s.active
        )
      ) THEN
        RAISE EXCEPTION 'Published auction start time requires a matching control revision while upcoming';
      END IF;
    END IF;

    IF NEW."endsAt" IS DISTINCT FROM OLD."endsAt" THEN
      checked_at := clock_timestamp() AT TIME ZONE 'UTC';
      IF NOT (
        OLD.status IN ('LIVE', 'SCHEDULED')
        AND NEW."endsAt" IS NOT NULL
        AND NEW."startsAt" IS NOT NULL
        AND NEW."endsAt" > NEW."startsAt"
        AND NEW."endsAt" >= checked_at + INTERVAL '5 minutes'
        AND NEW."controlVersion" = OLD."controlVersion" + 1
        AND EXISTS (
          SELECT 1 FROM "AuctionTerms" t
          JOIN "AuctionControlRevision" r ON r."auctionId" = t."auctionId"
          WHERE t."auctionId" = OLD.id
            AND NEW."endsAt" <= COALESCE(t."publishedEndsAt", OLD."endsAt")
              + t."maxExtensionMinutes" * INTERVAL '1 minute'
            AND r.version = NEW."controlVersion"
            AND r.kind = 'DEADLINE'
            AND (r."before"->>'endsAt')::timestamptz = (OLD."endsAt" AT TIME ZONE 'UTC')
            AND (r."after"->>'endsAt')::timestamptz = (NEW."endsAt" AT TIME ZONE 'UTC')
            AND (
              NEW."endsAt" >= OLD."endsAt" OR OLD."acceptedBidCount" = 0
              OR (t."allowPaidShortening" AND NEW."endsAt" >=
                checked_at + t."shortenNoticeMinutes" * INTERVAL '1 minute')
              OR (
                NOT t."allowPaidShortening"
                AND OLD."endsAt" > checked_at
                AND r."after" @> '{"paidShorteningOverride":true}'::jsonb
                AND r."after"->>'overrideConfirmation' = OLD.code
                AND length(btrim(r.reason)) > 0
                AND NOT EXISTS (SELECT 1 FROM "AuctionSettlement" WHERE "auctionId" = OLD.id)
                AND NOT EXISTS (SELECT 1 FROM "PublicAuctionResult" WHERE "auctionId" = OLD.id)
                AND EXISTS (
                  SELECT 1 FROM "user" u
                  JOIN "StaffMember" s ON s."userId" = u.id
                  WHERE u.id = r."actorId" AND u.role = 'admin' AND u."emailVerified"
                    AND u."telegramId" IS NULL AND s.active
                )
              )
            )
        )
      ) THEN
        RAISE EXCEPTION 'Published auction deadline requires a matching control revision';
      END IF;
    END IF;

    IF NEW.slug IS DISTINCT FROM OLD.slug AND NOT (
      OLD.status = 'CANCELLED'
      AND NEW.status = 'CANCELLED'
      AND NEW.slug IS NULL
      AND NEW.featured = false
      AND NEW."controlVersion" = OLD."controlVersion" + 1
      AND EXISTS (
        SELECT 1 FROM "AuctionControlRevision" r
        WHERE r."auctionId" = OLD.id
          AND r.version = NEW."controlVersion"
          AND r.kind = 'PRESENTATION'
          AND r."before"->>'publicSlug' = OLD.slug
          AND r."after"->>'publicSlug' IS NULL
      )
    ) THEN
      RAISE EXCEPTION 'Published auction public page requires a matching control revision';
    END IF;

    IF NEW."productId" IS DISTINCT FROM OLD."productId" OR NEW."categoryId" IS DISTINCT FROM OLD."categoryId" THEN
      checked_at := clock_timestamp() AT TIME ZONE 'UTC';
      IF (
        OLD.status IN ('SCHEDULED', 'LIVE')
        AND OLD."publishedAt" <= checked_at
        AND OLD."startsAt" IS NOT NULL
        AND OLD."endsAt" > OLD."startsAt"
        AND OLD."endsAt" > checked_at
        AND OLD."productId" IS NOT NULL
        AND NEW."controlVersion" = OLD."controlVersion" + 1
        AND (to_jsonb(NEW) - ARRAY['productId','categoryId','presentation','controlVersion'])
          = (to_jsonb(OLD) - ARRAY['productId','categoryId','presentation','controlVersion'])
        AND NOT EXISTS (SELECT 1 FROM "AuctionSettlement" WHERE "auctionId" = OLD.id)
        AND NOT EXISTS (SELECT 1 FROM "PublicAuctionResult" WHERE "auctionId" = OLD.id)
        AND EXISTS (
          SELECT 1 FROM "AuctionControlRevision" r
          JOIN "user" u ON u.id = r."actorId"
          JOIN "StaffMember" s ON s."userId" = u.id
          JOIN "Product" p ON p.id = NEW."productId"
          JOIN "Category" c ON c.id = p."categoryId"
          WHERE r."auctionId" = OLD.id
            AND r.version = NEW."controlVersion"
            AND r.kind = CASE WHEN NEW."productId" IS DISTINCT FROM OLD."productId"
              THEN 'PRODUCT_REPLACEMENT' ELSE 'PRESENTATION' END
            -- xmin is the 32-bit transaction ID. Require an audit revision
            -- inserted by this update's transaction, not an older record.
            AND r.xmin::text::bigint = txid_current() % 4294967296
            AND r."before"->>'productId' = OLD."productId"
            AND (r."before"->>'categoryId') IS NOT DISTINCT FROM OLD."categoryId"
            AND r."before"->'presentation' = COALESCE(OLD.presentation, 'null'::jsonb)
            AND r."after"->>'productId' = NEW."productId"
            AND r."after"->>'categoryId' = NEW."categoryId"
            AND r."after"->>'confirmation' = OLD.code
            AND r."after"->'presentation' = NEW.presentation
            AND length(btrim(r.reason)) > 0
            AND u.role = 'admin' AND u."emailVerified" AND u."telegramId" IS NULL AND s.active
            AND p.visible AND p."isDemo" = OLD."isDemo"
            AND c.id = NEW."categoryId" AND c.visible AND NOT c."requiresEligibilityReview"
            AND NEW.presentation = jsonb_build_object(
              'title', p.title, 'titleAm', p."titleAm",
              'description', p.description, 'descriptionAm', p."descriptionAm",
              'condition', p.condition, 'conditionAm', p."conditionAm",
              'images', (
                SELECT jsonb_agg(jsonb_build_object(
                  'path', i.path, 'alt', i.alt,
                  'sourceType', i."sourceType", 'sourceCredit', i."sourceCredit"
                ) ORDER BY i."sortOrder", i.id)
                FROM "ProductImage" i WHERE i."productId" = p.id
              )
            )
            AND EXISTS (SELECT 1 FROM "ProductImage" WHERE "productId" = p.id)
        )
      ) IS NOT TRUE THEN
        RAISE EXCEPTION 'Published auction product replacement requires a matching current control revision';
      END IF;
    END IF;

    IF NEW.id <> OLD.id OR NEW.code <> OLD.code
      OR NEW."publishedAt" IS DISTINCT FROM OLD."publishedAt"
      OR NEW."isDemo" <> OLD."isDemo"
      OR NEW."isSettlementFixture" <> OLD."isSettlementFixture"
      OR NEW."fulfillmentSummary" IS DISTINCT FROM OLD."fulfillmentSummary"
      OR NEW."fulfillmentRegion" IS DISTINCT FROM OLD."fulfillmentRegion"
    THEN
      RAISE EXCEPTION 'Published auction schedule and identity are immutable';
    END IF;
  END IF;

  IF OLD.status IN ('CLOSED', 'CANCELLED') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'Terminal auction cannot reopen or change outcome';
  END IF;
  RETURN NEW;
END;
$$;

COMMIT;
