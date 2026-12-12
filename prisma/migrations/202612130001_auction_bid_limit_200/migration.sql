BEGIN;
SET LOCAL lock_timeout='10s';

-- Serialize with bid acceptance, settlement and admin edits before changing terms.
SELECT pg_advisory_xact_lock(hashtextextended('lowwin:auction-maintenance',0));
LOCK TABLE "Auction" IN EXCLUSIVE MODE;

ALTER TABLE "AuctionTerms" ALTER COLUMN "maxDistinctBids" SET DEFAULT 200;
ALTER TABLE "AuctionTerms" DROP CONSTRAINT auction_terms_range_check;
ALTER TABLE "AuctionTerms" ADD CONSTRAINT auction_terms_range_check CHECK (
  version >= 1 AND "minPoints" >= 1
  AND ("maxPoints" IS NOT NULL OR "ruleVersion" IN ('lowest-unique-v3','lowest-unique-v4','lowest-unique-v5'))
  AND ("maxPoints" IS NULL OR ("maxPoints" >= "minPoints" AND ("maxPoints"-"minPoints") % "stepPoints" = 0))
  AND "stepPoints" >= CASE WHEN "ruleVersion" IN ('lowest-unique-v3','lowest-unique-v4','lowest-unique-v5') THEN 0.01 ELSE 1 END
  AND "entryFeePoints" >= 0
  AND ("maxDistinctBids" = 100 OR ("ruleVersion" = 'lowest-unique-v5' AND "maxDistinctBids" = 200))
  AND ("ruleVersion" NOT IN ('lowest-unique-v4','lowest-unique-v5') OR "maxPoints" IS NULL)
);

CREATE OR REPLACE FUNCTION guard_new_rule_terms() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE a "Auction"%ROWTYPE;
BEGIN
 SELECT * INTO a FROM "Auction" WHERE id=NEW."auctionId" FOR UPDATE;
 IF NEW."ruleVersion" IN ('lowest-unique-v2','lowest-unique-v3','lowest-unique-v4','lowest-unique-v5') THEN
  IF NEW."minParticipants"<>2 OR a."publishedAt" IS NOT NULL OR EXISTS(SELECT 1 FROM "Bid" WHERE "auctionId"=a.id) THEN
   RAISE EXCEPTION 'V2 requires two participants and must be frozen before publication';
  END IF;
 ELSIF NEW."ruleVersion"<>'lowest-unique-v1' OR NEW."minParticipants"<>0 THEN
  RAISE EXCEPTION 'Unsupported frozen rule';
 END IF;
 IF NEW."ruleVersion" IN ('lowest-unique-v3','lowest-unique-v4','lowest-unique-v5') THEN
  IF NEW."minPoints"<>1 OR NEW."stepPoints"<>0.01 THEN
   RAISE EXCEPTION 'Decimal auctions require a 1.00 minimum and cent steps';
  END IF;
 ELSIF NEW."minPoints"<>trunc(NEW."minPoints") OR NEW."maxPoints"<>trunc(NEW."maxPoints")
   OR NEW."stepPoints"<>trunc(NEW."stepPoints") OR NEW."entryFeePoints"<>trunc(NEW."entryFeePoints") THEN
  RAISE EXCEPTION 'Legacy auction terms require whole ETB';
 END IF;
 RETURN NEW;
END $$;

INSERT INTO "AuctionControlRevision"(id,"auctionId",version,kind,before,after,"actorId",reason,"operationKey")
SELECT gen_random_uuid()::text,a.id,a."controlVersion"+1,'BIDDING_POLICY',to_jsonb(t),
 to_jsonb(t)||jsonb_build_object('maxDistinctBids',200,'noWinnerTerms',replace(t."noWinnerTerms",'Up to 100 different numbers per person','Up to 200 different numbers per person')),
 'operator:auction-bid-limit-200','Raise the total distinct bid limit per participant to 200. Earlier bids count toward the new total.','bid-limit-200:'||a.id
FROM "Auction" a JOIN "AuctionTerms" t ON t."auctionId"=a.id
WHERE a.status IN ('LIVE','SCHEDULED') AND a."publishedAt" IS NOT NULL
 AND a."endsAt">transaction_timestamp() AT TIME ZONE 'UTC' AND NOT a."isDemo" AND a."testRunId" IS NULL
 AND t."ruleVersion"='lowest-unique-v5' AND t."maxDistinctBids"=100
 AND NOT EXISTS(SELECT 1 FROM "AuctionSettlement" s WHERE s."auctionId"=a.id)
 AND NOT EXISTS(SELECT 1 FROM "PublicAuctionResult" p WHERE p."auctionId"=a.id);

-- The terms table is already locked by the constraint change in this transaction.
-- Scope the backfill to the audited snapshots created immediately above.
ALTER TABLE "AuctionTerms" DISABLE TRIGGER immutable_auction_terms;
WITH increased AS (
 UPDATE "AuctionTerms" t SET "maxDistinctBids"=200,"noWinnerTerms"=r.after->>'noWinnerTerms'
 FROM "AuctionControlRevision" r
 WHERE r."auctionId"=t."auctionId" AND r."operationKey"='bid-limit-200:'||t."auctionId"
  AND r.before=to_jsonb(t)
 RETURNING t."auctionId"
)
UPDATE "Auction" a SET "controlVersion"=a."controlVersion"+1
FROM increased WHERE a.id=increased."auctionId";
ALTER TABLE "AuctionTerms" ENABLE TRIGGER immutable_auction_terms;

ALTER TABLE "BidBatchOrder" DROP CONSTRAINT "BidBatchOrder_lines_check";
ALTER TABLE "BidBatchOrder" ADD CONSTRAINT "BidBatchOrder_lines_check"
 CHECK (jsonb_typeof(lines)='array' AND jsonb_array_length(lines) BETWEEN 1 AND 200);

-- Only raise the input bounds of the existing atomic functions. Leave their
-- authentication, lock ordering, financial writes and privilege grants intact.
DO $$
DECLARE definition text;
BEGIN
 definition:=pg_get_functiondef('public.lowwin_cash_wallet_batch(jsonb,jsonb)'::regprocedure);
 IF strpos(definition,'IF n<1 OR n>100 OR jsonb_array_length')=0 THEN
  RAISE EXCEPTION 'Unexpected cash wallet batch size guard';
 END IF;
 EXECUTE replace(definition,'IF n<1 OR n>100 OR jsonb_array_length','IF n<1 OR n>200 OR jsonb_array_length');

 definition:=pg_get_functiondef('public.lowwin_prepare_direct_bid(jsonb,jsonb)'::regprocedure);
 IF strpos(definition,'IF entries<1 OR entries>100 THEN RETURN; END IF;')=0 THEN
  RAISE EXCEPTION 'Unexpected direct bid batch size guard';
 END IF;
 EXECUTE replace(definition,'IF entries<1 OR entries>100 THEN RETURN; END IF;','IF entries<1 OR entries>200 THEN RETURN; END IF;');
END $$;

COMMIT;
