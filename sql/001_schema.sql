CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS merchants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_name text NOT NULL,
  contact_person text NOT NULL,
  mobile text NOT NULL,
  email text,
  address text, state text, city text, gst text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED','DEACTIVATED')),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS toll_booths (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  number text NOT NULL,
  name text NOT NULL,
  location text,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','DEACTIVATED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (merchant_id, number)
);

CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  role text NOT NULL CHECK (role IN ('SUPER_ADMIN','ADMIN','MERCHANT','EMPLOYEE')),
  title text,
  permissions text[] NOT NULL DEFAULT '{}',
  merchant_id uuid REFERENCES merchants(id),
  booth_id uuid REFERENCES toll_booths(id),
  name text NOT NULL,
  username text NOT NULL UNIQUE,
  email text, mobile text,
  password_hash text NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  token_version int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS users_merchant_idx ON users(merchant_id);

CREATE TABLE IF NOT EXISTS login_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid, username text, success boolean NOT NULL, ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  price numeric(12,2) NOT NULL,
  duration_days int NOT NULL CHECK (duration_days > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscriptions (
  merchant_id uuid PRIMARY KEY REFERENCES merchants(id),
  plan_id uuid REFERENCES plans(id),
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  suspended boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscription_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  admin_id uuid NOT NULL REFERENCES users(id),
  action text NOT NULL,
  previous jsonb, new jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS toll_rates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  category text NOT NULL,
  amount numeric(12,2) NOT NULL CHECK (amount >= 0),
  UNIQUE (merchant_id, category)
);

CREATE TABLE IF NOT EXISTS scanner_configs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  name text NOT NULL,
  kind text NOT NULL DEFAULT 'MANUAL',
  active boolean NOT NULL DEFAULT true,
  UNIQUE (merchant_id, name)
);

CREATE TABLE IF NOT EXISTS transactions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  txn_no bigserial UNIQUE,
  merchant_id uuid NOT NULL REFERENCES merchants(id),
  booth_id uuid NOT NULL REFERENCES toll_booths(id),
  employee_id uuid NOT NULL REFERENCES users(id),
  vehicle_no text NOT NULL,
  category text NOT NULL,
  scanner text NOT NULL,
  amount numeric(12,2) NOT NULL,
  method text NOT NULL CHECK (method IN ('CASH','ONLINE')),
  status text NOT NULL CHECK (status IN ('SUCCESS','FAILED')),
  reference text,
  idempotency_key text NOT NULL UNIQUE,
  print_count int NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS txn_merchant_time_idx ON transactions(merchant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS txn_booth_time_idx ON transactions(booth_id, created_at DESC);
CREATE INDEX IF NOT EXISTS txn_employee_time_idx ON transactions(employee_id, created_at DESC);

-- Financial records are append-only: no deletes, and a successful record's money fields can never change.
CREATE OR REPLACE FUNCTION protect_transactions() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'transactions cannot be deleted'; END IF;
  IF OLD.status = 'SUCCESS' AND (NEW.amount <> OLD.amount OR NEW.status <> OLD.status OR NEW.vehicle_no <> OLD.vehicle_no
     OR NEW.method <> OLD.method OR NEW.created_at <> OLD.created_at OR NEW.employee_id <> OLD.employee_id OR NEW.booth_id <> OLD.booth_id) THEN
    RAISE EXCEPTION 'successful transactions are immutable';
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS transactions_guard ON transactions;
CREATE TRIGGER transactions_guard BEFORE UPDATE OR DELETE ON transactions FOR EACH ROW EXECUTE FUNCTION protect_transactions();

CREATE TABLE IF NOT EXISTS audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid, merchant_id uuid, action text NOT NULL, detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
