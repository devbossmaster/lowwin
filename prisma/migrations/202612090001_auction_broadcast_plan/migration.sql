BEGIN;

CREATE TABLE "AuctionBroadcastPlan" (
  "auctionId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT TRUE,
  "intervalMinutes" INTEGER,
  "dailyTimes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "version" INTEGER NOT NULL DEFAULT 1,
  "enabledAt" TIMESTAMP(6),
  "updatedAt" TIMESTAMP(6) NOT NULL DEFAULT (clock_timestamp() AT TIME ZONE 'UTC'),
  CONSTRAINT "AuctionBroadcastPlan_pkey" PRIMARY KEY ("auctionId"),
  CONSTRAINT "AuctionBroadcastPlan_intervalMinutes_check"
    CHECK ("intervalMinutes" IS NULL OR "intervalMinutes" BETWEEN 15 AND 1440),
  CONSTRAINT "AuctionBroadcastPlan_dailyTimes_count_check"
    CHECK (cardinality("dailyTimes") <= 12),
  CONSTRAINT "AuctionBroadcastPlan_auctionId_fkey"
    FOREIGN KEY ("auctionId") REFERENCES "Auction"(id) ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "AuctionBroadcastPlan_enabled_updatedAt_idx"
  ON "AuctionBroadcastPlan"("enabled", "updatedAt");

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='lowwin_runtime') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "AuctionBroadcastPlan" TO lowwin_runtime;
  END IF;
END;
$$;

COMMIT;
