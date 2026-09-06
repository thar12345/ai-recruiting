# Local AI enablement — human prerequisites and decisions

Status: `Superseded`; original research dated 2026-09-04. This preserves the
prerequisites proposed in the [implementation plan](./plan.md). Its archive
notice links current procedures and recorded acceptance evidence. The gates,
unchecked boxes and provisional budget below describe the historical planning
baseline, not today's readiness or authorization. Use the linked permanent
runbooks for any new execution; this archive authorizes no account change or
paid request.

## What must happen before coding starts

There is no need to buy another service before fixing Company Brain retries or
writing provider-free tests. The distinctions below matter: an **engineering
prerequisite** blocks the affected implementation; an **activation prerequisite**
blocks live execution, not offline work.

| Gate | Human action and evidence                                                                                                                                                                                                   | Required before                                                                                     | Owner                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| H0   | The user has confirmed only the four feature areas below. Assign the stack coordinator, core implementation owner and reviewer; no further feature-scope choice is pending.                                                 | Starting the scoped stack; ownership assignment does not reopen scope or block read-only diagnosis. | Product owner + core engineering owner/reviewer |
| H1   | Confirm the worktree and disposable local-data policy; arrange Node 24.19.0, pnpm 11.24.0, Docker, local Auth/Member access, and exclusive use of the database test lane. Preserve any local data before approving a reset. | Running reset/server-backed checks; not reading code or adding unit tests.                          | Developer                                       |
| H2   | Verify the OpenAI API project's billing, credential permission, exact model access, and Company Brain web-search permission. Record only a non-secret readiness attestation.                                                | A14's first paid canary, not A01–A13 coding.                                                        | OpenAI account/project owner                    |
| H3   | Approve the exact data cohort, environment, commit, OpenAI cost/attempt limits, retention posture, and stop procedure.                                                                                                      | Any real model/provider request; renew for any changed authorized cohort.                           | Product + privacy/security + account owner      |
| H4   | Approve the narrowly local prompt-lifecycle procedure and runbook exception. Designate who may activate reviewed prompt IDs in the verified local database.                                                                 | A10 implementation of the exception; execution additionally requires H1–H3.                         | Engineering + database owner                    |

Do not mark H1–H4 complete from this document. They require human evidence,
some of which is outside the repository. No hosted resources are prerequisites
for this local plan.

## H0 — confirmed scope and core ownership

The user has confirmed these four existing feature areas, and nothing beyond
them:

- JD ingestion: pasted text and the existing deterministic public-URL retrieval
  and storage path. No standalone JD AI or implicit Role Brain JD consumption.
- Role Brain: initial extraction from text transcripts and later-transcript
  diffs, review/application, approval and recovery.
- Company Brain: initial public-web research, refresh, preservation of human
  edits and recovery.
- Strategy: generation and the conversation agent, with exact-current
  review/approval and explicit confirmation of proposals.

Assign the stack coordinator, implementation owner and reviewer for these
existing A2/A3/A4 and JD paths. They own acceptance-rubric review and ticket
handoffs within this boundary; no additional product-inventory decision is
pending. The 18-ticket stack ends at A15.

Slack is not integrated and is excluded: no Slack account, credentials, setup,
workflow or cross-team Slack handoff is required. Candidate sourcing/scoring,
outreach, reply drafting, enrichment, audio transcription and other new AI
capabilities are also excluded. Company research uses the existing OpenAI web
tool; no structured company-data vendor integration is added.

Canonical references: [PRD](../../PRD.md),
[database architecture](../../DATABASE_ARCHITECTURE.md), and the current
implementation boundary in [README](../../../README.md).

## H1 — prepare the actual local environment

1. Use the repository's exact toolchain. Install dependencies with
   `pnpm install --frozen-lockfile`; install Chromium with
   `pnpm test:e2e:install` when browser testing begins.
2. Follow [local development](../../LOCAL_DEVELOPMENT_AND_TESTING.md), not a
   generic Supabase tutorial. `pnpm local:setup` **resets local PostgreSQL**;
   use it only after preserving wanted local state and acquiring the shared
   test lane. The plan does not authorize a reset of the current worktree.
