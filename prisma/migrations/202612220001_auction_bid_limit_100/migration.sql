BEGIN;
SET LOCAL lock_timeout='10s';

-- Serialize with bid acceptance and settlement before lowering live terms.
SELECT pg_advisory_xact_lock(hashtextextended('lowwin:auction-maintenance',0));
LOCK TABLE "Auction" IN EXCLUSIVE MODE;

ALTER TABLE "AuctionTerms" ALTER COLUMN "maxDistinctBids" SET DEFAULT 100;

-- Preserve a revision for every open published auction whose participant cap
-- changes. Existing accepted bids remain valid; the 100 cap applies to future
-- submissions by each participant.
INSERT INTO "AuctionControlRevision"(id,"auctionId",version,kind,before,after,"actorId",reason,"operationKey")
SELECT gen_random_uuid()::text,a.id,a."controlVersion"+1,'BIDDING_POLICY',to_jsonb(t),
 to_jsonb(t)||jsonb_build_object(
  'maxDistinctBids',100,
  'noWinnerTerms',replace(t."noWinnerTerms",'Up to 200 different numbers per person','Up to 100 different numbers per person')
 ),
 'operator:auction-bid-limit-100','Reduce future accepted distinct bids to 100 per person. Already accepted bids remain valid.','bid-limit-100:'||a.id
FROM "Auction" a JOIN "AuctionTerms" t ON t."auctionId"=a.id
WHERE a.status IN ('LIVE','SCHEDULED') AND a."publishedAt" IS NOT NULL
 AND a."endsAt">transaction_timestamp() AT TIME ZONE 'UTC' AND NOT a."isDemo"
 AND a."testRunId" IS NULL
 AND t."ruleVersion"='lowest-unique-v5' AND t."maxDistinctBids"=200
 AND NOT EXISTS(SELECT 1 FROM "AuctionSettlement" s WHERE s."auctionId"=a.id)
 AND NOT EXISTS(SELECT 1 FROM "PublicAuctionResult" p WHERE p."auctionId"=a.id);

ALTER TABLE "AuctionTerms" DISABLE TRIGGER immutable_auction_terms;
WITH limited AS (
 UPDATE "AuctionTerms" t
 SET "maxDistinctBids"=100,"noWinnerTerms"=r.after->>'noWinnerTerms'
 FROM "AuctionControlRevision" r
 WHERE r."auctionId"=t."auctionId"
  AND r."operationKey"='bid-limit-100:'||t."auctionId"
  AND r.before=to_jsonb(t)
 RETURNING t."auctionId"
)
UPDATE "Auction" a SET "controlVersion"=a."controlVersion"+1
FROM limited WHERE a.id=limited."auctionId";
ALTER TABLE "AuctionTerms" ENABLE TRIGGER immutable_auction_terms;

-- Narrow both database batch entry points as well as the application checks.
DO $$
DECLARE definition text;
BEGIN
 definition:=pg_get_functiondef('public.lowwin_cash_wallet_batch(jsonb,jsonb)'::regprocedure);
 IF strpos(definition,'IF n<1 OR n>200 OR jsonb_array_length')=0 THEN
  RAISE EXCEPTION 'Unexpected cash wallet batch size guard';
 END IF;
 EXECUTE replace(definition,'IF n<1 OR n>200 OR jsonb_array_length','IF n<1 OR n>100 OR jsonb_array_length');

 definition:=pg_get_functiondef('public.lowwin_prepare_direct_bid(jsonb,jsonb)'::regprocedure);
 IF strpos(definition,'IF entries<1 OR entries>200 THEN RETURN; END IF;')=0 THEN
  RAISE EXCEPTION 'Unexpected direct bid batch size guard';
 END IF;
 EXECUTE replace(definition,'IF entries<1 OR entries>200 THEN RETURN; END IF;','IF entries<1 OR entries>100 THEN RETURN; END IF;');
END $$;

COMMIT;
