ALTER TABLE compute_preferences ADD COLUMN local_runtime_stopped boolean NOT NULL DEFAULT false;
-- Mark only actual, reviewed local inference reservations. No monetary ledger.
ALTER TABLE commercial_usage_reservations
 ADD COLUMN compute_company_id uuid,
 ADD COLUMN compute_workload text CHECK (compute_workload IN ('conversation','workforce','engineering')),
 ADD COLUMN compute_policy_version integer CHECK (compute_policy_version >= 0),
 ADD COLUMN compute_finished_at timestamptz,
 ADD CONSTRAINT commercial_local_compute_scope FOREIGN KEY (owner_id,compute_company_id) REFERENCES companies(owner_id,id),
 ADD CONSTRAINT commercial_local_compute_metadata CHECK (
   (compute_company_id IS NULL AND compute_workload IS NULL AND compute_policy_version IS NULL AND compute_finished_at IS NULL)
   OR (compute_company_id IS NOT NULL AND compute_workload IS NOT NULL AND compute_policy_version IS NOT NULL)
 );
CREATE INDEX commercial_local_compute_history ON commercial_usage_reservations(owner_id,compute_company_id,created_at DESC) WHERE compute_company_id IS NOT NULL;
