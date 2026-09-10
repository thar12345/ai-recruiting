# PUB-12 local acceptance evidence

**Date:** 2026-09-10

**Branch:** `feat/pub12-publish-completion`

**Exact integrated base:** `931947c018f27f0d46ed9e5c4a2d18d731db603b`

**Scope:** provider-free local implementation evidence only

**Integrated candidate:** `integrate/sending-production-final`, submitted as
PR #386. This record does not claim the candidate is merged or that its current
exact-head CI and Database checks are green.

The exact PUB-12 delta was subsequently composed without code conflicts onto
SND-17/SND-19 base `19dfd6a8`. That composition retains SND-17's `073000`
migration head and web runtime floor. The database results below remain
attributable to the exact evidence base above; the composition pass used only
targeted non-database checks and does not relabel them as a post-fan-in run.

This index contains no candidate, Member, provider-account or credential data.
Synthetic fixtures use generated identifiers and the reviewed fake provider
ports. Local results do not authorize a hosted deployment, enable a provider or
establish the separately owned Candidates drawer/Triage/provider gates.

## Accepted local evidence

| Boundary                                    | Fixture and expected result                                                                                                                                                                                     | Observed result                                                                | Command / checked evidence                                                                                                                                                                                                                                                                            |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean integrated database                   | Every checked migration applies; runtime logins and health are usable                                                                                                                                           | Passed twice, including a clean post-backup reset                              | `pnpm local:setup`; `pnpm local:health`                                                                                                                                                                                                                                                               |
| Publish predecessors and later replacements | Suites 37/38/39/42 remain green after M11/M13 and the full migration chain                                                                                                                                      | Passed: 72 files, 3,781 assertions                                             | `pnpm db:test`; `supabase/tests/37_member_blocked_reason.test.sql`, `38_publish_campaign_members.test.sql`, `39_launch_requires_verified_email.test.sql`, `42_heyreach_export.test.sql`, `47_suppression_cascade_and_lead_controls.test.sql`, `65_member_sending_facets.test.sql`                     |
| Lost publication response                   | Drop the actual post-commit browser response; Retry preserves the original request and returns exactly one batch                                                                                                | Passed in the real-route browser suite                                         | `apps/web/e2e/outreach-publish.spec.ts` — “replays the original request under its own key when the response is lost”                                                                                                                                                                                  |
| Lost parent/child fan-out                   | Recover canonical persisted parent/child intent, advance only durable ordinals and preserve valid siblings after one transport loss                                                                             | Passed through production repository/workflow composition and local PostgreSQL | `pnpm test:integration`; `apps/workflows/testkit/verify-enrichment-integration.ts`                                                                                                                                                                                                                    |
| Stale-generation Retry                      | A fresh key against generation zero after generation one exists is refused; generation, successor outbox identity and two-event lineage do not change                                                           | Passed through the protected web database port and local PostgreSQL            | `pnpm test:integration`; `apps/workflows/testkit/verify-enrichment-integration.ts`                                                                                                                                                                                                                    |
| Lost enrichment completion acknowledgement  | One provider-fake call commits; replay observes the original completion and does not spend another call                                                                                                         | Passed through the registered fake worker and real route reload                | `pnpm test:integration`; `apps/web/e2e/outreach-publish.spec.ts`                                                                                                                                                                                                                                      |
| Committed-but-unanswered export             | Storage upload and metadata commit succeed, both the commit response and bounded resolution response are lost, explicit replay performs no upload, and reload exposes one history entry with the original bytes | Passed at 320 px with reduced motion, keyboard disclosure operation and axe    | `apps/web/e2e/heyreach-export.spec.ts` — “recovers a committed export whose response was lost without changing its bytes or history”                                                                                                                                                                  |
| Export authorization and immutability       | Orphan/overwrite/delete/cross-Role/revoked reads fail; archive/replay and history downloads retain the committed bytes                                                                                          | Passed in the real-route browser suite                                         | `apps/web/e2e/heyreach-export.spec.ts`                                                                                                                                                                                                                                                                |
| Publish/export route regression             | All focused real-route publication, enrichment recovery, export, Storage and download cases pass                                                                                                                | Passed: 26/26                                                                  | `pnpm --filter @provena/web exec playwright test e2e/outreach-publish.spec.ts e2e/heyreach-export.spec.ts`                                                                                                                                                                                            |
| Persisted Members/Sending regression        | M1→M13 snapshot ordering, pagination, unavailable gates, member controls, disclosure focus and responsive accessibility remain coherent                                                                         | Passed: 11/11, including 320/768/1440 px, both themes, enlarged text and axe   | `pnpm --filter @provena/web exec playwright test e2e/outreach-members.spec.ts`                                                                                                                                                                                                                        |
| Selection contract regression               | Unknown response, changed gates, bounds, focus trap, pending dismissal, responsive containment and reduced motion remain coherent                                                                               | Passed: 12/12                                                                  | `pnpm --filter @provena/web test:e2e:publish`                                                                                                                                                                                                                                                         |
| Backup classification                       | The checked backup/recovery manifest and restore smoke remain valid for immutable export relations and Storage metadata                                                                                         | Passed before the final clean browser reset                                    | `pnpm backup:recovery:smoke`                                                                                                                                                                                                                                                                          |
| Schema projection                           | Checked migrations and generated Prisma projection agree                                                                                                                                                        | Passed after final browser acceptance                                          | `pnpm db:drift`                                                                                                                                                                                                                                                                                       |
| Type and focused unit boundaries            | Changed workflow and browser fixture/test code compiles; focused fan-out/recovery and export action/sheet tests pass                                                                                            | Passed: workflow 52 tests; web export 51 tests; web/workflows typechecks       | `pnpm --filter @provena/workflows exec vitest run src/inngest/enrich-publication.test.ts src/inngest/enrichment-recovery.test.ts`; `pnpm --filter @provena/web exec vitest run src/features/outreach/components/heyreach-export-sheet.test.tsx src/features/outreach/heyreach-export-actions.test.ts` |

The aggregate web unit invocation also exposed one unrelated timing failure in
`member-sending-controls.test.tsx`: the assertion read the alert while the
button still said “Resuming…”. Its focused owning tests and accepted SND-16 head
are outside this PUB-12 write set; no PUB-12 code imports or changes that
component.

## Evidence still owned outside this local slice

- PR #386 is open. Its required exact-head CI and Database checks must be green
  before merge; this local record does not claim that result.
- A fresh provider-free computer-use walkthrough completed against the integrated
  candidate with synthetic persisted fixtures. It exercised keyboard Stop
  confirmation and focus return, durable Stop/Resume state after reload, a reply
  with no invented Triage link, and truthful mailbox-health/default-off Resume
  presentation. No hosted service or provider was contacted, and no sanitized
  screenshot bundle is claimed here.
- Hosted exposure, rollback ownership, real candidate supply, Crust entitlement,
  any HeyReach import and Triage destination remain separately authorized gates.
- The final integrated local matrix used the repository's pinned Node 24.19.0.
  PR #386's required exact-head checks still must rerun after this documentation
  reconciliation.
