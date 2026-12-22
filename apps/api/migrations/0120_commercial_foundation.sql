-- Account preferences are independent of ownership and execution authority.
CREATE TABLE commercial_onboarding (
  owner_id uuid PRIMARY KEY REFERENCES owners(id),
  version integer NOT NULL CHECK (version > 0),
  preferences jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Only independently provisioned commercial accounts participate in billing.
CREATE TABLE commercial_accounts (
  owner_id uuid PRIMARY KEY REFERENCES owners(id),
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Explicit grant units, independent of the internal agent credit economy.
CREATE TABLE commercial_usage_grants (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES commercial_accounts(owner_id),
  source_key text NOT NULL,
  units bigint NOT NULL CHECK (units > 0),
  remaining bigint NOT NULL CHECK (remaining >= 0 AND remaining <= units),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id, source_key)
);
CREATE TABLE commercial_usage_reservations (
  owner_id uuid NOT NULL REFERENCES commercial_accounts(owner_id),
  request_id uuid NOT NULL,
  units bigint NOT NULL CHECK (units > 0),
  charged_units bigint CHECK (charged_units >= 0 AND charged_units <= units),
  state text NOT NULL CHECK (state IN ('RESERVED', 'SETTLED', 'CANCELLED')),
  allocations jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id, request_id)
);
CREATE TABLE commercial_billing_events (
  provider text NOT NULL,
  event_id text NOT NULL,
  occurred_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(provider, event_id)
);
CREATE TABLE commercial_plan_configurations (
  plan text PRIMARY KEY CHECK (plan IN ('FREE','PRO','BUSINESS')),
  version integer NOT NULL CHECK (version > 0),
  record jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE commercial_paddle_bindings (
  owner_id uuid PRIMARY KEY REFERENCES commercial_accounts(owner_id),
  customer_id text UNIQUE NOT NULL CHECK (customer_id ~ '^ctm_[a-z0-9]{26}$'),
  subscription_id text UNIQUE,
  subscription_status text,
  subscription_event_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE commercial_paddle_checkouts (
  owner_id uuid NOT NULL REFERENCES commercial_paddle_bindings(owner_id),
  request_id uuid NOT NULL,
  sku text NOT NULL CHECK (sku IN ('PRO_MONTHLY','PRO_ANNUAL','USAGE_PACK')),
  state text NOT NULL CHECK (state IN ('PENDING','CREATED','UNKNOWN','PAID','REFUNDED')),
  transaction_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  event_at timestamptz,
  PRIMARY KEY(owner_id,request_id)
);

CREATE TABLE commercial_business_enquiries (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES owners(id),
  request_id uuid NOT NULL,
  record jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id,request_id)
);
