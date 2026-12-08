-- 005: separate admin (owner) and staff (front desk) accounts, and a history of the monthly fee.
ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','staff','member'));
ALTER TABLE users ADD COLUMN disabled_at TIMESTAMPTZ NULL;   -- set = this staff account cannot be used

-- The newest row is the current monthly fee. No rows yet = MEMBERSHIP_PRICE from the environment (default 800).
CREATE TABLE price_history (
  id              BIGSERIAL PRIMARY KEY,
  amount          NUMERIC(10,2) NOT NULL CHECK (amount > 0),
  changed_by      BIGINT        NULL REFERENCES users(id) ON DELETE SET NULL,
  changed_by_name TEXT          NOT NULL,
  changed_at      TIMESTAMPTZ   NOT NULL DEFAULT now()
);
