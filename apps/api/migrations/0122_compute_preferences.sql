CREATE TABLE compute_preferences (
 owner_id uuid PRIMARY KEY REFERENCES owners(id),
 version integer NOT NULL CHECK(version>0),
 profiles jsonb NOT NULL,
 stopped boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE compute_policy_events (
 owner_id uuid NOT NULL REFERENCES owners(id),
 version integer NOT NULL,
 scope text NOT NULL,
 changed_fields text[] NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(owner_id,version)
);
