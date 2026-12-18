-- 018: PhonePe Payment Gateway (SPEC §9.27, v2.17).
--
--  * payments.provider gains 'phonepe' — the customers' ₹150 fee and the agents'
--    ₹1000 extra community, paid on PhonePe's checkout page.
--  * payments.checkout_url / checkout_expires_at — the PhonePe page the app opens,
--    and until when it can still be paid (an open order is reused until then).
--  * payments.gateway_order_id — PhonePe's own order id (OMO…); provider_order_id
--    is OUR merchantOrderId (WB-…), which PhonePe's status API and webhook use.
--  * payments.provider_env — 'sandbox' (PhonePe test keys: no real money moved) or
--    'production'. Admins see sandbox payments marked TEST.
--
-- Apply on an existing install:
--   docker compose exec -T db psql -U matrimony -d matrimony -v ON_ERROR_STOP=1 < db/migrations/018_phonepe_payments.sql
-- Fresh installs get the same DDL from schema.sql. Safe to run twice; deploy/update.sh
-- re-runs every migration, so the constraint is only ever widened.

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'payments_provider_check'
                    AND pg_get_constraintdef(oid) LIKE '%phonepe%') THEN
    ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_provider_check;
    ALTER TABLE payments ADD CONSTRAINT payments_provider_check
      CHECK (provider IN ('mock','razorpay','waived','cash','upi','gift','phonepe'));
  END IF;
END $$;

ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS checkout_url TEXT,
  ADD COLUMN IF NOT EXISTS checkout_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS gateway_order_id TEXT,
  ADD COLUMN IF NOT EXISTS provider_env TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_phonepe_order ON payments(provider_order_id)
  WHERE provider = 'phonepe';
CREATE INDEX IF NOT EXISTS idx_payments_phonepe_open ON payments(created_at)
  WHERE provider = 'phonepe' AND status IN ('created','failed');

COMMIT;
