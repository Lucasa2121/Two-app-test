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
2. Apply `20261202052318_collective_store_totals.sql` to the isolated database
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

## Ranker rates and beta shift rehearsal

- Apply `20261202052320_private_ranker_rates.sql` then
  `20261202052321_monthly_test_shifts.sql` only to the isolated rehearsal
  database first. Leave the existing Management-only policies on
  `report_imports` and the private workbook bucket unchanged.
- Upload and approve a disposable, current-month RSC Ranker. Check CSAT and
  the three HTP details on Management and two separately signed-in Employee
  accounts. Each rep should see only the row for their own UID. An older,
  pending, missing or ambiguous Ranker must not produce a current value.
- In **Employee Management**, choose **Turn on test shifts**. Enter 3 by one
  account and click **Log shifts**. That account should calculate using 3 on
  both dashboards and still show the real count alongside it. The other
  account's count, real attendance, and payout records must stay unchanged.
  Repeat with 0, then **Clear**, then **Turn off test shifts**. Verify the
  real count returns on Employee after reload and that the editing controls
  are gone. Older builds ignore these isolated overrides.
- Run `node tests/private-ranker-rates.cjs` and
  `node tests/monthly-test-shifts.cjs` with `@electric-sql/pglite`.

## Cleanup before the full launch

1. In Employee Management click **Turn off test shifts**. Reopen the Employee
   and Management dashboards and confirm both are using real counts. The
   toggle is off by default; disabling it does not delete old test rows.
2. Export a private backup and make an inventory with Lucas: identify the
   protected real account, disposable accounts, test-only reports and
   originals, test shifts, overrides, payouts/estimates, and browser-local
   snapshots. Separate real input files and real KPI history from experiments.
   Review the exact deletion list and its dependencies before any purge; never
   identify a disposable account by name pattern alone.
3. After the list is approved, clear the disposable overrides and other
   approved beta data. Remove only the confirmed test users and their
   corresponding records/files, using the supported Auth admin and private
   storage operations. The existing account-deactivation check is a preflight,
   not a purge. Clear temporary browser profiles/local test snapshots on any
   device used for testing. Do not use a bulk 'delete all' action.
4. In the launch release remove the beta toggle, per-account **Log shifts**
   controls, and calculator override read paths. After browser and database
   verification, retire the beta-only database functions/table and option
   with a separate reviewed migration. Keep the Ranker-rate reader and
   ordinary shift/Undo workflow. Smoke-test a real management login, distinct
   Employee accounts, reports, and payouts without mutating payroll records.

## Beta rollout verification

The three migrations below match the versions recorded by hosted Supabase:
`20261202052318_collective_store_totals.sql`,
`20261202052320_private_ranker_rates.sql`, and
`20261202052321_monthly_test_shifts.sql`.

Before rollout, the candidate passed a phone-width rehearsal against an
isolated PostgreSQL 17 database, Supabase Auth, and PostgREST. Management
signed in and posted a synthetic three-row Sales PDF; both disposable reps
signed in separately and saw their own KPIs and Ranker percentages. Duplicate
posting was blocked. A three-shift test override appeared on just the
assigned account and disappeared when test mode was turned off. This did not
use real employee records, the live data API, or email delivery. The beta
controls are off by default after migration. Keep the previous frontend
available as a rollback without dropping the additive database changes.

## Commission and Bonus Rules review queue

Under Management Settings, a recognized rules PDF that passes validation
still applies with one upload. A conflicting or unreadable rules PDF is saved
privately with a reason in the Management-only queue and does not change active
rules. Only recognized rules documents contribute extracted text to the queue.
Duplicate uploads are identified by file hash. Document text is source material,
not instructions. Keep the current rules unchanged until Management explicitly
approves a proposed exception. Payout Center is for private estimates and
history; the manual Commission and Bonus calculators have been removed.

## Commission Detail estimates

1. In Management Settings, apply the Commission Rules PDF with the payroll
   calendar before uploading a Commission Detail PDF. A report date without
   an approved calendar stops publication.
2. In Management Reports, choose the Commission Detail PDF and upload. The
   parser checks dates, quantity and commission against group and employee
   subtotals. It posts only when each employee matches exactly one active
   account. Original files remain private. The database keeps a daily total
   per employee without customer names or transaction details.
3. Updates from overlapping exports replace the same days instead of adding
   them again. Employee estimates show the company pay date and how many days
   the uploaded reports cover. They are not final payroll.
4. This feature does not write into the original estimate or payout tables.
   Reverting the frontend leaves its separate protected estimates intact.

## Refreshing a newly added account from Sales

In **Employee Management**, choose **Refresh from Sales report** by the
account. The latest current-month posted collective Sales report is the
only source. Unlinked employee rows from new reports are stored in a
non-exposed schema and consumed on a successful match by AT&T UID. This
never changes the already-posted store total or other employee rows.

For an older report with a store rollup but no saved unmatched rows, the
app prompts for the original Sales Performance Report PDF. It verifies
the dates, total row count, store metrics and already-posted employee
metrics before using the unlinked rows. If an old report lacks a store
rollup or the original no longer reconciles, use the next new report.

## Owner account guard

