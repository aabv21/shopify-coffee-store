-- Refunds: the order's total, to tell a full refund from a partial one, and one row per refund.
-- Run as the superuser; the new table goes to the app owner like orders. Orders recorded before
-- this migration keep a NULL total, so a refund on one is never called full.
\getenv runtime_role APP_RUNTIME_DB_USER
\getenv owner_role APP_DB_USER

ALTER TABLE orders ADD COLUMN IF NOT EXISTS total_amount numeric(14, 2);

CREATE TABLE IF NOT EXISTS order_refunds (
  refund_id   text PRIMARY KEY,
  order_id    text NOT NULL REFERENCES orders (order_id) ON DELETE CASCADE,
  amount      numeric(14, 2) NOT NULL CHECK (amount > 0),
  refunded_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_refunds_order_id_idx ON order_refunds (order_id);
ALTER TABLE order_refunds OWNER TO :"owner_role";
GRANT SELECT, INSERT ON order_refunds TO :"runtime_role";
