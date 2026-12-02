# Elevate release rehearsal

The release candidate is not a live deployment. Use a separate Supabase project or
a local stack with disposable accounts and a synthetic report. Do not point staging
at the shared database. Never commit employee exports, credentials, or test data.

## Build and verify

1. To produce isolated frontend assets, set `ELEVATE_BUILD_TARGET=staging`,
   `ELEVATE_STAGING_SUPABASE_URL`, and
   `ELEVATE_STAGING_SUPABASE_PUBLISHABLE_KEY`. Run `node scripts/build-test.mjs`.
   Serve `dist-staging/` only on the separate test origin. The staging build rejects
   the shared project and secret keys. The existing Worker uses `dist/`; do not
   overwrite it to run staging. Use pre-provisioned disposable accounts; staging
   disables sending setup emails from the sign-in screen.
2. Apply `20261202030000_collective_store_totals.sql` to the isolated database
   **before** serving the candidate frontend. This migration uses the existing
   collective publication RPC and adds a second RPC that saves the store rollup
   and employee rows in the same transaction. The existing publication contract
   continues to work.
3. Run `node tests/staging-build.cjs`, `node tests/report-workflow.cjs`, and
   `node tests/official-kpis.cjs`. Run
   `node tests/collective-store-totals.cjs` with `@electric-sql/pglite` available.
4. In the test app, sign in as Management, choose a current-month collective
   report with two linked rows and one unlinked row, and select Upload selected reports. Verify it posts without a review step and Store
   Overview counts all three, only matched accounts receive employee KPIs, and
   repeating the same report is blocked. Compare employee APO to the PDF; leave
   Store APO blank unless the source prints it for the same period.
5. In two separate browser sessions, confirm each Employee only sees their own
   KPIs and reviewed payout estimates and has no Management menu. Signing in
   without the shift checkbox should not log a shift. Logging twice on the same
   store-local date should count once. A timely Undo should remove the shift;
   after 30 seconds it should not.
6. Keep the shared deployment untouched until the isolated hosted checks pass
   and rollout is authorized. The GitHub workflow deploys only the team Edge
   Function and does not apply this database migration.

## Rollback

Restore the previous frontend deployment first. Leave the additive migration
and any saved totals intact; the previous frontend still reads official employee
rows and ignores the new store rollup. It will not show unlinked rows in the store
total while rolled back. Avoid dropping the store table or rerunning publication.
A rollback of already published data is a separate decision, not part of reverting
the frontend. Rehearse with disposable data only.