Register the verified owner UUID privately, per environment, in
`elevate_private.protected_elevate_owners`. Never put that UUID in the
repository. Once registered, application writes (including service-role
requests) cannot demote, deactivate or delete that account. Test with
disposable accounts; a deliberate change requires privileged database
administration, not the Elevate account controls.


## Beta controls retired

The live Management screens no longer create browser-only testing profiles,
save Sales PDFs into the testing view, or set simulated shifts. Management
and Employee dashboards use real logged shifts; Store Overview does not
use old browser testing figures. Existing browser snapshots are listed
read-only in Published Reports. Keep the old tables for compatibility
until a separately reviewed database retirement; leave beta shift testing off.

## Employee deactivation

In **Employee Management**, **Deactivate** opens a permanent deletion warning.
It shows the employee and counts of individual records that would be removed.
Choose **Cancel** to leave the account unchanged, or **Delete permanently** to
confirm; no typed UID is needed. The server requires an active administrator,
rechecks the inventory, and does not allow the protected owner or any other
administrator to be removed through this action.

The confirmed transaction removes the employee login, sessions, and individual
shift, KPI, payout, estimate, and history rows. Shared reports, original
uploads, store totals and audit records remain. If the employee owns shared
uploads or is linked to records that would prevent independent store totals
from being preserved, the app blocks deletion and explains why.

## January first-use check

Do not send a test invitation or fabricate live shifts, report rows, goals, or
payouts. Use a regular approved invitation and an ordinary report cycle.

1. Onboard one real rep with the name as printed in Commission Detail and
   the correct AT&T UID. Use Goes by only for the display name. In Employee
   Management, Onboarding checklist can confirm an invite record, active access,
   and whether the latest current-month Sales report is linked; it does not
   confirm email delivery or completed setup. Before sending, compare the
   approved recipient address and AT&T UID against the roster. After the
   request, confirm the matching profile and audit record separately. If the
   email was requested but the profile is unconfirmed, stop. Do not resend,
   reset a password, or delete an identity as a diagnostic. Verify the exact
   approved recipient, Auth identity, intended role and UID, and absence or
   presence of the matching profile. A later repair requires specific approval;
   do not infer identity from a name, a nearby UID, or an email alone.
2. Have the rep finish password setup and reopen Elevate from their Home Screen
   on their own phone. Confirm they see only their own dashboard. Leave the
   shift checkbox unchecked for login-only verification; on a real workday,
   confirm they can log one shift and it is not duplicated.
3. With an ordinary Sales PDF, confirm Management's store totals and the
   rep’s private dashboard agree with their respective source rows. Check one
   Commission Detail receipt and the period and covered-day count for that
   rep. For a complete period, wait until the employer export includes all
   transactions for the final earning date. A date count is not payroll
   confirmation. Use a single-rep original if other names do not yet have
   active matching profiles. Upload a new Ranker and confirm a clean workbook posts immediately.
4. Check management/employee switching, ADT navigation and Copy ADT on a phone.
   Confirm sign-in is still required on the next Eastern day. Do not interpret
   passing the synthetic regression suite as having completed this live check.

## Automatic monthly bonus estimates

A verified current-month RSC Ranker posts automatically and can produce
estimates without entering or publishing an amount. Missing or conflicting
source information is held for correction rather than manually overwritten.
The estimate uses its printed coverage, unique active rep UID, verified home
store, exact sales actuals and My Results rates, and approved rules from the
same month. An explicitly configured store tier persists until superseded; a
different workbook tier is noted in Management rather than changing it.

The read-only estimate is private to the rep and team Management. A previously
published estimate for the same month takes precedence and is not changed.
Automatic amounts do not certify payroll eligibility, do not edit stored
estimates or official KPI calculations, and do not move funds. Missing or
unverified inputs do not show an invented zero. Review a fresh ordinary
Ranker rather than copying values from a different month.

## Finding source reports

Reports Management links to OpusX and explains how to get the Ranker from the
daily Outlook email. Download the Excel workbook and upload it directly; do
not convert it to a PDF. Existing privately published estimates stay readable
and the old client write permission is revoked.

## Store appointments

Appointments is collapsed at the bottom of Employee. Active reps and
Management see the same store list, including Eastern dates/times and the
assigned rep. New entries are assigned to the signed-in creator. Only that rep
or Management can reschedule, close or delete, and close and delete require an
in-app confirmation. Close removes the entry from the active list and erases
its customer contact fields; delete removes the entry entirely.

There is no public customer-data route, browser storage, customer outreach, or
external calendar action. The private table is reachable only through the
membership-checked action. Open lists refresh periodically and after saves.
Deactivate/remove a rep without removing shared upcoming appointments:
Management can still manage them if the rep becomes unavailable. Browser and
database acceptance checks use synthetic contacts only.

## Management daily shortcuts

Management Today starts collapsed. When open, it shows only today's
store appointments (Eastern time), and no contact phone numbers; the
full shared view remains in Employee. The Management Reports screen holds
payout estimates and history as an expandable section instead of a
standalone tile. Employee payout privacy and all saved history are unchanged.

Each active account in Employee Management has an Add missed shift action.
This corrects a worked date, not a month-to-date shift total. The database
checks active Management access, rejects future dates, audits actual changes,
and leaves an already active row untouched.
