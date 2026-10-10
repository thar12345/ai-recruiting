# Fixture and synthetic user rules

Contents:

- Synthetic Member
- Rules for `*-fixture.ts` files
- Which login to use
- Cross-app import exception
- Worker bridges
- Checklist

## Synthetic Member

Automated tests never need Google (`README.md`, "Automated tests never need Google; they create synthetic users"). Import `test` and `expect` from `apps/web/e2e/authenticated-test.ts`, not from `@playwright/test`, in any spec that signs in.

What `authenticated-test.ts` does for each test that asks for `syntheticSession`:

1. `localAuthRuntime` (worker scope) forks `apps/web/e2e/local-auth-runtime.ts`. It verifies the local Supabase topology, requires an empty Member allowlist, proves public password sign-up is denied, then reports the local publishable key. It only accepts `http://127.0.0.1:54321`.
2. `requireApplicationOrigin` refuses any base URL outside `supportedApplicationOrigins`: 3100, 3101 and 3102 on `127.0.0.1`.
3. `createFixture` inserts, in one transaction: an `auth.users` row, an `auth.identities` row (provider `google`, example.invalid address), and then, after `set local role provena_migrator`, an active `app.members` row. It first checks that no rows with these ids exist.
4. It signs in with the local password grant, then `createServerClient` from `@supabase/ssr` encodes the session cookies. `browserStorageState` turns them into a Playwright storage state for `127.0.0.1`. It refuses secure, foreign-domain or non-root cookies.
5. After the test, `removeFixture` deletes the Member, its audit rows, and the auth rows, then proves every count is zero. This is the only teardown the Member fixture does.

Fixtures you can destructure: `syntheticSession` (its `.ids.memberId`, `.member`, `.allowlistEmail`, `.storageState`), `member`, `allowlistEmail`, and `revokeMember()`.

Use `revokeMember()` to prove a revoked Member fails closed on the next request (`apps/web/e2e/auth.spec.ts`).

## Rules for `*-fixture.ts` files

These come from the header comments of the existing fixtures. Cite the file when you follow one.

1. Write through the real SQL producers. `apps/web/e2e/triage-fixture.ts` header: replies are written through `private.record_sending_observation`, `private.record_reply` and `private.record_unattributed_inbound` as the worker login, then `private.accept_reply_handoff`, "so the reply trigger sets each thread's state rather than the fixture".
2. Write directly as `provena_migrator` only for facts with no producer yet. Name the gap in a comment and point at the pgTAP test that writes the same rows. `triage-fixture.ts` does this for the assistant label and the handled closing facts, citing `supabase/tests/136_triage_reads.test.sql`.
3. Use a fresh Company and Role per fixture. `apps/web/e2e/outreach-fixture.ts` header: a Role owns at most one domain, so a second fixture on one Role could not be written. `apps/web/e2e/company-suppression-fixture.ts` header: a shared seeded Company makes tests depend on order and on earlier runs.
4. No teardown of append-only history. `outreach-fixture.ts` header: campaign versions, publication batches and candidate state events refuse update and delete triggers, "a test must not be able to remove what production cannot". `triage-fixture.ts` header: replies, label events and audit rows are append-only, and CI rebuilds the database. Local and CI databases are rebuilt by `pnpm local:setup`.
5. Restore shared state you change. `triage-fixture.ts` `withPromptActive` records the prompt's `activated_at` and `retired_at`, activates the seeded prompt for one operation, and puts it back in a `finally` block, so no other suite sees it active. A second Member is removed the same way (`removeOtherTriageMember`).
6. Keep everything synthetic and offline. Use `example.test` or `example.invalid` addresses (reserved names, see `company-slack-channel-fixture.ts`). Nothing contacts a provider. The web server has no provider key, and any worker is a source-level test double.
7. Fail with a content-free error. `authenticated-test.ts` throws fixed messages. `triage-fixture.ts` keeps the database's own message because "without it every schema mistake looks identical"; it holds no personal data.
8. Give each connection an `application_name` starting `provena_e2e_`, with a connect timeout and query timeout of 10 s, and always `end()` it in `finally`.
9. Run each write set in one transaction. Roll back and rethrow on error.

## Which login to use

| Need                                        | Connection                                                                   |
| ------------------------------------------- | ---------------------------------------------------------------------------- |
| Insert product rows that have no producer   | `resolveLocalDatabaseConnectionUrl()` then `set local role provena_migrator` |
| Call a `private.*` function the worker owns | `localWorkerDatabaseUrl` from `scripts/local/environment.ts`                 |
| Call a function the web app owns            | `localWebDatabaseUrl` from the same module                                   |

The comment in `outreach-members-fixture.ts` explains why: "Use the real runtime login: the fixture owner may not assume worker roles." Do not `set role` to a runtime role from the owner connection.

`triage-fixture.ts` also defers constraints (`set constraints all deferred`) in its migrator wrapper so a multi-table insert order does not matter.

## Cross-app import exception

`apps/web` may not import `apps/workflows`. The one allowed exception is `apps/web/e2e/outreach-enrichment-worker-fixture.ts`. The rule `deployables-do-not-import-each-other` in `dependency-cruiser.config.mjs` exempts that exact path with `pathNot`. It imports workflow functions (`createEnrichCampaignMember` and others) and the `@inngest/test` engine to run the enrichment worker in a child process.

Do not widen the exemption. If a new spec needs worker behaviour, first look for an existing bridge.

## Worker bridges

Some specs need a worker's effect without a worker service. The existing patterns run source code in a forked, owned, provider-free process:

- `apps/web/e2e/campaign-control-worker-fixture.ts` forks `apps/workflows/testkit/sending-campaign-browser-worker.ts` with `providerFreeTestEnvironment()`.
- `apps/web/e2e/sourcing-worker-bridge.ts` and `apps/web/e2e/sourcing-activation-worker-bridge.ts` settle Sourcing work with a validated (zod) result message.
- `apps/web/e2e/slack-phase1-journey-fixture.ts` drives the Slack journey with injected provider fakes.

Each uses `providerFreeTestEnvironment()` so the child has no provider credentials. Validate every message from the child with a runtime schema.

## Checklist

- Fresh Company and Role per fixture, assigned to `syntheticSession.ids.memberId`.
- Producers, not table writes, wherever a producer exists.
- Right login for each call.
- No deletes of history. Every shared row you touch is restored.
- No real address, name or credential. No provider call.
- A test asserts the stored rows too when the story is about persistence (for example `readCandidateApprovalFootprint` in `apps/web/e2e/sourcing-fixture.ts`).
