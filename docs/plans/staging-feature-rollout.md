# Staging feature rollout

| Field                    | Value                                      |
| ------------------------ | ------------------------------------------ |
| Status                   | Active                                     |
| Owner                    | Repository operator with Codex             |
| Tracking                 | User-requested staging deployment          |
| Target                   | Existing staging only                      |
| Target branch            | `main`                                     |
| Verified repository base | `9bd06cefa8b7f7d51907e24c0560e63782d31cc5` |
| Last verified            | 2026-09-06                                 |
| Review cadence           | Before each hosted mutation and release    |

## Outcome

Deploy the current application to the existing staging web/workflow projects,
admit exactly the three configured local operators through Google OAuth, and
enable the implemented Brain, Strategy, and campaign-copy AI features.

### Success measures

- The staging release serves the intended Git SHA and passes both authenticated
  readiness checks, exact Inngest registry sync, and the infrastructure canary.
- Supabase has the exact staging origin/callback, the checked admission hook,
  Google sign-in, and the three operator memberships.
- The workflows deployment has the OpenAI credential and both Strategy gates;
  the reviewed Strategy prompts are active and a synthetic AI journey succeeds.
- No production resource, local product data, or real outreach is changed.

## Current evidence

- `git pull --ff-only origin main` advanced the clean checkout to the base above.
- The last successful staging release is run `33801039420`, SHA
  `ef69c6a30f285d3828c4f27fd2e954d435072b57`.
- Hosted migrations stop at `20260904040000`; current code requires head
  `20260906070000` and minimum runtime `20260904200000`.
- The checked additive release refuses this contract-floor transition, both at
  serving-runtime preflight and in the hosted database provisioner.
- Hosted counts are zero for Members, Roles, Companies, sending domains,
  mailboxes, Role Brain versions, job runs, and outbox events.
- Initial hosted Auth had no Google client or admission hook and a localhost
  site URL. It now has the exact staging origin/callback, admission hook and
  operator-authorized copy of the local Google client. All providers remain
  disabled pending release and membership setup.
- The local private operator configuration contains exactly three addresses.
- The reused Google client is internal to the existing Workspace organization;
  all three configured operators use its domain. The staging Supabase callback
  is saved and the local callback remains present.
- The workflows-local OpenAI credential was transferred directly into the staging
  GitHub secret store; both staging Strategy variables were set to `1`. No
  deployment has consumed these values yet.

## Scope and constraints

Use the existing staged release topology. Keep the ordinary additive release
and production behavior unchanged. A contract upgrade must explicitly verify an
empty staging target; it cannot claim that an incompatible old runtime is a
valid rollback target. Never reset hosted data, lower a recorded schema floor,
weaken admission, publish credentials, or copy local recruiting data.

The repository requires a human to merge a PR. Prepare any necessary release
change and validation before asking for that final action.

## Delivery and validation

1. Verify existing hosted resources and the local configuration using sanitized
   metadata; retain the prior deployment identities and schema window.
2. Prepare and verify the missing contract-upgrade operating path for this empty
   staging environment. Use targeted release/provisioner tests and `pnpm check`
   for code changes; database and browser acceptance remain required when those
   surfaces change.
3. Configure the exact Google callback and admission hook, with sign-in disabled
   until membership and application readiness have been verified.
4. Release current code through the checked protected staging workflow, activate
   reviewed AI prompts, admit the three operators, and verify a synthetic journey.
5. Record release evidence and update permanent deployment/operations status.

## Rollout and recovery

The current normal release cannot safely cross the contract floor. Do not
dispatch it expecting a successful deployment or use the consumed bootstrap
exception. For a contract upgrade, build before mutation and recover forward to
the verified new candidates if the old applications no longer support the
database. Preserve all migration and audit history. Google sign-in stays closed
until final verification.

## Open decisions

- The operator authorized reuse of the local Google OAuth client. Its staging
  Supabase callback is saved in Google Cloud; the local callback is preserved.
- The contract-upgrade path needs final validation and human merge before dispatch.

## Validation evidence

The latest `main` Database run `34067141655` and CI run `34067141654` passed
for the verified repository base.
The final 39 targeted provisioner, workflow, and prompt activation tests passed.
`pnpm install --frozen-lockfile` and `pnpm check` passed in an isolated checkout
containing the exact code change and the committed Supabase configuration,
including 1,179 script tests, all package/application unit tests, and both app
builds. The original checkout's private Google overlay was preserved; it is
intentionally different from the default Auth configuration asserted by the
static contract test. Read-only hosted emptiness, parameterized query, and
admission-hook checks passed. The PR's GitHub CI and Database runs remain pending.
No release, hosted migration, membership change, prompt activation, or paid
provider smoke has been performed in this task yet.
