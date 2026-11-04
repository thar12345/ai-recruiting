# Runbook: training dataset export

Hosted. Read `guardrails.md` first. Every step marked EXPLICIT stops for approval.

Contents: trigger, preconditions, steps, verification, rollback, evidence, Linear release note template, drift notes.

## Trigger

A request for a new de-identified training dataset release of sourcing decisions, or a Company's data-use policy changing to `denied` when a past release may contain its data (see "Withdrawal" under Steps).

## Preconditions

- Legal sign-off: `scripts/dataset/export-sign-off.ts` records the PRO-353 legal decisions (2026-10-12). A production export refuses before it connects while `trainingDatasetExportSignOff` is `null`. If legal withdraws or changes a decision, set it back to `null` in a reviewed commit before anything else.
- The checkout is the commit production runs. The export compares the live `app.current_backup_schema_state()` with `MAX_SCHEMA_REVISION` and `MINIMUM_RUNTIME_SCHEMA_REVISION` in `packages/database/src/schema-compatibility.ts`, and the reader's live column grants with `infrastructure/training-dataset/column-classification.json`, and refuses on any difference.
- The operator is an active Member. The release door refuses `actor_forbidden` for anyone else. Their Member id goes in `--created-by`; the bundle records only its pseudonym.
- `--as-of` is an RFC3339 UTC instant no earlier than `2026-10-12T00:00:00Z` (the first recorded decision context) and at least 24 hours before the run, so late `recorded_at` writes have settled.
- `--output` is an absolute path. A production export creates it and fails if it already exists, so its parent must exist. A dry run creates `<output>` if needed and fails if `<output>/dry-run` already exists. A dry run on a fresh local stack may select no decisions; it must still verify.
- Names to set privately in the operator shell, never locally, in staging or in a runtime (`.env.example`; `packages/config/src/internal/dataset-env.ts`):
  - Provisioning: `APP_ENV=production`, `SUPABASE_PROJECT_REF`, `DIRECT_URL` (owner), `DATASET_DATABASE_URL` (the `provena_dataset_reader_login` URL, a different password).
  - Export and release check: `APP_ENV=production`, `APP_VERSION` (the 40-character commit of the checkout), `SUPABASE_PROJECT_REF`, `DATASET_DATABASE_URL`, `TRAINING_DATASET_PSEUDONYM_KEY` (64 hex characters).
  - Provisioning, a production export and a release check refuse unless `APP_ENV` is `production` and `SUPABASE_PROJECT_REF` is the pinned production project. A dry run and a verify without `--check-release` read no production configuration.
- Pseudonym key: one 64-hex key kept in our own secret store and reused for every release, so pseudonyms stay stable across releases. Never rotate it to honour a withdrawal (legal decision Q1). Never print it.
- Storage (legal decision Q6): an encrypted bucket in our own cloud account, with server-side KMS encryption, public access blocked, and a lifecycle rule that deletes objects 12 months after upload. No vendor, labelling service or third-party storage receives a bundle. Name the bucket only through its config (`<training-dataset-bucket>`).
- Local rehearsal (approval: none): `pnpm local:setup`, then the dry run in step 1 against the local stack. `pnpm check:training-export` seeds that stack with Crust-era and Exa-era decisions through the production doors, dry-runs this export against them, verifies the bundle and reads the coverage report. It runs in the Database workflow after `pnpm db:test` and refuses anything but the pinned local database.

## Steps

1. Rehearse locally. The dry run connects only to the local stack on `127.0.0.1:54322` as the owner, assumes `provena_dataset_reader`, requires its decisions to equal those of `private.load_candidate_decision_lineage`, uses a fixed non-secret key, writes under `<output>/dry-run/` and records nothing. (approval: none, local)
   `pnpm dataset:production:export -- --dry-run --as-of <RFC3339 instant> --output <absolute directory>`
   `pnpm dataset:production:verify -- <absolute bundle directory>`
   The bundle directory is `<output>/dry-run`. Delete the local output afterwards.
   The export fails, naming a count, rather than drop silently: when decisions were judged under a projection version outside the accepted list (`projectionVersions` in the manifest, `[1]` today), when terminal decisions have no result, run, strategy version, Candidacy or Role row (`rootIncompleteDecisions`), and when a stored row has a shape the redaction rules do not know (the failure line names the code, for example `unrecognized_decision_context`). A projection mismatch can be accepted, never a broken root or an unknown shape: with the flag the export proceeds without those decisions and records `acceptProjectionMismatch` in the manifest and in the ledger's selection. Accepting is the operator's call and needs its own approval.
   `pnpm dataset:production:export -- --dry-run --as-of <RFC3339 instant> --output <absolute directory> --accept-projection-mismatch`
2. Provision the dataset reader login. It creates or refreshes `provena_dataset_reader_login` with `connection limit 1`, an expiry four hours out and only the `provena_dataset_reader` grant, then checks the login's health and that its column grants equal the classification. (approval: EXPLICIT, hosted write)
   `pnpm dataset:database:provision -- production`