3. For manual product use, configure local Google OAuth privately and the
   documented Member sync. `pnpm local:members:configure` records exactly the
   supported three operator identities privately; it is not a general-purpose
   user-creation command. Automated tests keep their synthetic Auth harness.
   If normal local Google sign-in already works, no new OAuth setup is needed.
   Otherwise a Google development OAuth client is a separate human prerequisite
   for manual UI acceptance: privately configure
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET`, and match its authorized
   redirect to the local Supabase Auth callback. Do not copy production Google
   credentials or turn a test-only login bypass into the product sign-in path.
4. Prove the verified local Docker topology and schema revision. Web uses port
   3000, workflows 3001, Inngest 8288, and PostgreSQL 54322. `pnpm dev` starts
   the three application/workflow processes; it does not start Supabase.
5. Before changing worker credentials, pause only processes/functions you own
   and inspect pending/leased work using A02's diagnostics. An existing shared
   key can activate A2/A3 jobs immediately; A4's switches do not stop A2/A3.
   A03a must also isolate credentials in routine server-backed test processes;
   manually removing a key each time is not the final safety mechanism.
6. Do not solve setup by deleting failed jobs, clearing outbox history, or
   resetting without permission. Failed initial Company research has an
   explicit Retry path once A01 is deployed locally.

`/api/health` returning 200 proves process liveness. `/api/ready` proves its
implemented runtime/database conditions, not provider account access, active
prompts, empty backlog, or model quality.

## H2 — OpenAI account checklist

Use the API project's settings, not the coding-agent model picker. A model
available to this Codex session does not establish that the application's API
project can use the same identifier.

- [ ] Select a dedicated development project, or deliberately approve reusing an
      existing one. Verify API billing/available credit and current usage limits
      in that account. A configured key alone proves none of those conditions.
- [ ] Have the account owner grant the runtime identity permission to create
      Responses. A restricted key must permit the same operation; its scopes
      cannot add permissions missing from the identity. Prefer least privilege;
      an OpenAI Admin API key must never become `OPENAI_API_KEY`.
      [Official service-account permissions](https://developers.openai.com/api/docs/guides/terraform/service-accounts).
- [ ] Verify the exact selected model IDs are visible and allowed for the
      project. Check organization and project model restrictions, not just the
      API-key page. For Company Brain, verify hosted `web_search` is permitted
      by the organization/project policy. No separate search-provider key is
      required by the checked OpenAI web-search adapter. Terraform is **not** a
      prerequisite; the documentation establishes the controls, not a mandate
      to add Terraform to this repository.
      [Model/tool controls](https://developers.openai.com/api/docs/guides/terraform/project-controls),
      [Responses web search](https://developers.openai.com/api/docs/guides/tools-web-search).
- [ ] Configure both spend alerts and an enforced project limit appropriate to
      H3. As of this research, Project settings → Limits → Spend → Edit spend
      limit includes **Enforce a hard limit**. Alerts alone do not stop calls;
      hard-limit propagation can allow slight overshoot. Do not promise an
      exact dollar ceiling from the dashboard alone.
      [Official spend controls](https://developers.openai.com/api/docs/guides/spend-limits).
- [ ] Record the applicable request/token rate limits and permitted service
      tier. Worker concurrency and retry policy must fit the account; raising
      retry counts does not create credits or model permission.
      [Rate-limit guidance](https://developers.openai.com/api/docs/guides/rate-limits).
- [ ] Store the key privately in `apps/workflows/.env.local`, the checked
      consumer. Do not copy it into `apps/web`, a `NEXT_PUBLIC_*` variable, argv,
      a ticket, a screenshot, or Git. The root `.env.local` is not the
      workflows app's independent environment file. A03 documents the safe
      restart/reload process without printing values.
- [ ] After A01–A13, authorize A14 to verify the **exact request and persisted
      schema** for each selected capability. Model-list access or an unrelated
      successful chat request is not sufficient proof.

### Initial model selection

Keep the checked selection as the baseline, not as a claim of best quality:
Luna for existing Role/Company extraction and Terra for Strategy generation/chat.
The exact identifiers are documented as
[`gpt-5.6-luna`](https://developers.openai.com/api/docs/models/gpt-5.6-luna) and
[`gpt-5.6-terra`](https://developers.openai.com/api/docs/models/gpt-5.6-terra).
Availability to this account and task quality remain unverified. This is an
engineering baseline for the existing features, not a measured model ranking.

Select one model per capability after the rubric passes. A model, prompt, or
schema change creates a new immutable prompt version; there is no global
"use Luna everywhere" environment override. Optional comparisons require their
own budget; Claude, Gemini, embeddings, a vector database, fine-tuning and a
multi-provider router are not prerequisites.

## H3 — data approval and paid execution envelope

Routine unit, integration, database and browser tests remain provider-free.
The local paid lane is opt-in, not invoked by `pnpm check`, setup, CI or normal
fixture seeding. No paid request was made to produce this plan.

API data controls must be reviewed for transcripts, Company research and
Strategy conversation messages.
`store: false` is required by the checked adapters but does not by itself mean
zero retention. API content is not used for training by default; default abuse
monitoring can retain content for up to 30 days, subject to the account's
approved controls. Do not enable an unsupported retention mode or assume
web-search retention equals ordinary text inference.
[Official data controls](https://developers.openai.com/api/docs/guides/your-data).

The owner signs a short restricted execution record with:

1. Exact local worktree, commit, project, operator and capability list.
2. Input source and permitted fields. A2 uses synthetic transcripts initially;
   A3 needs a real public source, not an unresolvable `.example` domain. Use an
   existing approved public synthetic site, or separately approve nonsensitive
   public-company research. Do not silently deploy a fixture website.
3. Logical job IDs/cohort bounds, **maximum provider executions including
   retries**, maximum input/output tokens, tool calls and concurrency.
4. Provider-specific financial limits. Suggested first core envelope: A14's
   at-most-six compatibility requests and A15's at-most-twelve logical jobs,
   with an initial US$20 OpenAI ceiling. This is a proposed authorization, not a
   cost prediction. A14 must calculate conservative reservations using the
   actual selected prompts, retry policy and current pricing; reduce the cohort
   or obtain a higher approved limit if the worst case does not fit.
5. Include Company Brain web-search charges in the OpenAI reservation. No
   candidate batch, outreach or additional capability is authorized by this
   envelope.
6. A finite allowlist of local work and a no-unrelated-backlog preflight. Stop
   immediately on unauthorized input, raw sensitive telemetry, unsupported
   output, unexpected job families or reserve exhaustion. Account for calls
   already in flight; aborting cannot refund or un-send an API request.
7. A metadata-only evidence destination: commit, fixture case IDs, prompt/schema
   hashes, run/job/outbox IDs, safe status/error category, timestamps, token/tool
   counts, unknown-usage flags, and cost. Retain necessary private operational
   data only in the intended protected stores, not logs or PR evidence.

No ordinary implementation instruction grants this paid authorization. The
existing [Company Brain smoke runbook](../../OPERATIONS_RUNBOOKS.md#runbook-separately-authorized-company-brain-live-smoke)
allows one separately authorized execution capped at US$1; it does not authorize
this larger cohort or an extra Retry. A14 adds the separate local procedure
without weakening that existing runbook.

## H4 — prompt activation is local configuration, not a global migration flip

Approve A10's narrow addition to the operational contract: a reviewed local
tool may perform enumerated prompt-lifecycle **DML** only after the existing
worktree/Docker topology checks and lifecycle lock succeed. All new DDL still
comes from forward Supabase migrations. No hosted command, arbitrary SQL input,
web admin endpoint or automatic setup activation is added.

The tool must check exact prompt IDs, capability, model, schema/template hashes,
compatibility revision and single-active-version invariants. New prompt seeds
remain inactive in every environment until explicitly activated there. Existing
prompt rows cannot have their model/template/schema edited. Once activated or
retired, those timestamps cannot be cleared or changed.

For local A4 execution, both dimensions must be true:

- The appropriate reviewed prompt is active in the verified local database.
- `A4_STRATEGY_GENERATION_AI_ENABLED=1` or
  `A4_STRATEGY_AGENT_AI_ENABLED=1` is configured in workflows, independently,
  with the shared key. Use **exactly `1`**, not `true` or `0`; absence/blank
  disables that capability.

Pause A4 using its switches. Retiring a prompt is one-way; a retired prompt
needs a new version to return to service. Do not "roll back" by clearing
`activated_at`, restoring old model defaults, or editing AI-run history.

## Services that are not required for this plan

No Claude/Anthropic key, Gemini key, separate web-search vendor, Crunchbase,
Crust, Slack, Instantly, HeyReach, Granola API, paid Inngest Cloud, Langfuse,
vector database, Vercel deployment or hosted Supabase is required to run the
four confirmed feature areas locally. Text transcripts are pasted/uploaded;
audio recording/transcription remains outside this plan. Company research uses
OpenAI's web tool; JD extraction uses the checked bounded HTTPS reader.

Do not add an Instantly key for this work. If a developer already has one,
routine test processes must still isolate it under A03a: the existing sending
workers can place paid domain/mailbox orders, and reconciliation can configure
mailboxes or update sender identity. None of those operations is authorized by
this AI plan. Slack remains excluded, with no setup or account requirement.
