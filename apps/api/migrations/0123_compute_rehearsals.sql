-- Local, synthetic execution history only. Never a source of billable usage.
CREATE TABLE compute_rehearsals (
 owner_id uuid NOT NULL REFERENCES owners(id),
 company_id uuid NOT NULL,
 id uuid NOT NULL,
 record jsonb NOT NULL,
 PRIMARY KEY(owner_id,id),
 FOREIGN KEY(owner_id,company_id) REFERENCES companies(owner_id,id)
);
CREATE INDEX compute_rehearsal_history ON compute_rehearsals(owner_id,company_id,((record->>'created')) DESC);