3. Export. It reads one repeatable-read snapshot as the dataset reader, writes the bundle to `<output>`, records the release through `private.record_training_dataset_release` and writes `evidence.json`. Both confirmations are required and are never added on the user's behalf. The door returns `recorded` for a new manifest and `replayed` for an identical one; any other outcome exits 1 and names it. (approval: EXPLICIT, production data access and hosted write)
   `pnpm dataset:production:export -- --as-of <RFC3339 instant> --output <absolute directory> --created-by <member uuid> --confirm-project-ref <project ref> --confirm-export`
   With `--accept-projection-mismatch` appended (only after reading the count in the failure line and approving the loss): `pnpm dataset:production:export -- --as-of <RFC3339 instant> --output <absolute directory> --created-by <member uuid> --confirm-project-ref <project ref> --confirm-export --accept-projection-mismatch`
4. Verify the bundle and read its ledger row back while the login is still valid. (approval: EXPLICIT, hosted read)
   `pnpm dataset:production:verify -- <absolute bundle directory> --check-release`
   For a production export the bundle directory is `<output>` itself.
5. Revoke the login. It refuses while a session for the login is still open; rerun it once the export and verify have exited. (approval: EXPLICIT, hosted write)
   `pnpm dataset:database:provision -- production --revoke`
6. Upload the bundle to the encrypted bucket in our own cloud account under a prefix named by the release id. Upload `audit/` to a separate prefix readable only by the bias reviewer; training jobs read `tables/`, `partitions/` and `calibration/` and never `audit/`. Confirm the object encryption and the 12-month expiry on the uploaded objects. This is a manual step; no script uploads. (approval: EXPLICIT, hosted write)
7. Delete the local `<output>` directory once the upload is confirmed. (approval: none)
8. Post the Linear release note below on the release's issue. (approval: none)

Withdrawal (legal decision Q1). When a Company's policy becomes `denied`, the next release excludes all of its data automatically: consent is checked at each decision and again at the snapshot. Past releases are not rewritten and the pseudonym key is not rotated. When legal requires a past bundle to be removed, find the releases whose `app.training_dataset_releases.selection_json` lists the Company's pseudonym in `includedCompanyPseudonyms` (hosted read, approval: EXPLICIT) and delete those bundles from the bucket (hosted write, approval: EXPLICIT). The ledger rows stay.

## Verification

Close only when all hold: step 4 printed `Training dataset bundle verified.` and `release_checked=true`; the release door returned `recorded` (or `replayed` for a repeat of the same manifest); `evidence.json` names the same release id as the ledger row; step 5 printed `Production dataset reader login revoked.`; the uploaded objects carry KMS encryption and the 12-month expiry; the release note is posted.

## Rollback

- A failed export prints `Training dataset export failed.` and records nothing unless the door already returned. Delete the partial output, fix the precondition and rerun; an identical manifest replays the same release.
- A recorded release cannot be undone. `app.training_dataset_releases` refuses update and delete, and the ledger is kept indefinitely (legal decision Q8). To withdraw a bundle, delete it from the bucket and record that on the release's Linear issue.
- A login left valid after a failure expires four hours after provisioning. Revoke it anyway (step 5).

## Evidence to record

Release id, `as_of`, manifest checksum, code commit, schema revision, projection, evaluator and redaction versions, the accepted projection versions and whether the projection mismatch was accepted, pseudonym key id, row counts, the operator Member pseudonym from `evidence.json`, completion time, the bucket prefix (not the bucket name) and its delete-after date. Never record the pseudonym key, a database URL, a project ref, bucket or account names, or any row content.

## Linear release note template

```markdown
## Training dataset release <release id>

- As of: <as_of>
- Completed: <completedAt from evidence.json>
- Code commit: <codeSha>
- Schema revision: <schemaRevision>
- Versions: projection <projectionVersion>, evaluator <evaluatorVersion>, redaction <redactionVersion>
- Consent rule: <consentPolicyRule>
- Pseudonym key id: <pseudonymKeyId>
- Manifest checksum: <manifest_checksum>
- Operator: <operatorMemberPseudonym from evidence.json>
- Sign-off: <signOffReference from evidence.json>

### Counts

- Decisions selected: <rowCounts.decisionsSelected>
- Excluded by consent: <rowCounts.decisionsExcludedByConsent> decisions, <rowCounts.excludedCompanyCount> Companies (<rowCounts.companiesDeniedAtSnapshot> denied at the snapshot)
- Calibration hold-out: <rowCounts.calibrationHoldOutDecisions>
- Eval dropped for person overlap: <rowCounts.evalDroppedForPersonOverlap>
- Projection version mismatch: <rowCounts.projectionVersionMismatch> (accepted versions <manifest.projectionVersions>, mismatch accepted: <manifest.acceptProjectionMismatch>)
- Terminal decisions without a whole root: <rowCounts.rootIncompleteDecisions> (a release is never recorded with a non-zero count)
- Profiles redacted: <rowCounts.profilesRedacted>; titles generalized: <rowCounts.titlesGeneralized>

### Storage

- Bundle prefix: <prefix in the training dataset bucket, no bucket name>
- Audit prefix: <prefix readable only by the bias reviewer>
- Delete after: <upload date + 12 months>
```

## Drift notes

- No script computes one Company's pseudonym for a withdrawal lookup. The pseudonym is `createTrainingDatasetPseudonymizer` from `@provena/domain` with scope `company` under the production key; a lookup needs a reviewed script that never prints the key. Until one exists, treat a withdrawal lookup as a hosted read that needs its own approval.
- Upload, the bucket and its lifecycle are not automated or defined as infrastructure in this repository.
