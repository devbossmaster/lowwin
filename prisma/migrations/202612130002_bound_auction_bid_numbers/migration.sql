BEGIN;
SET LOCAL lock_timeout='10s';

SELECT pg_advisory_xact_lock(hashtextextended('lowwin:auction-maintenance',0));
LOCK TABLE "Auction" IN EXCLUSIVE MODE;

ALTER TABLE "AuctionTerms" DROP CONSTRAINT auction_terms_range_check;
ALTER TABLE "AuctionTerms" ADD CONSTRAINT auction_terms_range_check CHECK (
  version >= 1 AND "minPoints" >= 1
  AND ("maxPoints" IS NOT NULL OR "ruleVersion" IN ('lowest-unique-v3','lowest-unique-v4','lowest-unique-v5'))
  AND ("maxPoints" IS NULL OR ("maxPoints" >= "minPoints" AND ("maxPoints"-"minPoints") % "stepPoints" = 0))
  AND "stepPoints" >= CASE WHEN "ruleVersion" IN ('lowest-unique-v3','lowest-unique-v4','lowest-unique-v5') THEN 0.01 ELSE 1 END
  AND "entryFeePoints" >= 0
  AND ("maxDistinctBids" = 100 OR ("ruleVersion" = 'lowest-unique-v5' AND "maxDistinctBids" = 200))
  AND ("ruleVersion" <> 'lowest-unique-v4' OR "maxPoints" IS NULL)
  AND ("ruleVersion" <> 'lowest-unique-v5' OR "maxPoints" IS NULL OR "maxPoints" = 1000)
);

-- Keep the original range if a higher number already has an accepted bid or
-- an unresolved payment. This keeps the same numbers available to all players.
WITH eligible AS (
 SELECT a.id,a."controlVersion",to_jsonb(t) AS before,
  CASE WHEN t."noWinnerTerms" LIKE '%from 1.00 in steps of 0.01, with no configured maximum%'
   THEN replace(t."noWinnerTerms",'from 1.00 in steps of 0.01, with no configured maximum','from 1.00 to 1,000.00 in steps of 0.01')
   ELSE t."noWinnerTerms"||' Choose a number from 1.00 to 1,000.00 in steps of 0.01.'
  END AS disclosure
 FROM "Auction" a JOIN "AuctionTerms" t ON t."auctionId"=a.id
 WHERE a.status IN ('LIVE','SCHEDULED') AND a."publishedAt" IS NOT NULL
  AND a."endsAt">transaction_timestamp() AT TIME ZONE 'UTC'
  AND NOT a."isDemo" AND a."testRunId" IS NULL
  AND t."ruleVersion"='lowest-unique-v5' AND t."maxPoints" IS NULL
  AND NOT EXISTS(SELECT 1 FROM "AuctionSettlement" s WHERE s."auctionId"=a.id)
  AND NOT EXISTS(SELECT 1 FROM "PublicAuctionResult" p WHERE p."auctionId"=a.id)
  AND NOT EXISTS(SELECT 1 FROM "Bid" b WHERE b."auctionId"=a.id AND b.amount>1000)
  AND NOT EXISTS(
   SELECT 1 FROM "ChapaCheckout" c LEFT JOIN "BidBatchOrder" b ON b.id=c."batchId"
   WHERE c."auctionId"=a.id AND c.purpose='BID' AND c."creditJournalId" IS NULL
    AND c.status IN ('SUBMITTING','PENDING','VERIFYING','AUTH_NEEDED','NEEDS_REVIEW')
    AND (c."bidNumber">1000 OR EXISTS(
     SELECT 1 FROM jsonb_array_elements(b.lines) AS entry
     WHERE CASE WHEN entry->>'number' ~ '^[0-9]{1,16}(\.[0-9]{1,2})?$'
      THEN (entry->>'number')::numeric>1000 ELSE true END
    ))
  )
  AND NOT EXISTS(
   SELECT 1 FROM "ArifPayCheckout" c WHERE c."auctionId"=a.id
    AND c."creditJournalId" IS NULL
    AND c.status NOT IN ('BID_ACCEPTED','FAILED','CANCELLED','EXPIRED')
    AND c."bidNumber">1000
  )
)
INSERT INTO "AuctionControlRevision"(id,"auctionId",version,kind,before,after,"actorId",reason,"operationKey")
SELECT gen_random_uuid()::text,id,"controlVersion"+1,'BIDDING_POLICY',before,
 before||jsonb_build_object('maxPoints',1000,'noWinnerTerms',disclosure),
 'operator:auction-bid-number-bound','Set the maximum selectable bid number to 1,000.00.','bid-number-bound-1000:'||id
FROM eligible;

ALTER TABLE "AuctionTerms" DISABLE TRIGGER immutable_auction_terms;
WITH bounded AS (
 UPDATE "AuctionTerms" t SET "maxPoints"=1000,"noWinnerTerms"=r.after->>'noWinnerTerms'
 FROM "AuctionControlRevision" r
 WHERE r."auctionId"=t."auctionId" AND r."operationKey"='bid-number-bound-1000:'||t."auctionId"
  AND r.before=to_jsonb(t)
 RETURNING t."auctionId"
)
UPDATE "Auction" a SET "controlVersion"=a."controlVersion"+1
FROM bounded WHERE a.id=bounded."auctionId";
ALTER TABLE "AuctionTerms" ENABLE TRIGGER immutable_auction_terms;

-- Existing bid triggers enforce the published maximum. Let valid bounded
-- selections continue through the atomic wallet path as well.
DO $$
DECLARE definition text;
BEGIN
 definition:=pg_get_functiondef('public.lowwin_cash_wallet_batch(jsonb,jsonb)'::regprocedure);
 IF strpos(definition,'OR terms."maxPoints" IS NOT NULL')=0 THEN
  RAISE EXCEPTION 'Unexpected cash wallet auction bounds guard';
 END IF;
 EXECUTE replace(definition,'OR terms."maxPoints" IS NOT NULL',
  'OR (terms."maxPoints" IS NOT NULL AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(command->''numbers'') WHERE value::numeric>terms."maxPoints"))');
END $$;

COMMIT;
