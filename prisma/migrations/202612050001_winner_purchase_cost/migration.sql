ALTER TABLE "FulfillmentCase"
  ADD COLUMN "purchaseCostCents" BIGINT,
  ADD CONSTRAINT "FulfillmentCase_purchaseCostCents_check"
    CHECK ("purchaseCostCents" BETWEEN 0 AND 99999999999);
