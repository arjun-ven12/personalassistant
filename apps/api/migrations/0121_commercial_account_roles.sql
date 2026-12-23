-- Existing owner identities retain their private authority. Customer identities
-- are explicitly marked during the same transaction that creates their account.
ALTER TABLE owners ADD COLUMN account_kind text NOT NULL DEFAULT 'PRIVATE_OWNER'
  CHECK (account_kind IN ('PRIVATE_OWNER','CUSTOMER'));
UPDATE owners SET account_kind='CUSTOMER' WHERE id IN (SELECT owner_id FROM commercial_accounts);
