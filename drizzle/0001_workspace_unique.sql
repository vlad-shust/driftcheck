-- R5: idempotent (owner_user_id, stripe_account_id) for the intake upsert.
-- NULLS NOT DISTINCT (Postgres 15+) so workspaces with stripe_account_id IS NULL
-- still collide on the unique key — without it, two seed-inserts (which omit
-- stripe_account_id) would both succeed and break the idempotency contract.
-- Rollback: DROP INDEX IF EXISTS "workspaces_owner_acct_idx";
-- Preflight: SELECT owner_user_id, stripe_account_id, count(*) FROM workspaces
--            GROUP BY 1, 2 HAVING count(*) > 1; (must return 0 rows)
CREATE UNIQUE INDEX "workspaces_owner_acct_idx" ON "workspaces" USING btree ("owner_user_id","stripe_account_id") NULLS NOT DISTINCT;
