-- Billing/metering: store the real treasury outflow per event (nullable until
-- derivable). `amount` keeps its artifact meaning (funded stream amount, or the
-- receipt UTxO's own lovelace); `outflow_amount` is the value that actually left
-- the treasury, used as the billing base.
ALTER TABLE "chain_events" ADD COLUMN "outflow_amount" text;
