# Integration API Readiness and F5 Spike Dossier

- Status: mixed current-boundary and future-provider readiness dossier
- Last verified: 2026-09-09 for the A5 Search/scoring/import/Strategy-expansion
  contracts and shared provider-free Crust capability/pacing controls; 2026-09-04 for the checked A4 Strategy generation,
  review, confirmation-only agent, and default-off OpenAI adapter paths;
  2026-09-03 for A3 Company Brain; 2026-09-02 for the Instantly observation;
  2026-08-30 elsewhere
- Scope: Provena OS V1 sourcing, enrichment, outreach, reply sync, and Slack
  approval integrations

## Executive decision

The planned providers can plausibly support Provena OS V1, but public
documentation alone cannot make any third-party API a 100% immutable contract.
The strongest defensible lock is:

1. a dated API version or OpenAPI snapshot;
2. the selected account's actual plan and endpoint entitlements;
3. sanitized request and response fixtures from a live test;
4. contract tests for success, empty, duplicate, rate-limit, timeout, and
   ambiguous-outcome paths;
5. written vendor answers for undocumented security, data-rights, and lifecycle
   behavior; and
6. production reconciliation and drift monitoring.

On that standard, the Friday decisions are:

| Integration   | What official documentation establishes                                                                                                                                                                                                 | Status before the live spike                                                                                                                                                                                                          | Binding fallback if the gate fails                                                                                                                |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Crustdata     | Structured search covers the principal recruiting filters. Profile enrichment returns scoring evidence. The separate Contact Enrich API can return personal emails with address-level deliverability states.                            | Conditional go. Contact Enrich is plan-gated, public contracts conflict in several places, and cohort precision/fill/freshness are unknown.                                                                                           | Keep sourcing/manual import, do not publish email-eligible candidates, and evaluate Clay behind the same enrichment port.                         |
| Slack Connect | A Provena-installed app can publish into a shared channel; external members can receive app content and generate events. Slack documents interactions, modals, message updates, retries, and shared-channel metadata.                   | Hold at ADR-0004's compatibility gate. The docs do not explicitly guarantee that an external member's trigger can open a modal using the installing workspace's bot token.                                                            | Install the app in each client workspace and reshape B5 around per-client installations and tokens.                                               |
| Instantly     | V2 documents done-for-you account orders, warmup controls and analytics, campaigns, bulk lead import, reply endpoints, and webhooks.                                                                                                    | Conditional go. The plan (Hyper Growth), ordering entitlement, and a simulated Google DFY quote were Observed on 2026-09-02; a real development webhook, a live account's warm-up fields, and effective warmup policy are unverified. | Do not launch email; retain durable launch intent and use a manually controlled provider path until the adapter passes.                           |
| HeyReach      | The current public API documents paginated conversation reads, full chatroom reads, message sending, lead stop, campaign lead import, and reply webhooks.                                                                               | Read-sync is a conditional go. In-OS send is a no-go until the exact account proves access and ambiguous-send reconciliation.                                                                                                         | Make the committed **Copy reply** path final. Continue read-only polling; operate sends in HeyReach.                                              |
| Crunchbase    | REST v4 documents organization entity lookup, organization search, and autocomplete. A Basic license exposes exactly those three endpoints; every other endpoint requires an Advanced or Commercial license, and the free tier is gone. | **No-go until contractual.** A harder blocker than the others: the public Data Access Terms do not grant the two rights V1 is designed around — storing Crunchbase fields in our own database, and using them on behalf of a client.  | Company Brain reverts to web research only (V1-INT-23); review-card logos fall back to the initial-based placeholder V1-REV-11 already specifies. |

No paid order, provider send, real outreach, external-workspace installation, or
hosted mutation was performed for this research. Those are intentional F5
experiments requiring the account owner, synthetic or consented test identities,
and explicit operational approval.

## Evidence labels

This dossier uses four evidence levels:

- **Repository**: behavior proven by checked code, tests, migrations, or current
  repository documentation.
- **Documented**: behavior stated in a current official provider source.
- **Observed**: behavior captured from the selected account in a sanitized live
  probe.
- **Contractual**: entitlement, data rights, support, or lifecycle behavior
  confirmed in the commercial agreement or in writing by the provider.

A feature must not be described as live or locked when its decisive evidence is
only Documented. Marketing pages are useful discovery evidence, not an API
contract or service-level agreement.

## Product and current repository boundary

Provena OS is an internal recruiting operations system for one role end to end:

    intake
      -> sourcing
      -> candidate review
      -> email and LinkedIn outreach
      -> reply triage
      -> client approval in Slack
      -> human introduction

The V1 outcome is three client-approved candidates for one role in one week. The
canonical product intent is in the [PRD](PRD.md), while the durable integration
rules are in
[Inngest and Integration Contracts](INNGEST_AND_INTEGRATION_CONTRACTS.md).

Most recruiting routes remain deterministic fixtures, but the checked
implementation now includes narrow live slices. Google-only OAuth/SSR,
continuing active-Member authorization, Settings Member administration, Role
intake/Role Brain work, Role sending setup, Company suppression, and the stored
Company detail route use protected PostgreSQL functions. The Role Sourcing page
now uses protected Strategy generation/retry, workspace, direct-edit,
exact-current approval, private conversation, Sourcing Run/results,
Candidate-import, and Strategy-expansion contracts. Worker-only reads and claims
expose exact approved content only while every readiness operand remains current.
Hosted Auth and provider-account activation remain separate release decisions.

For A3 specifically, inline Company creation persists one IDs-only Company
Brain request. The singleton A3 dispatcher claims only that event; the fenced
Company worker uses the workflows-only `OPENAI_API_KEY` when present and calls
the Responses API with required public-web search, strict output,
`store: false`, at most four tool calls, no SDK retry, and a 30-second adapter
deadline. Missing configuration and provider failures become controlled
persisted states. A daily 02:17 UTC scheduler queues at most 25 due monthly
refreshes without calling the provider, and refresh completion preserves
CPL-owned sections through exact pointer/lock fencing. Local and CI coverage
uses injected fakes. No hosted A3 rollout or live OpenAI call was performed by
the implementation stack.

The generic, A2, A3, A4, and A5 dispatchers are mutually exclusive. The complete
checked Inngest route registers 34 functions: the five dispatchers; the two Role
Brain generators; Company Brain, Strategy, Strategy-agent, campaign-copy,
enrichment, bounded Search, Candidate-import, Candidate-scoring,
Strategy-expansion, feedback-review and A5-recovery workers; eleven derived failure handlers; the
Company refresh scheduler; Instantly reconciler and sending provisioner; and the
infrastructure canary. A4 owns
exactly two IDs-only events: Strategy generation and agent response. Its workers
reload pinned inputs inside sensitive steps and are exercised against the real
local database only with injected test fakes. Production composition selects
each reviewed OpenAI port independently only when that capability's exact-`1`,
default-off gate and the shared workflows key are both present; otherwise it
injects the corresponding unavailable port. Both prompt rows remain inactive,
no hosted gate was enabled, and no A4 provider call was made.
Role-sending events are published by the generic lane and consumed by
`provision-role-sending-v1`. The Settings Instantly connection card reads the
stored global connection and mailbox warm-up summary; HeyReach and Slack remain
placeholders. No Crustdata, Clay, Slack, HeyReach, or Crunchbase adapter is
activated by these slices.

A5-01 froze the server-safe version-1 request/profile/scoring schemas, synthetic
conformance fixtures, complete Strategy-leaf capability matrix and inert manual
probe. Later A5 revisions add the compiler, durable Run/search/scoring/import and
Strategy-expansion boundaries described here. Registration is still not evidence
that a production provider adapter is selected or a hosted gate is active.

A5-02 replaces Contact-only account discovery in the existing reconciler and
publication preflight with one neutral, bounded Search/Profile/Contact inventory
plus credits read. Missing `CRUSTDATA_API_KEY` remains inert. Validated evidence
is stored as independent current proofs, legacy Contact consumers keep their
existing DTO, and a reported aggregate token cap is coordinated across free
discovery, future A endpoints and B Contact calls without merging their physical
permits or business budgets. Discovery stages one exact expiring permit on the
shared token row, blocking all credentialed A/B admissions across both account
reads. The transport paces the second read from the first read's actual dispatch
using the strictest durable or newly observed cap, honors a successful first
read's Retry-After before the second dispatch, and refuses when either boundary
cannot fit the shared deadline. A successful Retry-After also extends the
same shared A/B cooldown, and the retained legacy Contact adapter/settlement
uses the same cap and exact permit lifecycle. Settings can read the three capability outcomes
independently. No Sourcing Run, Search/Profile call, new workflow registration,
provider activation or live account request is added by this slice.

### V1 integration responsibilities

| Product step                   | Canonical state                                                          | Provider role                                                                                                                                        |
| ------------------------------ | ------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Role intake and rubric         | PostgreSQL                                                               | JD URL fetch or pasted text supplies untrusted input; OpenAI may produce a structured draft for human review.                                        |
| Company Brain                  | PostgreSQL immutable versions/items with section ownership and citations | The checked OpenAI adapter supplies bounded public-web research; missing or unsupported facts remain unknown.                                        |
| Company research refresh       | PostgreSQL monthly job intent plus exact-base immutable reconciliation   | The checked scheduler queues due work; the same worker updates only machine-owned sections and preserves CPL edits.                                  |
| Future structured company data | Separate provider-neutral contract not implemented by A3                 | Crunchbase remains blocked; deterministic initials replace provider logos until a separately approved slice exists.                                  |
| Review evidence                | PostgreSQL candidate snapshot captured at surface time                   | Crustdata Search supplies the entitled timeline fields; withheld descriptions/summary/skills stay unknown. A6 may add bounded Tier-1 Profile Enrich. |
| Person sourcing                | PostgreSQL search run and immutable candidate snapshots                  | Crustdata searches and enriches. Clay is a fallback only.                                                                                            |
| Contact eligibility            | PostgreSQL contact points, provenance, suppression, and safety decision  | Crustdata or Clay provides evidence; the provider never decides outbound eligibility.                                                                |
| Email campaign                 | PostgreSQL campaign, launch intent, membership, and send ledger          | Instantly executes provider-side warmup and sending.                                                                                                 |
| LinkedIn campaign              | PostgreSQL campaign/membership/reply cursor                              | HeyReach executes campaign operations and supplies conversations.                                                                                    |
| Client approval                | PostgreSQL approval decision and audit trail                             | Slack renders cards and conveys interactions; Slack is not the record of truth.                                                                      |
| Durable orchestration          | PostgreSQL outbox/inbox/effect records                                   | Inngest schedules and retries work; its 24-hour dedupe is not permanent idempotency.                                                                 |

### Non-negotiable invariants

- PostgreSQL is canonical. Provider IDs and raw states are mappings, never an
  alternate source of truth.
- Persist intent before an external side effect or an Inngest handoff.
- A retryable step must have an idempotency or reconciliation strategy for the
  response-lost-after-success case.
- Events contain versioned, non-sensitive identifiers, not profiles, emails,
  message bodies, transcripts, credentials, or resumes.
- Store contact type separately from verification. Only a personal address with
  an accepted verification state may become email-eligible.
- Re-run suppression, approval, ownership, campaign state, and contact-safety
  checks immediately before every provider send.
- Treat webhook and provider payloads as untrusted. Validate at ingress, preserve
  unknown fields for diagnostics, and fail closed before state mutation.
- Never infer that a provider's “valid” email belongs to the intended person;
  identity match, address type, and deliverability are distinct claims.
- Redact provider tokens, Slack response URLs, signed object URLs, message bodies,
  and contact data from logs and workflow events.

### Requirement traceability

The integration work is only successful when it supports the product transitions,
not merely when an endpoint returns HTTP 200.

| V1 capability      | Required product behavior                                                                                                                                                                                    | External evidence needed                                                                                                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Intake             | Capture company, role, JD, recruiter context, location, compensation, must-haves, nice-to-haves, and disqualifiers. Produce human-reviewable Company Brain, success profile, and sourcing strategy drafts.   | JD fetch must preserve source/failure and fall back to paste. AI output must validate, cite factual research, expose uncertainty, and remain editable before acceptance.                                 |
| Sourcing run       | Execute a reviewed strategy, normally pull 100–500 people (default 300), retain the compiled query and immutable provider evidence, and score/explain candidates against the rubric.                         | Search needs deterministic pagination, IDs, current/past employment, location/tenure, and enough enriched evidence for every displayed score reason.                                                     |
| Contact enrichment | Enrich only the intended candidate cohort and distinguish personal/business, verified/risky/unverified/invalid, freshness, and provenance.                                                                   | A provider must explicitly return address type and verification; a found address or successful identity match is insufficient.                                                                           |
| CPL review         | Show why each candidate matched and allow shortlist/pass without provider mutation. Review decisions must remain stable if provider data later changes.                                                      | Persist snapshots and citations rather than render live vendor responses. No provider is canonical for review state.                                                                                     |
| Email outreach     | Draft and approve copy, publish eligible memberships, warm sender infrastructure, ramp safely, send only verified personal addresses, and stop on reply/suppression.                                         | Instantly must expose account readiness, campaign/lead mapping, stop behavior, delivery/reply events, and reconciliation after webhook or request ambiguity.                                             |
| LinkedIn outreach  | Associate a manually or programmatically managed HeyReach campaign, sync conversations/replies, and stop future touches when safety policy requires.                                                         | Conversation polling must be lossless under ties/overlap. Stop and reply-send are separate capability gates.                                                                                             |
| Triage             | Merge email and LinkedIn replies into one canonical queue, classify with human override, preserve the original provider evidence, and prevent a later send after a reply.                                    | Provider message identity/order and recovery must be understood. AI classification never sends or changes provider state by itself.                                                                      |
| Client approval    | Publish accessible candidate cards, accept Approve/Pass/Comment from the authorized external client, update the card, and preserve thread context/audit.                                                     | Slack installation/team identity, cross-workspace interactions, modal, event subtype, authorship, retry, and disconnect behavior must pass.                                                              |
| Handoff            | After approval, let the operator make a human introduction and record the outcome.                                                                                                                           | No calendar or ATS API is required for V1; do not expand the integration surface accidentally.                                                                                                           |
| Company record     | Persist firmographics, logo, headcount, and funding locally with per-field provenance; refresh monthly without overwriting CPL edits; render logos with no per-card provider call (V1-INT-26/27, V1-REV-11). | Crunchbase entitlement plus **written storage, refresh-cadence, and client-use rights**. A field we may not lawfully store cannot back a screen that must render without calling out.                    |
| Review evidence    | Show photo, full role timeline, per-role descriptions, and standout signals before any spend, and keep Tier-1-only profile enrichment from silently becoming a full-batch cost (V1-REV-11/12/13).            | Search must be proven to return per-role `description` for **past** roles, not only the current one, and an image field confirmed present or absent. Profile Enrich cost measured at real Tier-1 volume. |
| Sequence approval  | Record that a named CPL marked a specific sequence version client-reviewed, clear it on any edit, and block launch until set (V1-OUT-28).                                                                    | No provider involved — a local gate, named here so nobody implements it as an Instantly campaign flag and puts the gate outside our own database.                                                        |
| Triage close-out   | Decline and Not Interested each capture a reason with a distinct source, and only Not Interested suppresses company-wide (V1-TRI-22/23).                                                                     | Provider-independent. Instantly and HeyReach see only the resulting stop; the reason and its source stay in PostgreSQL and never reach a provider.                                                       |
| Submission context | Post the full email and LinkedIn chain into the client's Slack thread, withholding contact details until approval (V1-CLI-13).                                                                               | Slack block/message-size and thread limits measured against a realistic multi-message chain; a chain that exceeds them needs a defined truncation contract, not a runtime surprise.                      |

### Product-contract questions to resolve before mutation slices

The repository's target documents expose several choices that an adapter cannot
decide. Record one answer in product/domain tests before implementing the
associated mutation:

- **Do-not-contact import — resolved.** The two PRD references describe different
  moments rather than a contradiction: V1-INT-15 accepts a client's CSV at role
  creation, and V1-OUT-25 is the single-person manual add for a later ad-hoc
  request. Build both; both write to the same company suppression list and are
  enforced by the same two checks (V1-SRC-19, V1-SRC-20).
- **Crunchbase storage and client-use rights — blocking.** V1-INT-27 persists
  company facts locally with a monthly refresh, and V1-REV-11 renders logos into
  client-visible surfaces. The public Data Access Terms grant a right to _use_
  under an Order Form, say nothing about caching or storage, prohibit use on
  behalf of a third party without authorisation, and require destruction of all
  copies within ten days of termination. Get both rights in writing before any
  slice depends on them, and design the company schema so every Crunchbase-derived
  value is identifiable and purgeable as a set.
- **Campaign launch:** define whether “launch” means a local approved intent,
  provider draft creation, lead publication, or provider activation. These must
  be distinct durable states even if the UI presents one action.
- **LinkedIn in-sequence state:** decide which observed provider membership and
  activity are required before Provena marks a candidate active. Never infer it
  merely from a successful bulk-count response.
- **HeyReach reply versus stop:** sending a reply and stopping future campaign
  steps have different ambiguity and safety properties. A send go cannot imply a
  stop go, or vice versa.
- **Bounce pause semantics:** define whether a threshold pauses one mailbox, one
  provider campaign, one Provena campaign, or every company campaign, and which
  observed event window drives it.
- **Daily limit and slow ramp:** PRD V1-OUT-5 says 30/day and roughly +10/day.
  Current Instantly guidance differs by product and describes a standard slow
  ramp beginning around 2/day and adding 2/day, AirMail capped at 20/day, and
  pre-warmed accounts beginning around 5 with 20–25 caps. Mark the hard-coded PRD
  numbers superseded or define the intended account-specific policy before
  implementation. This is now tied to the warm-up decision: the cap and the
  readiness threshold both derive from the ordered account type, which is chosen
  in week one.
- **Warm-up readiness threshold:** PRD V1-OUT-27 sets 4–5 days against Instantly's
  two-to-three-week guidance. Decide the stored policy — elapsed-time floor,
  required `stat_warmup_score`, and which of the two governs — before B1, and
  keep it a configuration value rather than a literal so the PRD's own escalation
  path ("the number goes back up") is a settings change, not a deploy.
- **Emergency bypass:** if operations can override readiness or suppression-adjacent
  controls, specify who, which controls are never bypassable, expiry, audit, and
  how bypass sends affect metrics.
- **Fixture “connected” states:** the current Settings provider-connection cards
  are demonstrative even though its Member allowlist is authoritative. Do not
  allow a fixture label to authorize a provider operation; connection readiness
  must come from persisted, tested configuration.
- **Role pause:** define whether pausing a role stops local publication only or
  also pauses every active Instantly/HeyReach campaign, and how partial provider
  failure is represented on the dashboard.

## F5 spike plan: answers by Friday

The spikes are disposable probes. They should produce fixtures, measurements,
and decisions, not production features. Use synthetic or explicitly consented
test people and inboxes. Store only sanitized fixtures in Git.

### Day-by-day split

| Day   | Owner A: data and contracts                                                                                                                                                                                 | Owner B: channels and outreach                                                                                                                                                                                                        | Required artifact                                                                                         |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Day 1 | Query Crustdata account permissions and credits; run synthetic Person Search cases for title, company, location, tenure, keywords, nesting, sort, and cursor behavior.                                      | Use Instantly order simulation to validate account type, quantity, price, and constraints. Configure a development webhook with an application-generated Authorization value. Confirm Slack test workspaces and external member.      | Entitlement snapshot, redacted HTTP fixtures, and an issues log. No paid order without separate approval. |
| Day 2 | Probe cached Person Enrich and synchronous Contact Enrich, including no match, multiple match, missing timestamps, and all email statuses.                                                                  | Run Slack external-user button, immediate modal, cancel, submit, root/thread event, and message-update cases. Capture installation team, all available actor-team fields, channel, message timestamp, event ID, and token provenance. | Initial raw schemas and Slack matrix evidence.                                                            |
| Day 3 | Run the allowed representative enrichment cohort and the 300-URL Batch Contact path. Measure fill, classification, deliverability, freshness, cost, latency, pagination duplicates, and actual JSONL shape. | Verify the Instantly account appears, warmup becomes observable, health analytics are readable, and slow ramp is explicitly set. Exercise campaign draft plus bulk synthetic lead import without launching real outreach.             | Cohort report, batch fixture, warmup timestamp, and provider ID mappings.                                 |
| Day 4 | Finalize strict outbound and tolerant inbound Crustdata schemas in packages/contracts; add fixture-based contract tests and normalized mappings.                                                            | Exercise HeyReach V3 pagination, full chatroom, dedupe, polling recovery, plan access, stop-lead, and a synthetic in-OS send. Capture Instantly's real V1 webhook event payloads and exercise existing-thread reply/intro sending.    | Passing contract tests and explicit go/no-go for HeyReach send.                                           |
| Day 5 | Challenge the data adapter with drift: nullable fields, unknown enums, rate limits, 5xx, response loss, stale data, and credit exhaustion. Document commercial/privacy questions.                           | Complete Slack wrong-token, retry, duplicate, out-of-order, disconnect/reconnect, bot-visibility, and rate-limit tests. Complete Instantly response-loss, OOO/address resume, webhook duplicate/gap/disable/recovery tests.           | Signed decision record: go, conditional go, or fallback for every row.                                    |

Owner B has three independent workstreams. Slack should receive the uninterrupted
two-workspace window on Day 2; Instantly warmup continues asynchronously; HeyReach
is concentrated on Day 4.

**Crunchbase runs on commercial time, not spike time, and must start on Day 1.**
Its blocking questions — storage rights, client-use rights, attribution — are
answered by a vendor and a contract, not by a probe, so they cannot be compressed
into Friday. Owner A opens that thread on Day 1 in parallel with Crustdata and
carries it as a tracked item until answered; the technical probe (authenticate,
look up one organization, confirm whether v4 exposes a logo field) is under an
hour once an account exists. If the commercial answer has not arrived by Friday,
the correct decision is the documented fallback — web-research Company Brain and
placeholder logos — not a provisional yes. Building V1-REV-11's logo path against
an unwritten right is the one outcome this dossier exists to prevent.

Two Crustdata questions also move earlier than their natural day, because A5 and
A6 cannot be specified without them: whether Search returns per-role
`description` (and for past roles or only current), and whether any profile image
field exists. Both are answered by inspecting a single Day 1 search response —
add them to that day's field inventory rather than deferring to the Day 4 schema
work.

### Universal spike pass conditions

A provider is a go only when all relevant conditions pass:

- the selected account can call every required endpoint;
- the response validates against committed raw schemas without weakening them to
  any;
- empty, partial, unauthorized, rate-limited, timeout, duplicate, unknown-enum,
  and malformed cases have defined behavior;
- provider IDs map to one company, role, campaign, person, and installation;
- duplicate submission and response-loss outcomes reconcile without duplicate
  business effects;
- actual rate headers, credits, latency, and plan limits are recorded;
- PII and secret review finds none in logs, events, traces, or fixtures;
- suppression and authorization remain fail-closed during provider failure; and
- unresolved commercial or data-rights questions have a named owner and prevent
  activation when material.

## Crustdata

### Decision

Crustdata is the best-documented primary sourcing provider in the current plan.
Its structured Person Search covers the recruiting dimensions in the PRD, and
the current Contact Enrich contract does answer the core personal-email question:
it separates personal from business addresses and returns one of deliverable,
catch_all, invalid, or unknown.

The decision remains **conditional go**. One operator-authorized call on
2026-09-10 proved Contact Enrich entitlement and the successful single-match
contract for the selected account. A representative cohort and written vendor
terms must still establish precision, fill, verification freshness, miss
billing and permitted reuse before production activation.

Official starting points:
[API introduction](https://docs.crustdata.com/openapi-specs/2025-11-01/introduction),
[Person Search](https://docs.crustdata.com/person-docs/search/reference),
[Person Enrich](https://docs.crustdata.com/person-docs/enrichment/reference),
and [Contact Enrich](https://docs.crustdata.com/person-docs/contact/enrich).

### API baseline

- Base URL: <code>https://api.crustdata.com</code>
- Authentication: server-side Bearer token.
- Required version header: **x-api-version: 2025-11-01**.
- Search: **POST /person/search**.
- Cached profile enrich: **POST /person/enrich**, up to 25 professional-profile
  URLs.
- Synchronous contact enrich: **POST /person/contact/enrich**, up to 25 profile
  URLs or business emails, but exactly one identifier family.
- Batch contact enrich: **POST /batch/person/contact/enrich**, up to 300 profile
  URLs.
- Account discovery: **GET /account/endpoints** and **GET /account/credits**.

Call account discovery first. It is the authoritative observed evidence for
enabled routes, fields, effective requests per minute, and current credit access;
public plan pages are not.

### Person Search request

The documented request contains:

| Field           | Contract                                                                    |
| --------------- | --------------------------------------------------------------------------- |
| filters         | A condition or recursively nested and/or/all_of group.                      |
| fields          | Optional response section or dot-path projection.                           |
| sorts           | Array of field plus asc/desc. Always specify it for stable paging.          |
| limit           | 1–1000, default 20. Provena's default 300 fits one request.                 |
| count           | Alias for limit. Never send both.                                           |
| cursor          | Opaque next_cursor value. Keep filters, fields, limit, and sorts unchanged. |
| post_processing | Can exclude profile URLs or names.                                          |
| preview         | Premium capability; not required for V1.                                    |

A5 request policy version 1 narrows that provider envelope deliberately. One
Run sends exactly one indexed request with `limit` 100–500, the fixed
`crustdata_person_id` ascending sort, the checked professional projection and,
when present, only bounded `post_processing.exclude_profiles`. It never sends
`count`, `cursor`, `preview`, natural-language search, `exclude_names`, contact
fields or a second automatic page. The response cursor is retained as evidence,
not followed. The exclusion snapshot is bounded at 5,000 Provena identities and
256 KiB, and dispatch is blocked until a fresh provider exclusion-list maximum
is proven at least as large as the actual snapshot.

Representative synthetic request:

    {
      "filters": {
        "op": "and",
        "conditions": [
          {
            "field": "experience.employment_details.current.title",
            "type": "(.)",
            "value": "software engineer"
          },
          {
            "field": "basic_profile.location.country",
            "type": "in",
            "value": ["Canada"]
          },
          {
            "field": "experience.employment_details.current.start_date",
            "type": "=>",
            "value": "2023-01-01"
          }
        ]
      },
      "sorts": [
        { "field": "crustdata_person_id", "order": "asc" }
      ],
      "fields": [
        "crustdata_person_id",
        "basic_profile",
        "social_handles",
        "experience",
        "education"
      ],
      "limit": 300
    }

The response is shaped as:

    {
      "profiles": [],
      "next_cursor": null,
      "total_count": 0,
      "total_count_relation": null
    }

Only profiles is formally required. Treat pagination metadata and every nested
profile section as optional or nullable on input. Preserve the raw payload and
map it into a smaller normalized snapshot after validation.

### Search operators

The exact documented condition operators are:

    =  !=  <  =<  >  =>  in  not_in
    is_null  is_not_null  has_all
    (.)  (!)  [.]
    geo_distance  geo_exclude

Important implications:

- Crustdata uses **=>** and **=<**; the familiar >= and <= spellings are invalid.
- contains is not a Person Search operator.
- null checks require a null value.
- a normal and group over one nested array requires the same array entry to
  satisfy its children;
- all_of permits separate nested entries to satisfy separate positive
  conditions; and
- geo operators accept a named location or coordinates plus positive distance
  and a supported unit.

Avoid pipe syntax with the text operators. Current official pages contradict one
another about whether pipe means AND or OR and whether the operator is regex.
Generate explicit nested or groups and probe punctuation, accents, and casing.
See the
[operator reference](https://docs.crustdata.com/person-docs/search/reference#filter-operator-reference)
and the conflicting
[search recipes](https://docs.crustdata.com/person-docs/search/introduction#more-recipes).

### Product-relevant filters

The 2026-09-06 Strategy generation review keeps the existing Person Search
mapping. Generation prompt v5 uses explicit alternative occupational routes,
grounded conventional title equivalents, and person-location eligibility outside
those alternatives. It leaves flexible employer characteristics and preferred
skills in the ranking rubric. More filter leaves are not a quality target:
additional conjunctions can remove qualified candidates before scoring.

The synthetic cohort in
`packages/integrations/test/strategy/strategy-generation-recall.test.ts`
checks the application output contract and mapped Boolean/text/set behavior.
It exercises varied engineering titles, unconventional titles supported by role
descriptions, unrelated Staff titles, and eligibility across every alternative.
The test matcher intentionally covers only its fixture operations; it is not a
production compiler or evidence of live provider recall. A5 still needs account
entitlement, indexed-value, tokenization, count, and cohort measurements before
executing a reviewed Strategy. Historical paid Strategy canaries used earlier
prompts and do not establish v5 model quality.

The documented catalog is broad enough for V1:

| Requirement        | Representative documented fields                                                                                                                | Caveat                                                                                                                                                                             |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity/freshness | crustdata_person_id, metadata.updated_at, metadata.last_scraped_source                                                                          | Stable vendor ID is primary; retain canonical profile URL as secondary. last_scraped_source is inconsistently typed in official material; accept string or unknown until observed. |
| Title/text         | basic_profile.name, headline, summary; normalized_title.department/sub_department/matched_title; current.title, description, seniority/function | basic_profile.current_title is returned, but current-role filtering uses the experience path.                                                                                      |
| Location           | basic_profile.location city/state/country/continent; professional_network.location; employment location and HQ                                  | Person country is a full name; employer HQ country can be ISO-3. Autocomplete observed values.                                                                                     |
| Company            | current/past company_id, professional_network_id, company name/domain/profile URL, type, industry, headcount                                    | Resolve the company first and prefer an ID; names can be ambiguous.                                                                                                                |
| Tenure             | current/past start_date and years_at_company_raw; all-role experience.employment_details.end_date                                               | end_date is not documented on the current/past shorthand paths. Raw years are floored and can reset on promotion; compute whole-company tenure from history.                       |
| Skills/evidence    | skills, certifications, honors, education, years of experience, developer-platform fields                                                       | Several fields are searchable but absent from Search output; use Profile Enrich for scoring evidence.                                                                              |
| Change signals     | recently_changed_jobs                                                                                                                           | Means a past role ended within 90 days of index rebuild, not necessarily a new role began.                                                                                         |
| Network signals    | connections, followers, open_to_cards                                                                                                           | Do not treat these as verified job-search intent.                                                                                                                                  |

For an employer beginning as a name, domain, or URL, first call
**POST /company/identify**. It is documented as free, accepts up to 25 values,
and returns ranked matches with confidence and stable company IDs. A tied name
match still requires disambiguation. See
[Company Identify](https://docs.crustdata.com/company-docs/identify/introduction).

### A4 Strategy contract

The A4 contract review on September 3, 2026 pins the provider-neutral
`StrategyFiltersV1` mapping to
`crust-person-search-2025-11-01.strategy-filters-v1`. The canonical Strategy
stores Provena fields and operations, never Crustdata paths or request syntax.
The data-only mapping manifest and complete full-wire conformance vectors live
in `packages/contracts/src/strategy-crustdata.ts`; A5 owns any executable
compiler and network client.

The A5-01 response-alias manifest separately pins the asymmetric names the
future normalizer must honor: employment `company_id`/`company_name`/
`company_website_domain` filter concepts return as `crustdata_company_id`/
`name`/`company_website`, and `position_id` remains an observed provider value
rather than a Provena-generated identifier. The normalized profile schema is
strict and contact-free; the raw response envelope tolerates additive metadata
while retaining its 500-profile ceiling.

P3 review remains provider-independent. An ordinary direct edit replaces one
Filters or Criteria block, while the bounded hard-exclusion bundle is the sole
two-block shape and preserves every non-hard Criterion's relative order and
semantic fields. Each material
edit carries a normalized reason and creates one immutable version plus one
Feedback Event; exact approval and the worker readiness read make no provider
request. The protected readiness seam does not compile a query or start a
Sourcing Run.

P4's Strategy agent remains provider-neutral and confirmation-only. Its durable
conversation can persist a grounded explanation, contradiction pushback,
server-scoped refusal, or exact full-after-state proposal against a pinned
Strategy/Brain/history snapshot. It cannot execute a search, mutate a Brain, or
apply conversational text such as “yes.” Only the protected proposal-confirm
command can create a version, after current-base CAS and any required warning
acknowledgement. The checked workflows route now selects the reviewed OpenAI
agent only when `A4_STRATEGY_AGENT_AI_ENABLED=1` and the shared key are both
present; the generation port has the independent
`A4_STRATEGY_GENERATION_AI_ENABLED` gate. The reviewed prompts remain inactive,
so checked default behavior still makes no A4 provider request.

A5 scoring uses a separate, inactive capability and exact-`1` runtime gate. Its
candidate adapter pins
[`gpt-5.6-terra`](https://developers.openai.com/api/docs/models/gpt-5.6-terra),
one foreground Responses request, strict Structured Outputs, no tools,
`reasoning.effort: low`, `store: false`, zero SDK retries, a 30-second deadline,
and 4,000 maximum output tokens. The server bounds the complete prompt plus
professional-only evidence envelope to 64,000 UTF-8 bytes and reserves a
conservative 64,000 input tokens.
The immutable policy records OpenAI's
[July 30, 2026 rate change](https://openai.com/index/advancing-the-price-performance-frontier-with-gpt-5-6/):
$2 per million input tokens and $12 per million output tokens, for a maximum
176 milli-USD reservation per attempt. Names, photos, contact data and provider
instructions are excluded; missing, withheld and truncated facts retain their
availability state. Exact snapshot/rubric evidence is validated and arithmetic
is recomputed in code. `A5_CANDIDATE_SCORING_AI_ENABLED` and a key merely select
the adapter; inactive prompt admission still prevents a request. Synthetic
tests make no provider call, and live account/quality proof remains A5-15.

A5 Strategy expansion uses a distinct inactive prompt and exact-`1` runtime
gate. Its adapter pins `gpt-5-mini` from prompt version 1, one foreground
Responses request, strict Structured Outputs, no tools,
`reasoning.effort: low`, `store: false`, zero SDK retries, a 30-second deadline,
and 4,000 maximum output tokens. It receives the exact approved schema-v2
Strategy, pinned Role and Company Brain items, and immutable aggregate completion
counts; raw transcripts, Candidate rows, profile/contact data and provider
Search output are not sent. It must return a complete after-state, actual changed
Filters/Criteria, one to twenty references to supplied Strategy items, Brain
stable keys or aggregate names, and at most ten visible warnings. Application
and database validation precede settlement. A live two-minute claim prevents a
second call; an expired processing claim fails closed as
`provider_call_ambiguous`, and the exact run-fenced failure handler records
retry exhaustion. `A5_STRATEGY_EXPANSION_AI_ENABLED=1`, `OPENAI_API_KEY`, and an
active pinned prompt are all required before a request can reach the adapter.
The checked prompt and gate remain inactive, tests inject fakes, and A5-12 made
no provider request.

A5 feedback review uses a separate inactive prompt and exact-`1` runtime gate.
The protected request freezes the exact preceding Crust completion and latest
at most fifty eligible Feedback Event IDs before any worker runs; an empty set
produces a stored explicit no-change review without a model call. The adapter
receives only the exact approved compiler-ready Strategy plus the bounded
private feedback records reloaded inside its two-minute claimed step. It makes
one foreground, tool-free Responses request with `store: false`, no SDK retry,
a 30-second deadline and 4,000 maximum output tokens. Output must cite only the
persisted event IDs, carry a complete supported after-state, match its actual
changed blocks, and show an acknowledgement warning for any firm-constraint
change. `A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=1`, `OPENAI_API_KEY`, and the
active pinned prompt are all required. The checked prompt/gate remain inactive,
tests inject fakes, and A5-13 made no provider request.

The supported A4 subset is deliberately closed:

- current, past, or any title text and exact sets;
- current, past, or any company name, bare domain, and industry sets, plus
  current company type and headcount bounds;
- full-label person country, region, and city sets;
- profile headline, summary, current-role description, and skill text;
- current-role tenure bounds derived from an explicit UTC `asOfDate` with
  calendar-month clamping;
- labelled or explicit-coordinate location radii and the current-primary-role
  boolean; and
- explicit document `all`/`any` groups plus correlated, positive
  same-employment groups.

Negative text is phrase-only and every negative or outside-radius leaf is a
top-level hard constraint. A positive employment hard constraint uses one
correlated group so a title and company fact must match the same employment
record. Unsupported remote semantics, normalized-title beta fields, semantic
search, regex, pipe syntax, provider IDs, raw dates, cursors, sorts, limits, and
projections fail validation rather than disappearing or compiling loosely.

The frozen vectors cover every accepted scalar mapping, all four reversed
tenure comparisons, leap/month-end clamping, root conjunction/disjunction,
scalar and correlated hard constraints, and exact case-distinct values such as
`VP` and `vp`. A5 must reproduce the complete expected JSON, validate the same
mapping ID and API version, and prove the selected account's endpoint,
permission, rate, and indexed-value behavior before a search. Autocomplete may
validate an already approved literal only when its UTF-8 bytes are identical;
it may not silently substitute another value.

The dedicated reference currently describes `(.)` as a case-insensitive
all-words match and plain `and` over one nested employment array as a same-entry
match. The introductory recipe still calls `(.)` a regex/contains match. That
public-page conflict remains an explicit A5 activation blocker for affected
queries even though it does not prevent freezing the stricter A4 semantic
contract. Recheck the
[Person Search reference](https://docs.crustdata.com/person-docs/search/reference),
[Autocomplete contract](https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields),
and [account permissions](https://docs.crustdata.com/general/permissions) before
implementing or activating A5.

### Search output versus Profile Enrich

Search returns a lightweight identity/profile/employment/education view. Summary,
skills, certifications, honors, developer evidence and some searchable signals
are not necessarily returned. A normal A5 score uses only the returned
professional snapshot and explicit availability metadata; it does not silently
buy Profile Enrich or turn withheld evidence into a negative finding. A6 owns
bounded Tier-1 Profile Enrich for richer review evidence, while A5 import lookup
is the explicit per-person exception.

Profile Enrich:

- accepts up to 25 professional-network profile URLs;
- defaults to basic_profile and social_handles;
- can request professional_network, skills, experience, education,
  certifications, honors, dev_platform_profiles, and gated social_posts;
- can return multiple matches for one submitted identifier, so one input URL is
  not a proved total-result or cost bound;
- can return an empty matches array with HTTP 200; the formal schema also
  advertises 404; and
- includes confidence_score for entity matching, not field correctness or email
  verification.

Treat all nested fields and freshness timestamps as optional. Do not equate a
confidence score of 1 with current employment or accurate contact data.

Import by LinkedIn-style profile URL is direct. Import by name plus company must
use Search and yields no documented identity-match confidence; ambiguous results
need another disambiguating field or human review.

Profile enrichment also changes the unit economics materially. Public pricing
describes profile enrich as 1–7 credits per record while the newer profile/contact
guides split contact fields into a different endpoint. A 300-result Search is
listed at 9 credits, but enriching all 300 profiles adds at least roughly 300
base-profile credits before any gated/live add-on under the public price range.
The spike must record the exact requested field set and X-Credits-Used rather
than assume the Search cost represents the sourcing run's total cost.

Cached Search/Profile Enrich has no contractual maximum-age SLA. Crustdata's
marketing site describes a roughly 14–28-day dataset refresh, which is guidance,
not a guarantee. Plan-gated live profile enrichment is listed at 7 credits per
profile and 10 requests/minute; batch live enrichment supports up to 300 URLs and
fetches at request time. Keep cached versus live as an explicit strategy/cost
choice, and do not depend on the single-profile live schema until the selected
account exposes it. See [About](https://crustdata.com/about),
[Batch live enrichment](https://docs.crustdata.com/person-docs/enrichment/batch-enrich),
[pricing](https://docs.crustdata.com/general/pricing), and
[rate limits](https://docs.crustdata.com/general/rate-limits).

### Review-card evidence and the two enrichment moments

V1 now makes **two** paid per-person Crustdata calls at different moments, and
conflating them is the fastest way to blow the cost model. Name them apart in
code as well as prose:

- **Profile Enrich** (`POST /person/enrich`) buys _evidence about a person_ —
  summary, honors, certifications, skills. V1-REV-13 runs it on **Tier 1 only,
  after scoring**.
- **Contact Enrich** (`POST /person/contact/enrich`) buys _a way to reach them_.
  V1-OUT-17 runs it only at publish.

Neither ever runs on the whole batch. A run of 300 with ~40 published has roughly
40 contact enrichments; adding Tier-1 profile enrichment keeps the second call in
the same order of magnitude instead of multiplying it by 300.

What the review card needs, mapped to where it comes from:

| Card element (PRD)                                              | Source                    | Status                                                                                               |
| --------------------------------------------------------------- | ------------------------- | ---------------------------------------------------------------------------------------------------- |
| Name, headline, current company + tenure (V1-REV-2)             | Search                    | Documented — the lightweight identity/profile view.                                                  |
| Role timeline: company, title, dates, duration (V1-REV-12)      | Search `experience` block | Documented — the sourcing request already names `experience` in its `fields` array.                  |
| **Per-role `description`** (V1-REV-12)                          | Search `experience`       | Searchable, but withheld on the observed account; store `not_entitled` and show no invented prose.   |
| Education (V1-REV-12)                                           | Search `education`        | Documented.                                                                                          |
| Structural signals: founded, promotions, trajectory (V1-REV-13) | Derived from the above    | No provider work — computed from employment history.                                                 |
| Profile photo (V1-REV-11)                                       | Search when entitled      | Nullable on the observed account; use initials when absent and never make a fill call for the batch. |
| Company logo (V1-REV-11)                                        | Crunchbase                | Blocked on the Crunchbase contractual gate; placeholder fallback already specified.                  |
| Honors, certifications, summary (V1-REV-13)                     | Profile Enrich            | Documented as absent from Search; Tier 1 only.                                                       |

The selected MCP account's free metadata reports current and past role
descriptions disabled in Search but enabled in Profile Enrich; its photo field is
enabled but nullable. This is dated response-entitlement evidence, not proof for
the workflows-selected key and not a filter grant. A5 therefore keeps
descriptions in the searchable compatibility matrix while excluding them from
the unconditional request projection. A5-02 obtains fresh selected-key
endpoint/projection proof before a paid call, and A5-15 must calibrate actual
sparse-profile scoring quality before activation.

### Personal-email contract

The current authoritative contact API is separate from Profile Enrich:
**POST /person/contact/enrich**. It is documented as Enterprise-or-higher, and
self-serve keys receive 403.

Valid field projections are:

    contact
    contact.business_emails
    contact.personal_emails
    contact.phone_numbers
    contact.websites

Request only contact.personal_emails for Provena's primary path. Omitting fields
also requests business email and phone, spending credits and collecting data the
flow does not need.

Synthetic response shape:

    [
      {
        "matched_on": "https://www.linkedin.com/in/synthetic-candidate",
        "match_type": "professional_network_profile_url",
        "matches": [
          {
            "confidence_score": 1,
            "person_data": {
              "crustdata_person_id": 12345,
              "contact": {
                "personal_emails": [
                  {
                    "email": "personal@example.com",
                    "status": "deliverable"
                  }
                ]
              }
            }
          }
        ]
      }
    ]

This uses a reserved example address to illustrate the documented shape and is
not an observed or usable contact record.

#### Observed on 2026-09-10

One operator-authorized request against the operator's own profile returned HTTP
200 and associated the requested profile exactly. The response contained one
match with confidence `1` and one personal-email entry with status
`deliverable`; no business-email or phone arrays were returned by the requested
projection. The normalized response metadata recorded two credits used, rate
limit `15`, remaining `14`, reset `60` seconds, and presence of a request-ID
header. Its value and all raw identity, URL, address and provider identifiers
were discarded.

The credential used for this observation must be rotated before production
activation. No credential value is present in the repository evidence.

The checked
[sanitized projection](../packages/integrations/test/fixtures/crust/observed/2026-09-10-contact-enrich.json)
uses fixed synthetic replacements and is the canonical repository evidence.
It proves selected-account entitlement, one successful response shape, the
`deliverable` token and one-call billing/rate behavior only. It does not prove
the other documented status values, misses, URL variants, verifier freshness,
cohort quality, data rights or a request-side cost ceiling. The disabled
2026-09-06 observation remains recorded in the
[probe findings](plans/outreach/crust-probe-findings.md).

Required normalization:

| Provider location/status      | Provena contact type | Provena verification | Outbound eligible                                    |
| ----------------------------- | -------------------- | -------------------- | ---------------------------------------------------- |
| personal_emails + deliverable | personal             | verified             | Yes, subject to fresh suppression and policy checks. |
| personal_emails + catch_all   | personal             | risky                | No.                                                  |
| personal_emails + unknown     | personal             | unverified           | No.                                                  |
| personal_emails + invalid     | personal             | invalid              | No.                                                  |
| any business_emails status    | business             | mapped status        | No under the current PRD.                            |

Deliverable is documented as the exact mailbox being confirmed to exist and
accept mail, with the lowest stated bounce risk. It is a real verification
signal. It does **not** document verifier identity, method, validation TTL,
accuracy warranty, ownership proof, or remediation for a wrong result. The spike
must measure timestamps and obtain those answers in writing.

### Batch Contact Enrich

The 300-person cohort fits **POST /batch/person/contact/enrich** exactly:

- profile URLs only, maximum 300;
- asynchronous submit, then **GET /batch/{batch_id}** polling;
- pending, processing, completed, and failed states;
- completed data as gzipped JSONL through presigned URLs that expire after five
  days;
- up to five active jobs, although docs conflict between per-user and per-account;
- advertised typical completion of two to three minutes, not an SLA; and
- failed jobs are documented as unbilled.

Batch field names differ from synchronous Contact Enrich:

    business_email
    personal_contact_info
    personal_contact_info.personal_emails
    personal_contact_info.phone_numbers

Use fill_counts to calculate fill rate; entities_fulfilled only counts result
rows. The narrative and formal docs show different JSONL row shapes. Accept a
temporary union, capture the actual selected-account result, then narrow the
schema.

Crustdata exposes a batch webhook_url, but its public batch documentation does
not define callback body, authentication, signature, retry, duplicate, ordering,
or replay behavior. Watcher webhooks have an HMAC contract, but that contract
must not be borrowed for batch jobs. Polling is the canonical F5 and initial V1
completion path. See
[Batch Contact](https://docs.crustdata.com/person-docs/contact/batch) and
[batch status](https://docs.crustdata.com/api-reference/batch-apis/get-the-status-and-download-urls-for-a-batch-job).

### Limits, credits, and retry

Current public defaults:

| Endpoint                                | Documented requests/minute |
| --------------------------------------- | -------------------------: |
| /person/search                          |                         30 |
| /person/search/autocomplete             |                        300 |
| /person/enrich                          |                         15 |
| /person/contact/enrich                  |                         15 |
| /batch/person/contact/enrich            |                          5 |
| /company/identify                       |                         30 |
| /company/enrich                         |                         15 |
| /account/endpoints and /account/credits |                        300 |

The provider documents a sliding window and rate headers:
x-ratelimit-limit, x-ratelimit-remaining, and x-ratelimit-reset. On 429, wait
until reset, add jitter, and use a bounded retry budget.

Current list pricing states:

- Person Search: 0.03 credits per returned result; a 300-result request is 9
  credits and a zero-result request is free.
- Synchronous Contact Enrich: one credit for business email, two for personal
  email, and two for phone, described as charged per requested type per matched
  person. Whether an identity match with no returned value for the requested tier
  is billed is not explicit.
- Batch Contact Enrich: the same listed per-type amounts, described separately as
  charged per returned contact type.
- Company Identify: free.
- Company Enrich: base two credits, with gated add-ons.

Capture **X-Credits-Used** whenever present; its absence is allowed on some
pre-gateway failures, including some 429 responses. Pricing pages conflict with
the newer split contact API, and effective account pricing is the only useful
budget input. See [rate limits](https://docs.crustdata.com/general/rate-limits),
[pricing](https://docs.crustdata.com/general/pricing), and
[credits](https://docs.crustdata.com/general/credits).

Normalize errors rather than assuming one envelope:

| Status      | Policy                                                                                             |
| ----------- | -------------------------------------------------------------------------------------------------- |
| 400         | Request/schema error; terminal until input changes.                                                |
| 401         | Invalid/missing credential; terminal and alert.                                                    |
| 402         | Credits exhausted under current best-practices docs; terminal until funded.                        |
| 403         | Endpoint or field entitlement; terminal until configuration changes.                               |
| 404         | Endpoint-specific ambiguity; enrich docs conflict with empty HTTP 200. Normalize both as observed. |
| 429         | Retry after reset plus jitter, within a bounded attempt and elapsed-time budget.                   |
| 5xx/network | Bounded exponential backoff; reconcile before resubmitting a billed batch.                         |

No idempotency key is documented. Persist a batch intent and request fingerprint
before submission. If the response is lost, list/reconcile jobs before retrying;
a blind retry can create a second billed job.

### Known documentation contradictions

These are explicit reasons not to claim a pure-doc lock:

1. text-match operator semantics conflict between the reference and examples;
2. one Contact guide note suggests contact/profile fields can be combined while
   the same guide and formal schema say contact-only;
3. general pricing still describes contact add-ons on Person Enrich although the
   current reference directs callers to Contact Enrich;
4. Batch Contact narrative and formal JSONL shapes differ;
5. semantic search is in guide/changelog content but absent from the formal
   Search schema;
6. position_id is described as both string and integer;
7. credit expiry is described as both six and twelve months; and
8. rate limits are described as key-scoped in some places and team/account-shared
   in newer change notes.

Keep semantic search out of the canonical filter translator. Treat position_id as
string-or-number until observed. Operate as though rate limits are shared.

### Shared contract blueprint

Provider schemas belong in the server-safe entry point of packages/contracts and
remain separate from provider-neutral domain types. The F5 implementation should
include:

- CrustdataApiVersion and typed request/response headers;
- an exact allowlist of filter paths, sortable fields, and field projections;
- a recursive filter union with value types discriminated by operator;
- strict outbound PersonSearchRequest validation: the provider permits 1–1000,
  while A5 contract version 1 permits only 100–500, one fixed sort, no cursor or
  count, a fixed professional projection and bounded URL exclusions;
- tolerant inbound PersonSearchResponse with optional/nullable nested fields;
- PersonEnrichRequest with 1–25 URL and profile-field constraints;
- a generic match envelope and optional confidence;
- ContactEnrichRequest with exactly one identifier family, a 25-item maximum, and
  contact-only fields;
- EmailStatus as deliverable/catch_all/invalid/unknown;
- distinct personal and business email records;
- BatchContactRequest with its different field enum and 300-item maximum;
- a discriminated batch lifecycle plus expiring download results; include the
  documented contact_enrich action even though one generic status schema omits
  it, and tolerate unknown future action strings;
- a temporary union for both documented JSONL shapes;
- structured/message-only/legacy/unknown error unions; and
- account permission, credit, rate, and cost telemetry schemas.

Outbound request schemas should be strict. Inbound schemas should validate
required discriminators while tolerating unknown additive fields, so a harmless
provider addition does not stop all sourcing. Raw contact schemas must not be
exported through a browser package entry point.

### Friday Crustdata acceptance

Go only if:

- account discovery shows every required endpoint and field enabled;
- a deterministic sorted 300-result search pages without unexplained duplicates;
- Search plus Profile Enrich supplies the evidence required by the rubric;
- Contact Enrich returns personal email records with statuses on the selected
  plan;
- the allowed cohort meets an agreed personal-email precision and fill threshold;
- deliverable-age, cost, latency, and empty/multiple-match behavior are known;
- Batch Contact's real JSONL validates and polling recovers from interruption;
- per-role `description` presence is settled for both current and past roles,
  and V1-REV-12 either holds or is reworded to match what actually returns;
- a profile image field is confirmed present or absent, and V1-REV-11 reflects it;
- Profile Enrich cost and latency are measured at realistic Tier-1 volume, not on
  a single record, so the review-time spend is a number rather than a hope;
- raw schemas and normalized mappings pass fixture tests; and
- commercial terms permit storage and recruiting outreach, with DPA, deletion,
  opt-out/suppression, subprocessor, transfer, retention, and breach obligations
  understood.

If any entitlement or data-rights gate fails, it is a no-go regardless of payload
quality.

The public legal baseline does not close that gate. Crustdata's privacy policy
says verified opt-outs are removed/suppressed within 30 days and prevented from
reintroduction, permits processing in the United States, and gives nonspecific
retention/security commitments. Its public Terms are general website-use terms,
not an adequate commercial API/data license. See
[Privacy Policy](https://crustdata.com/privacy) and
[Terms](https://crustdata.com/terms).

## Crunchbase

### Decision

Crunchbase is a **no-go until contractual**, and it is the only provider in this
dossier whose blocker is commercial rather than technical. The endpoints exist and
are adequate; the question is whether our licence permits the two things V1 is
built on.

The checked A3 stack has taken the documented fallback: it performs bounded
OpenAI public-web research for the five Company Brain sections and renders
deterministic initials where a logo would otherwise appear. It contains no
Crunchbase credential, adapter, request, cache, refresh job, or provider-derived
field. Its monthly refresh is Company Brain web research, not a Crunchbase
cache refresh. Activating Crunchbase still requires a separate plan and the
written gates below.

The PRD moved Crunchbase from a trigger-gated contingency to a committed V1
integration (V1-INT-26) because two requirements now depend on it. The Company
Brain's hard firmographics — funding stage, rounds, investors, headcount,
founding date — are exactly the fields a research agent invents when the web is
vague. And company logos, which V1-REV-11 puts on every review card, have no
other documented source anywhere in this dossier: Crustdata's company fields
cover name, domain, type, industry, and headcount, not imagery.

Two rights decide whether the design survives, and the **public terms grant
neither**:

1. **Storage.** V1-INT-27 persists company facts in our own PostgreSQL and
   refreshes them monthly, so the review queue never waits on a third-party call.
   The Data Access Terms grant a limited licence to _use_ materials as set out in
   the Order Form. They do not describe a right to cache or store, and they
   require the licensee to destroy every copy across all storage media within ten
   days of termination, with officer certification and up to a year of audit
   rights.
2. **Client use.** Provena is an agency operating on behalf of client companies.
   The terms prohibit using materials "on behalf of any third party" without
   authorisation, and prohibit sublicensing or transfer without written consent.
   A submission card carrying a Crunchbase-derived logo into a client's Slack
   channel is precisely the shape of use that clause addresses.

Neither is a reason to abandon Crunchbase. Both are reasons to get them in the
Order Form **before** a slice is built on top of them, because the fallback is
cheap now and expensive after V1-REV-11 ships.

### API baseline

- Base URL: <code>https://api.crunchbase.com</code>.
- Authentication: the API key travels as a **`user_key` query parameter**, not a
  header.
- Organization Entity Lookup, Organization Search, and Autocomplete are the three
  endpoints a Basic licence exposes. Every other endpoint requires an Advanced or
  Commercial licence.
- `field_ids` selects scalar fields; `card_ids` selects relationship collections
  and is capped at 100 items per request.
- The free tier has been discontinued; Basic is a paid entry point and full
  access is an Enterprise or Applications licence.

The `user_key` query parameter deserves a specific note against this repository's
secret-handling rules. A credential in a URL leaks into access logs, proxy logs,
browser and CLI history, and error traces in a way a header does not. The adapter
must construct these URLs server-side only, and the URL itself must be redacted
before it can reach a log line, a Sentry breadcrumb, an OpenTelemetry span
attribute, or an Inngest event payload.

Official starting points:
[Basic APIs](https://data.crunchbase.com/docs/crunchbase-basic-using-api),
[Entity Lookup](https://data.crunchbase.com/docs/using-entity-lookup-apis),
and [Data Access Terms](https://data.crunchbase.com/docs/terms).

### Known documentation contradictions

Record these rather than guessing; each is one live call to settle.

- **Base path.** Crunchbase's own pages give two different shapes for the same
  resource: `https://api.crunchbase.com/api/v4/entities/organizations/{permalink}`
  and `https://api.crunchbase.com/v4/data/entities/organizations/{entity_id}`.
  Probe both and pin the one the account answers on.
- **Logo fields.** `profile_image_url` and `logo_url` are documented for
  organizations, but on the **v3.1** legacy documentation. Whether v4 exposes an
  equivalent field is unconfirmed, and V1-REV-11 depends on the answer. Resolve
  it from the v4 response schema before treating logos as available.
- **Attribution.** Crunchbase support material states that attribution — "Powered
  by Crunchbase" with a hyperlink — is required when using the dataset. The Data
  Access Terms themselves are silent on it. If attribution is contractually
  required, it is a **visible product obligation**: it must appear wherever
  Crunchbase-derived data renders, which today means the Company page and every
  review card carrying a logo. Confirm in writing and, if required, treat it as a
  UI requirement rather than a footnote.

### What the adapter must do

- Resolve a company to a stable Crunchbase identifier once, at Company create,
  and store that identifier. Name matching is ambiguous; Autocomplete exists for
  exactly this and should be used rather than fuzzy-matching search results.
- Store every Crunchbase-derived field with **explicit provenance** and a
  retrieval timestamp, distinguishable at the row level from CPL edits and from
  web-research output. Three separate obligations require this and they all point
  the same way: V1-INT-27 must refresh machine fields without clobbering human
  edits; V1-INT-24 keeps the Brain's shape fixed regardless of source; and the
  termination clause requires the ability to purge every Crunchbase-derived value
  on demand without destroying the CPL's own work. A schema that cannot answer
  "which of these values came from Crunchbase" cannot satisfy the contract.
- Treat the monthly refresh as a reconciliation, not a rewrite: compute a diff,
  apply it only to machine-sourced fields, and record what changed.
- Degrade visibly. A company with no Crunchbase match keeps its Brain and renders
  placeholder logos; it must never block Company create, sourcing, or review.

### Friday Crunchbase acceptance

Unlike the other providers, the first three conditions are commercial and cannot
be closed by a spike. Start them in week one anyway, because their lead time is
the risk.

Go only if:

- the Order Form or written vendor confirmation permits **storing** Crunchbase
  fields in our database for at least the intended refresh cycle;
- it permits use **on behalf of client companies**, including rendering a logo in
  a client-visible Slack submission;
- the attribution obligation is confirmed or waived in writing, and if required
  is reflected in the UI;
- an authenticated call to the account returns an organization entity with the
  firmographic fields the Company Brain needs;
- the v4 logo/image field is confirmed present, or logos are formally descoped to
  placeholders and V1-REV-11 updated to say so;
- rate limits, credit accounting, and refresh cost at our company volume are
  observed rather than assumed; and
- termination-purge is implementable against the actual schema — that is, a
  single query can identify and clear every Crunchbase-derived value.

If the storage or client-use rights fail, the binding fallback is immediate and
already specified: Company Brain from web research alone (V1-INT-23) and
initial-based placeholders instead of logos (V1-REV-11). Take that fallback
explicitly rather than proceeding on an unwritten assumption.

## Slack Connect

### Decision

ADR-0004's one-sided topology is supported in principle by Slack's current model,
but the decisive cross-workspace modal exchange remains an observed-behavior
gate. The live two-workspace test must happen before B5 is designed around the
topology.

Official sources:
[Slack Connect API guide](https://docs.slack.dev/apis/slack-connect/),
[interaction handling](https://docs.slack.dev/interactivity/handling-user-interaction/),
[block_actions payload](https://docs.slack.dev/reference/interaction-payloads/block_actions-payload/),
[view interaction payloads](https://docs.slack.dev/reference/interaction-payloads/view-interactions-payload/),
[views.open](https://docs.slack.dev/reference/methods/views.open/), and
[Events API](https://docs.slack.dev/apis/events-api/).

### What is documented

- Members of every organization in a shared channel can see messages published
  into that channel.
- An external member can interact with message components. A block_actions
  payload identifies the actor and the installation workspace; the shape is not
  identical across later view interactions.
- Events for external members can reach the app.
- A bot can message an external user who shares a channel with it, subject to
  scopes and Slack behavior.
- Shared conversations expose context_team_id, conversation_host_id,
  connected_team_ids/shared_team_ids, and shared-channel flags.
- An app receives one event, not one copy per connected organization merely
  because a channel is shared.

What is not explicitly promised is the exact critical path:

    external user clicks a Provena-authored button
      -> installing-side endpoint receives trigger_id
      -> installing-side bot token calls views.open
      -> external user sees and submits the modal

The trigger_id is single-use and expires after roughly three seconds. Open the
modal immediately, acknowledge Slack within three seconds, and move all durable
work behind the acknowledgement.

### Identity and installation provenance

Do not identify a Slack actor by email, display name, or user ID alone. In
block_actions, top-level team identifies the workspace where the app is
installed. user.team_id can identify the actor's home team in an observed
payload, but Slack's current interaction schemas do not guarantee that field
across interaction types; the view_submission example omits it.

Capture the exact external fixtures before freezing a schema. When an actor-home
team is present, retain it with user.id, but do not make it a universal required
field. Carry a signed opaque action reference from the original action into the
modal's private_metadata so a later submission can resolve the original
installation, card, actor, and authorization without trusting client-supplied
state.

Store, at publication time:

- publishing installation/team ID;
- bot/application ID;
- conversation/channel ID;
- message timestamp;
- thread root timestamp when relevant;
- company and role IDs; and
- the candidate-card/action version.

Resolve the token from the stored publishing installation, not the actor's team.
A wrong-token test is mandatory because **chat.update** only permits the same
authenticated bot/user that authored the message.

Channel IDs can remap and channels can freeze or change behavior on disconnect.
Handle channel_id_changed and reconcile using the stored topology metadata.

### Interaction and event ingress

Slack sends interactive HTTP bodies as form-encoded payloads. Verify the raw body
before parsing:

1. reject timestamps more than five minutes from server time;
2. compute Slack's v0 HMAC using the signing secret;
3. compare signatures in constant time;
4. acknowledge within three seconds; and
5. enqueue only validated, non-sensitive IDs through the durable inbox/outbox.

Treat response_url values as secrets. Slack documents up to five responses
within 30 minutes; do not log or persist them unless the explicit workflow
requires it.

For Events API deliveries:

- **event_id** is globally unique and is the primary delivery dedupe key together
  with api_app_id;
- retries can occur immediately, around one minute, and around five minutes;
- delivery is best effort and can be delayed; because Slack does not publish a
  strict ordering guarantee, tolerate reordering defensively; and
- retry headers describe the attempt/reason.

Slack can optionally retry delayed events hourly for up to 24 hours after the
normal attempts. Enable and test that option if available, while retaining
history reconciliation.

Message events include root messages, replies, thread broadcasts, edits
(message_changed), and deletes (message_deleted). Store the root/thread identity
and interpret subtypes; do not treat every event as a new candidate reply.

Slack Connect file events can initially expose only
file_access: check_file_info. Fetching requires files.info/files:read and can
still fail visibility checks. Before claiming every thread reply is represented,
decide whether attachments are unsupported, shown as inaccessible placeholders,
or fetched under an explicit privacy/retention policy. See the
[file object contract](https://docs.slack.dev/reference/objects/file-object/).

Slack is transport, not canonical approval state. Repeated, stale, or reordered
actions must hit a database transition guard and render the already-decided
result.

### Rate and history implications

Current Slack limits are method/workspace/app scoped. General tiers are published
as at least 1, 20, 50, or 100 requests per minute; chat posting is additionally
limited around one message per second per channel. Respect HTTP 429 Retry-After.
See [Web API rate limits](https://docs.slack.dev/apis/web-api/rate-limits/).

For new commercially distributed apps outside the Marketplace,
conversations.history and conversations.replies can be restricted to one request
per minute and 15 objects. Marketplace and internal apps retain higher Tier 3
limits. Design Events API as the primary ingress and history as bounded
reconciliation; do not build correctness on aggressive polling. See
[history](https://docs.slack.dev/reference/methods/conversations.history/) and
[replies](https://docs.slack.dev/reference/methods/conversations.replies/).

HTTP event delivery is preferred. Socket Mode avoids a public endpoint but does
not solve the Slack Connect topology question, cannot be used for a
Marketplace-listed app, and is not the fallback. See
[HTTP versus Socket Mode](https://docs.slack.dev/apis/events-api/comparing-http-socket-mode/).

### Minimal permissions

Start from the smallest observed set:

- chat:write for candidate cards and updates;
- the history/read scopes matching the chosen public/private shared-channel
  topology; and
- users:read only if the UI requires profile metadata.

Avoid users:read.email, user tokens, workspace-wide scopes, and broad channel
access unless a tested requirement proves them necessary. Re-run installation
when scopes change and record the actual grant.

### Two-workspace gate matrix

The gate passes only when a real external user proves every applicable row:

| Case                 | Required evidence                                                                                                                 |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Card visibility      | External member sees the same candidate card and accessibility text.                                                              |
| Button delivery      | One click yields one verified block_actions ingress with install provenance and all available actor/team fields captured.         |
| Modal open           | Installing-side token successfully opens a modal for the external actor within the trigger window.                                |
| Modal submit/cancel  | Submit mutates once. Open with notify_on_close: true to receive view_closed; cancel has no input-block state and mutates nothing. |
| Root/thread events   | External root messages, replies, and thread broadcasts are distinguished correctly.                                               |
| Edit/delete          | message_changed and message_deleted reconcile without creating replies.                                                           |
| Card update          | The publishing bot token updates its message; wrong/external token fails without corrupting state.                                |
| Dedupe/order         | Replayed event IDs, repeated action payloads, and reordered decisions produce one legal transition.                               |
| Bot visibility/DM    | The exact product-required channel/DM visibility works for the external user.                                                     |
| Disconnect/reconnect | Lost/remapped channel state becomes explicit and recoverable.                                                                     |
| Rate limiting        | 429 Retry-After is honored and queued work is not lost.                                                                           |
| Security             | Invalid signature, stale timestamp, malformed body, and unauthorized user all fail closed.                                        |

### Fallback impact

If any external-user interaction or modal row fails, invoke the client-workspace
installation fallback immediately. This is not a small configuration change. It
changes:

- onboarding and per-client installation lifecycle;
- token/secret ownership and rotation;
- authorization and company-to-installation mapping;
- app/message authorship and chat.update token selection;
- event dedupe across multiple installations;
- channel discovery and client admin support;
- uninstall/reinstall and reconciliation behavior; and
- possible Slack Marketplace/distribution requirements.

Record the result in ADR-0004 before implementing B5.

## Instantly

### Decision

Instantly V2 exposes the primitives Provena needs for email infrastructure. The
spike must start the warmup clock, but a paid DFY order is an external financial
side effect and should follow a successful simulation plus explicit account-owner
approval.

Official machine-readable sources are the
[documentation index](https://developer.instantly.ai/llms.txt) and
[V2 OpenAPI document](https://api.instantly.ai/openapi/api_v2.json).
V1 was deprecated on 2026-01-19 and V2 uses new keys and no compatibility layer;
new code must be V2-only. See the
[migration guide](https://developer.instantly.ai/guides/api-v1-migration).

### Observed on 2026-09-02

A read-only probe against the selected workspace, plus one simulated order, ran
on 2026-09-02. Sanitized response bodies are committed under
`packages/integrations/test/fixtures/instantly/`, and
`packages/integrations/test/instantly-fixtures.test.ts` proves every fixture
parses and carries no redaction marker, no name outside the synthetic set, no
address outside `example.invalid`, and no card digits. Fixtures named
`*-documented.json` are hand-written from the OpenAPI schemas for shapes the
probe could not reach; they stay **Documented** and must not be cited as
account behavior. Every enum, number, and key in an observed fixture is as the
account returned it; only redacted strings were replaced.

| Fact                                                                                                                                                                                                                                                                                                | Level                                                             | Evidence (`x-request-id`)                                                        | Fixture                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Plan: `subscriptions.outreach.plan_name "Hyper Growth"`, `product_id "pid_hg_v1"`, `interval "month"`, `total_lead_limit 25000`, `price_in_dollars 97`; `addons.outreach.can_purchase true`                                                                                                         | **Observed** 2026-09-02                                           | `GET /api/v2/workspace-billing/plan-details` 200, `7219584854491977185`          | `plan-details.json`                                                                |
| DFY ordering is entitled and a default payment method exists: the simulation answers 200 (not 402) with the `payment_method_*` fields populated and no `checkout_required` or `checkout_url` key in the body                                                                                        | **Observed** 2026-09-02                                           | `POST /api/v2/dfy-email-account-orders` 200, `604235669337707447`                | `dfy-order-simulation-valid.json`                                                  |
| Simulated `dfy` order, one `.com`, three Google (`email_provider 1`) mailboxes: `order_placed false`, `order_is_valid true`, `price_per_domain_per_year 15`, `price_per_account_per_month 5`, `total_price 30`, `price_per_account_per_month_by_account_type {"1": 5}`, and no order id in the body | **Observed** 2026-09-02                                           | same call                                                                        | `dfy-order-simulation-valid.json`                                                  |
| `last_name` rule: a blank `last_name` on one of three accounts makes the whole order `order_is_valid false`, `order_error "invalid_accounts"`, `invalid_accounts[].reason "Last name is required"`, and quotes zero domains and accounts                                                            | **Observed** 2026-09-02                                           | `POST /api/v2/dfy-email-account-orders` 200, `3516885350311626997`               | `dfy-order-simulation-invalid-accounts.json`                                       |
| Domain check answers `results[].{domain, available}` with no `unavailable_reason` key when the domain is available                                                                                                                                                                                  | **Observed** 2026-09-02                                           | `POST /api/v2/dfy-email-account-orders/domains/check` 200, `7542947832385951297` | `domain-check-available.json`                                                      |
| Account list on an empty workspace is `{"items": []}` with no `next_starting_after` key                                                                                                                                                                                                             | **Observed** 2026-09-02                                           | `GET /api/v2/accounts?limit=5` 200, `2224328092621134736`                        | `accounts-empty.json`                                                              |
| DFY order list on an empty workspace is `{"items": [], "next_starting_after": ""}`                                                                                                                                                                                                                  | **Observed** 2026-09-02                                           | `GET /api/v2/dfy-email-account-orders?limit=5` 200, `7581370926780015580`        | `dfy-orders-empty.json`                                                            |
| Warm-up analytics for an unknown address answers 200 with `email_date_data {}` and `aggregate_data {}` rather than an error                                                                                                                                                                         | **Observed** 2026-09-02                                           | `POST /api/v2/accounts/warmup-analytics` 200, `277968347506720800`               | `warmup-analytics-empty.json`                                                      |
| Webhook event-type discovery answers 200 on this plan with 18 entries shaped `{id, label, type}`; the redacted report kept only the first (`email_sent`, `standard`)                                                                                                                                | **Observed** 2026-09-02                                           | `GET /api/v2/webhooks/event-types` 200, `3873858974605980205`                    | `webhook-event-types.json`                                                         |
| Response headers carry only `x-request-id` and `x-render-origin-server`; no rate-limit or `Retry-After` header appeared on any 200                                                                                                                                                                  | **Observed** 2026-09-02                                           | every call above                                                                 | —                                                                                  |
| Account fields (`warmup_status`, `timestamp_warmup_start`, `stat_warmup_score`, `setup_pending`, `status`, `status_message`, `provider_code`, `enable_slow_ramp`, `daily_limit`). Note that the order request's `email_provider 1` is Google while the account's `provider_code 2` is Google        | **Documented** — no account existed to read                       | OpenAPI `Account` schema                                                         | `account-warming-documented.json`, `account-connection-error-documented.json`      |
| Per-email warm-up analytics: `aggregate_data[email].{sent, received, landed_inbox, landed_spam, health_score, health_score_label}` and daily `email_date_data`                                                                                                                                      | **Documented**                                                    | OpenAPI response example                                                         | `warmup-analytics-one-email-documented.json`                                       |
| Background job from `POST /api/v2/accounts/warmup/enable`: `type "update-warmup-accounts"`, `entity_type "workspace"`, `status` moving `pending` → `success`, polled at `GET /api/v2/background-jobs/{id}`                                                                                          | **Documented** — no warm-up was enabled                           | OpenAPI `BackgroundJob` schema                                                   | `background-job-pending-documented.json`, `background-job-success-documented.json` |
| `extra_accounts` order simulation for an already-ordered domain                                                                                                                                                                                                                                     | **Documented**                                                    | OpenAPI order schema                                                             | `dfy-order-simulation-extra-accounts-documented.json`                              |
| Google $15/domain/yr + $5/mailbox/mo and five mailboxes per domain, "Setup Pending" during configuration, warm-up enabled automatically after setup, AirMail's hard 20/day, readiness guidance, and webhooks on Hyper Growth and above                                                              | **Documented** — help center; the prices match the observed quote | help-center links in the sections below                                          | —                                                                                  |

#### How to re-observe

`scripts/providers/instantly-observe.ts` is the probe. It reads
`INSTANTLY_API_KEY` from the shell once and never echoes it; calls, in order,
plan details, API keys, accounts, DFY orders, DFY order accounts, one domain
check, one `simulation: true` `dfy` order for three Google mailboxes, warm-up
analytics for a non-existent address, and webhook event types; and prints a
redacted JSON report in which payment, key, name, and address fields are
replaced by a `<redacted …>` marker and every array is reduced to its first
element plus a count.

    INSTANTLY_API_KEY=… pnpm exec tsx scripts/providers/instantly-observe.ts [domain] [--blank-last-name]

The domain defaults to `provenacareers-probe.com`; `--blank-last-name`
reproduces the rejection above. The script and the config allowance for its
`INSTANTLY_API_KEY` read are on branch `docs/sending-infrastructure-plan-instantly`
(commit `0e64231`) and are not on `main` yet, so run it from that branch or
after it merges. Create a scoped key for the run and delete it afterwards; the
key never enters a file, argument, log, or fixture. The simulated order is the
only `POST` to the order endpoint. Copy shapes into the fixtures by hand,
replacing every redacted value with the synthetic values the fixture test
enforces, and keep every enum, number, and key exactly as returned.

### Authentication and limits

- V2 uses a Bearer API key with granular scopes.
- Published global limits are 100 requests/second and 6,000/minute, shared across
  V1/V2, a workspace, and multiple keys.
- Email listing has a specific 20/minute limit.
- HTTP 429 is the quota signal.
- No idempotency-key request header is documented for the relevant order,
  campaign, lead, warmup, or reply operations.

See [authorization](https://developer.instantly.ai/getting-started/authorization)
and [rate limits](https://developer.instantly.ai/getting-started/rate-limit).
Capture observed headers because endpoint-specific limits can be lower.

### Done-for-you order

**POST /api/v2/dfy-email-account-orders** supports documented order types
including done-for-you, pre-warmed-up, and extra accounts.

Use simulation first:

    {
      "...": "the selected account type and documented fields",
      "simulation": true
    }

Simulation validates and quotes without charging. The current V2 contract says a
real order requires an active free trial, a paid CRM plan, or Outreach
entitlement, plus a default payment method. It is a chargeable side effect.
Current constraints include:

- regular TLD rules such as .com/.org;
- Google/AirMail ordering up to five accounts per domain; and
- Microsoft/Outlook ordering of 50–100 mailboxes for each new DFY domain.

Do not encode those marketing/plan constraints as permanent domain rules. Query
or validate them at order time and keep the raw provider error.
See [DFY order](https://developer.instantly.ai/api-reference/dfyemailaccountorder/place-a-dfy-email-account-order).

Persist the intended order and a deterministic fingerprint before a real call.
Because no idempotency key is documented, an ambiguous timeout must be reconciled
through the order/account listing APIs before retry.

### Warmup

Warmup enable/disable operations run as background jobs and support batches up to 100. Poll the job to completion and then read the account; an HTTP acceptance is
not proof that warmup started.

Relevant account fields include:

- warmup_status;
- timestamp_warmup_start;
- stat_warmup_score;
- setup_pending;
- provider and status;
- daily_limit; and
- enable_slow_ramp.

The warmup increment is documented as disabled or 0–4. Warmup analytics exposes
sent/inbox/spam/received and health signals.

Readiness is policy, not a single provider boolean. Current official guidance
varies:

- at least two weeks for a general account;
- about three weeks for DFY AirMail;
- health above 90; and
- pre-warmed products may be marketed as immediately usable.

Daily caps also vary by account product: general guidance around 30/day, DFY
AirMail up to 20, and pre-warmed starting near 5 with a 20–25 cap. Provena must
store account type, observed start, health, configured ramp, and an internal
earliest-safe-send decision; it must not hard-code one universal 30/day rule.

#### The 4–5 day policy, and how to make it a gate rather than a bet

PRD V1-OUT-27 sets warm-up at 4–5 days against Instantly's two-to-three-week
guidance, reasoning that their number targets cold _sales_ mail — where the
failure mode is recipients marking it as spam — while recruiting mail sent
one-to-one in a hiring manager's name draws a materially lower complaint rate.
That reasoning is sound, and it is still a judgement about deliverability that no
public document confirms. Two facts from the account API turn it into something
testable rather than something believed:

- **`stat_warmup_score` is an objective, provider-supplied readiness signal**, and
  official guidance names health above 90 as a criterion in its own right. The
  safe-send decision should therefore be **health-gated with a time floor** — at
  least 4–5 days elapsed **and** health above the agreed threshold — never a
  calendar countdown alone. That inverts the risk: a domain that warms slowly
  holds the gate closed instead of launching on day five because a constant said
  so. Store the elapsed clock and the observed score as separate columns; the
  gate is a function of both, and V1-OUT-26's "safe to send from" date is its
  output, not its input.
- **Account type changes the answer entirely.** Pre-warmed products are marketed
  as immediately usable, ordinary DFY AirMail is guided at about three weeks, and
  their caps differ too (20/day for AirMail against the 30/day PRD V1-OUT-5
  hard-codes). Which product the pilot domain is ordered as therefore decides
  whether 4–5 days is aggressive, exactly right, or already conservative — and it
  is ordered in week one, before anyone has measured anything. Order deliberately,
  record the product type on the inbox row, and derive the cap from it.

Two consequences follow, both of which need settling before B1 ships rather than
after:

1. **Reconcile the 30/day cap with the ordered product.** V1-OUT-5 states 30/day
   as an absolute. If the pilot domain is AirMail, the real ceiling is 20 and the
   PRD number is wrong for our account. The cap must come from account type, with
   V1-OUT-5's "configurable downward only" rule applied to whatever that yields.
2. **Define what happens when the clock passes but health does not.** The honest
   behaviour is that the gate stays shut and the OS says so — V1-SCR-10 already
   requires the disabled Launch button to name the unmet gate, so "warming: health
   72, needs 90" is a display concern, not a new mechanism. Do not add an
   operator override here; V1-OUT-4 is a hard block, and the PRD's own instruction
   is that if bounce or complaint rates climb on the pilot, the number goes back
   up before a second client is onboarded.

The spike's job is not to prove 4–5 days is safe — one pilot domain cannot prove
that. It is to make the number **observable and reversible**: health and elapsed
time recorded per inbox from the first send, bounce and complaint rates queryable
from day one, and the threshold a stored policy value rather than a literal in
code.

Sources:
[enable warmup](https://developer.instantly.ai/api-reference/account/enable-warmup-for-accounts),
[warmup analytics](https://developer.instantly.ai/api-reference/account/get-warmup-analytics),
[account schema](https://developer.instantly.ai/api-reference/schemas/account),
[readiness guidance](https://help.instantly.ai/en/articles/13938078-when-your-email-account-is-ready-for-campaigns),
and [account limits](https://help.instantly.ai/en/articles/6248612-account-and-campaign-limits).

### Campaign and lead push

V2 documents campaign create/list/get/update/activate/pause. The campaign schema
contains sequences, steps, variants, stop rules, schedule, daily limits, and
risk/bounce controls. Only the first sequences array is currently used according
to the docs. Set critical controls explicitly; never depend on provider defaults:

- stop_on_reply;
- the approved auto-reply policy;
- daily_limit and daily_max_leads;
- risk and bounce protection;
- sender-account membership;
- schedule and timezone; and
- slow-ramp/readiness gate.

Bulk lead add accepts up to 1,000 inputs and requires exactly one campaign or
list target. It returns aggregate counts plus created lead IDs and input indexes.
Email is required when adding to a campaign. Personalized copy should use
provider custom variables in an approved template; do not attempt undocumented
per-lead sequence definitions.

The asynchronous interest-status update returns 202. Official guidance states
that moving away from Lead stops a sequence, but Provena must reconcile the
provider member before declaring a durable stop. Blocklists are evaluated while
campaigns run but do not replace Provena's own suppression ledger.

Sources:
[campaign schema](https://developer.instantly.ai/api-reference/schemas/campaign),
[bulk lead add](https://developer.instantly.ai/api-reference/lead/add-leads-in-bulk-to-a-campaign-or-list),
[variables](https://help.instantly.ai/en/articles/6135930-how-to-add-and-use-variables-in-campaigns),
and [stop guidance](https://help.instantly.ai/en/articles/7913412-how-to-stop-sending-to-specific-leads).

### Address replacement

**Scope reduced.** This gate previously covered two transitions; V1-TRI-12, the
out-of-office re-queue, has been **cut from the PRD** along with the Auto-reply
category, on the grounds that V1 sends to personal addresses and personal inboxes
do not run out-of-office autoresponders — the category was empty by construction.
Instantly's native Smart Pause/Resume behaviour is consequently no longer a V1
dependency, and the previously unresolved question of the exact next step and
schedule after an interest-status reset no longer blocks anything. That is one
fewer undocumented provider behaviour on the critical path.

One transition remains, and it is unchanged:

- V1-TRI-13 needs the operator to change to an alternate email and resume. The
  current **PATCH /leads/{id}** schema does not permit changing the email field.
  Replacing the lead could lose sequence position or duplicate prior steps.

Test it with a synthetic multi-step campaign. Required evidence is old/new lead
identity, exact next provider step, next scheduled time, no duplicate prior
message, suppression of the old address, and behavior after an ambiguous update.
If it cannot be represented safely, use a manual provider workflow and keep the
Provena campaign paused rather than invent a local “resumed” state.

Sources:
[interest status API](https://developer.instantly.ai/api-reference/lead/update-the-interest-status-of-a-lead)
and
[out-of-office behavior](https://help.instantly.ai/en/articles/9713093-ai-smart-pause-resume-for-out-of-office-replies).

### Webhooks

Instantly's help material currently places webhooks on Hyper Growth and above.
The API documents create/list/get/update/delete, event-type discovery, test, and
resume operations.

Webhook subscriptions can carry caller-selected headers. Generate a high-entropy
Authorization value and verify it in constant time. Public docs do not define an
Instantly HMAC signature, timestamp/replay window, or signed delivery ID; do not
claim those controls.

The pushed body includes timestamp, event_type, workspace, and campaign, with
optional lead, email, Unibox, step, variant, first-event, and body fields. It
does not publish a universal delivery ID. Build a deterministic delivery
fingerprint from stable event content, while keeping the provider resource ID as
the stronger effect key where present.

There is contract drift:

- the guide and OpenAPI use different names for at least link-click and
  auto-reply-style events;
- delivery retry timing is undocumented; and
- a webhook can become disabled after repeated failures.

Call the event-types endpoint during setup, accept unknown event names into the
inbox without mutating state, and alert. The webhook-event listing resource
contains event UUID, payload, success, retry count/group, next retry, response
status, and error; use it for reconciliation. Test the subscription and resume
path, and poll canonical provider resources after any gap. Official activity
monitoring retains webhook activity for only the last three days, so it is not a
long-term replay ledger; the provider-resource polling cursor and Provena inbox
must recover independently of that window.

Sources:
[webhook guide](https://developer.instantly.ai/guides/webhook-events),
[webhook API group](https://developer.instantly.ai/api-reference/groups/webhook),
[webhook-event group](https://developer.instantly.ai/api-reference/groups/webhook-event),
[test](https://developer.instantly.ai/api-reference/webhook/test-a-webhook),
[resume](https://developer.instantly.ai/api-reference/webhook/resume-a-webhook),
[plan help](https://help.instantly.ai/en/articles/6261906-webhooks), and
[three-day activity retention](https://help.instantly.ai/en/articles/12299464-webhook-activity-monitoring).

### Email replies

V2 includes **POST /api/v2/emails/reply** against an existing reply_to_uuid and
returns an Email-shaped record with UUID/thread/message fields. One narrative
spelling in the docs says reyply_to_uuid; use the formal schema field and verify
the real account.

This is required V1 scope, not an optional expansion: V1-TRI-7 sends an approved
reply in the existing thread, and V1-SCH-2/3 reviews and sends the human
introduction on that thread. Persist a reply intent before calling. Test a
synthetic normal reply and intro, threading, authorization, repeated clicks, and
the response-lost-after-provider-success case. If list/thread reconciliation
cannot distinguish the accepted message without resending it, retain a manual
provider-send fallback for the affected transition. See
[reply endpoint](https://developer.instantly.ai/api-reference/email/reply-to-an-email).

### Friday Instantly acceptance

Go only if:

- simulation returns the intended type, quantity, constraints, and price;
- an explicitly authorized order yields expected domain/accounts and is
  reconcilable after response loss;
- the account exposes a warmup start time, health, slow-ramp state, type-specific
  limits, and background-job completion;
- a draft campaign encodes all critical controls explicitly;
- a synthetic bulk import maps every input to a provider outcome;
- out-of-office pause/resume and alternate-address replacement resume at an
  observed safe step without duplicating prior sends, or have a binding manual
  fallback;
- no campaign can activate before approval, suppression, contact verification,
  and internal safe-date checks;
- the development webhook authenticates and captures real synthetic payloads for
  sent, reply, bounce, unsubscribe, sequence-completed/no-response, and
  account-error transitions, plus full-thread recovery;
- each required event's IDs, ordering behavior, duplicate handling, and mapping
  are known; a generic provider test event is not sufficient;
- an existing-thread reply and introduction send exactly once and reconcile an
  ambiguous response;
- duplicate/unknown webhook events and disablement are handled;
- webhook gaps reconcile through provider APIs; and
- actual plan, costs, quotas, retention, and data terms are recorded.

## HeyReach

### Decision

Use HeyReach as a read-sync integration first. The current API documents sending,
but the endpoint returns no receipt body and therefore has an important ambiguous
outcome. Unless the selected plan and live synthetic send prove a safe
reconciliation key, the final V1 behavior is **Copy reply**, not an in-OS send.

The official API reference is the
[HeyReach Postman documentation](https://documenter.getpostman.com/view/23808049/2sA2xb5F75).
Current plan material says Growth includes API and webhooks, but the selected
account must prove it:
[plans](https://help.heyreach.io/en/articles/14741630-heyreach-plans-and-pricing-what-s-included-and-how-to-choose).

### Authentication and rate

- Authentication uses **X-API-KEY**.
- Keys do not expire until deleted/deactivated.
- Current collection documentation states a maximum 300 requests/minute and says
  all requests share that limit; it does not define whether the shared bucket is
  per key, workspace, or organization.
- Older indexed pages mention 60/minute; use the current collection and observed
  429/headers, not the stale number.

Keep the key server-side, rotate on personnel/environment changes, and never put
it in Inngest event data.

### Conversation read contract

Use **POST /api/public/inbox/GetConversationsV3**, the documented successor to
V2. Request fields include:

- opaque cursor;
- limit 1–100;
- from/to UTC filters on lastMessageAt;
- LinkedIn sender-account IDs;
- campaign IDs;
- free-text search;
- leadLinkedInId (the LinkedIn/member ID) or leadProfileUrl, which are mutually
  exclusive;
- tags/latest auto tags; and
- seen state.

The response includes conversation ID, read/block/group state, last message,
message count, optional campaign ID, account/profile data, messages,
nextCursor/hasNextPage, and totalCount. Results are documented as ordered by
lastMessageAt descending and account ID ascending.

The embedded profile intentionally omits contact/custom fields. Use the separate
lead lookup only when the product needs those fields.

Embedded messages document createdAt, body, optional subject/post link,
isInMail, and sender, but no stable message ID. Until a live fixture proves more,
dedupe using a scoped composite hash such as:

    hash(
      provider conversation id,
      LinkedIn account id,
      sender identity,
      normalized timestamp,
      direction/message type,
      exact body hash
    )

Never use the body as the database identity by itself. The live test must probe
timestamp precision, two identical messages, edits, ordering, and whether
GetChatroom exposes an undocumented stable ID. Body content remains encrypted or
access-controlled PII and must not enter events/logs.

Freeze an explicit to timestamp and identical filters for an entire cursor sweep;
otherwise each page can operate on a moving “current UTC” result set. Treat
nextCursor as resumable state for that fixed query and keep the timestamp
watermark as separate cross-sweep state. Use an overlap window, dedupe into the
durable inbox, and advance the watermark only after the complete sweep commits.
A descending feed plus ties makes a bare timestamp checkpoint unsafe.

### Full chatroom

GetChatroom supplies the full conversation/message view. The V3 contract exposes
an items[].messages array but does not promise that the embedded array is
complete. Hydrate every changed conversation with GetChatroom for correctness
unless the spike proves V3 completeness; do not wait until a user selects the
triage item. Bound the scan by the fixed changed-conversation sweep. Verify
empty/deleted messages, group conversations, InMail subject behavior, blocked
state, and account/campaign attribution.

### Reply send

The documented **POST /api/public/inbox/SendMessage** accepts:

- message;
- subject, whose requiredness and normal-message versus InMail semantics are not
  documented;
- conversationId; and
- linkedInAccountId.

It returns HTTP 200 with an empty body, plus documented 400/401/403/404/429
failures. There is no documented idempotency key or created-message ID. The
failure mode is:

    LinkedIn accepts message
      -> network response is lost
      -> Provena cannot know whether retry duplicates the reply

For the spike, persist a send intent and unique synthetic marker before calling,
then poll the chatroom after success and after a deliberately interrupted client
response. If a deterministic receipt cannot be recovered without exposing an
ugly marker to the recipient, classify in-OS send as no-go.

Even if transport passes, keep approval and authorization gates local: a reply
can be sent only by an authorized operator, on an active mapped account and
conversation, with no newer inbound message or prior successful intent.

### Stop and campaign APIs

StopLeadInCampaign accepts campaignId plus leadMemberId or leadUrl and returns an
empty success response. This is a separate safety gate from reply send. Prove
that it stops future provider actions, is safe when repeated, and can be
reconciled. If it is not reliable, LinkedIn launch cannot be considered
suppression-safe.

AddLeadsToCampaignV2 accepts up to 100 leads but returns only
added/updated/failed counts rather than per-row failure detail. Batch in small,
durably indexed groups and reconcile membership after partial outcomes.

HeyReach's full Campaign API is currently described as beta and available to all
users. V1 can retain the PRD's manual campaign-creation boundary rather than
depending on beta creation. See the
[Campaign API announcement](https://www.heyreach.io/blog/campaign-api).

### Webhooks

The public collection supports webhook management and events including every
message reply received. Get-by-ID/list response examples expose customHeaders,
but the documented CreateWebhook and UpdateWebhook request contracts do not
contain that field. Public material also does not establish a universal
signature, retry schedule, duplicate behavior, or stable event ID. Therefore:

- treat configurable authentication as a UI/account/vendor-confirmation gate;
  do not assume the API can set an Authorization header, and do not pretend a
  secret URL is equivalent authentication;
- land every valid delivery in the durable inbox before processing;
- tolerate unknown event types without state mutation;
- dedupe with provider IDs or the same conversation/message composite;
- keep V3 polling as the recovery path; and
- measure delivery latency, retries, disablement, and replay behavior.

Do not use HeyReach auto-tagging as Provena's reply classification authority.
Its timing and provider labels differ from the PRD rubric.

### Friday HeyReach acceptance

Read-sync go:

- selected plan lists and reads the synthetic conversations;
- fixed-to V3 cursor sweeps plus overlap polling produce no loss or duplicate
  domain reply;
- every changed conversation is hydrated through GetChatroom unless V3
  completeness is observed, with enough identity and ordering evidence;
- account/campaign/conversation attribution is unambiguous;
- webhook delivery, if used, has an observed authentication contract and polling
  repairs a deliberate gap; and
- 429 and partial provider failure resume without checkpoint loss.

In-OS-send go:

- SendMessage is enabled on the plan;
- a synthetic send appears exactly once;
- response-loss is reconcilable without blind resend;
- subject/InMail behavior is understood;
- authorization, stale-conversation, and duplicate-click tests fail closed; and
- product/legal policy permits the operation.

If any send row fails, record a no-go and make Copy reply the final product
contract. Do not defer that decision to week eight.

## Supporting and missing integration gates

The four named providers do not cover every external boundary implied by the
PRD and architecture. These should be explicit before backend sequencing.
Hosted release and recovery mechanics have their own detailed checked contracts
in [Environments, Secrets, and Deployment](ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md),
[Infrastructure Architecture](INFRASTRUCTURE_ARCHITECTURE.md), and
[Operations Runbooks](OPERATIONS_RUNBOOKS.md); the sections below surface the
integration decisions and current blockers relevant to feature work.

### OpenAI: structured extraction, triage, Company Brain, and Strategy

The checked Role Brain, Company Brain, and default-off A4 Strategy adapters are
the repository's AI paths that can make provider network requests. The Company
adapter implements the bounded Responses/web-search contract described below;
tests inject fake responses and the missing-key path makes no network call. A4
has reviewed generator and agent adapters behind independent exact-`1` gates
plus the shared key. Each makes one non-streaming, tool-free Responses request
with `store: false`, a 30-second timeout, zero SDK retries, and a strict schema;
the prompt-pinned `gpt-5.6-terra` candidate has output ceilings of 65,536 tokens
for generation and 32,768 for an agent response. Its prompt rows are inactive,
the gates default off, and deterministic fakes remain test-only. Web
generation/retry and agent actions persist database intent only, while direct
edit, proposal resolution, approval, and readiness stay inside the
database/application boundary. This repository change did not activate a hosted
gate or provider account or execute a live request. Model entitlement and
quality, account retention/region controls, and approved spend limits remain
activation blockers. Triage and other proposed OpenAI workloads in this section
remain targets.

Use the Responses API with Structured Outputs for runtime-validated drafts.
Current strict-schema limits and behaviors matter:

- every property must be required; model optionality as a nullable union;
- set additionalProperties to false;
- maximum 5,000 object properties, nesting depth 10, and total schema-string
  budget around 120,000 characters;
- the first use of a new schema can add latency; and
- refusal, incomplete output, and max-output-token termination remain possible
  even with a strict schema.

Pin a model snapshot and maintain evals; structured syntax does not guarantee
semantic correctness. Capture provider request IDs and send an internal
X-Client-Request-Id. Read observed rate headers and use bounded jittered retries.
See [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs),
[rate limits](https://developers.openai.com/api/docs/guides/rate-limits), and
[API overview](https://developers.openai.com/api/reference/overview).

For Company Brain, the current **web_search** tool is the best first spike:

- responses include web_search_call items and URL citation annotations;
- include web_search_call.action.sources returns the complete consulted source
  list;
- domain allow/block lists support up to 100 domains each;
- search_context_size does not guarantee a particular source or citation count;
  and
- user-facing citations must remain visibly clickable.

The legacy web_search_preview tool remains accepted in Responses; the
gpt-4o-search-preview model variants were deprecated and shut down on
2026-07-23. New work should use current web_search. With tool_choice:auto, the
model may skip search, so a sourced Company Brain run must require the tool or
verify that a web_search_call occurred and fail the sourced-field gate if it did
not.

Evaluate 10–20 varied companies, require a source for every non-null factual
field, retain the complete sources separately, and constrain tool calls, latency,
tokens, and cost. Treat retrieved pages as hostile input. See
[web search](https://developers.openai.com/api/docs/guides/tools-web-search).

One generic structured-output test is not enough for the PRD's distinct AI
workloads. Maintain separate golden/edge/adversarial eval sets and human-review
thresholds for:

- transcript extraction with line-level source provenance;
- success-profile and sourcing-strategy drafting;
- candidate/profile evaluation with evidence for each criterion;
- reply classification, including out-of-office, unsubscribe, negative,
  interested, ambiguous, and adversarial message content;
- email and LinkedIn draft generation under approved copy constraints; and
- Company Brain facts with field-level URLs and nulls for unsupported claims.

None of these evaluations may authorize a send or approval transition.

Data handling must be chosen deliberately. API content is not used for model
training unless opted in, but default abuse-monitoring logs can be retained up to
30 days. Responses application state can be stored by default; send store:false
where appropriate. Zero Data Retention or Modified Abuse Monitoring requires
approval, and third-party tools have their own data policies. See
[data controls](https://developers.openai.com/api/docs/guides/your-data).

### Clay: fallback contact enrichment

Clay is a fallback behind the same normalized enrichment port, not an automatic
70%-threshold switch yet.

Official documentation establishes:

- Public API base <code>https://api.clay.com/public/v0</code> using a clay-api-key
  header;
- asynchronous **POST /routines/{routine_id}/run** for 1–100 items;
- provider-defined result payloads rather than a universal personal-email schema;
- signed routine webhooks using X-Clay-Signature/HMAC-SHA256, with polling still
  required because delivery is not guaranteed;
- 429 plus Retry-After/optional rate headers, but no fixed public numeric quota;
  and
- verifier states such as valid, invalid, catch-all, unknown, and role-based.

Sources:
[authentication](https://developers.clay.com/public-api/authentication),
[routines](https://developers.clay.com/routines/api),
[OpenAPI](https://developers.clay.com/openapi.json),
[webhooks](https://developers.clay.com/public-api/webhooks), and
[rate limits](https://developers.clay.com/public-api/rate-limits).

The selected workspace must enumerate its actual routine and prove a stable
output containing explicit personal type, valid verifier result, input identity,
finder/verifier providers, and verification timestamp. A valid mailbox does not
prove ownership. Clay's own published test found large differences between
addresses returned and addresses matching its known-valid set, and warns that
performance varies by persona/industry. Measure Provena's cohort. See
[verification statuses](https://university.clay.com/docs/email-verification-statuses)
and [test methodology](https://university.clay.com/docs/data-test-methodology-personal-emails).

Plan pages conflict over whether API access is available on all plans during beta
or reserved for Growth/Enterprise. Do not activate the fallback until entitlement,
routine schema, credits, duplicate-run behavior, accuracy, and data rights are
observed/contractual.

### Supabase Auth

Google OAuth plus a before-user-created Postgres hook is a documented fit:

- use standard openid/email/profile scopes and PKCE;
- do not request or store Google provider refresh tokens; Provena needs Supabase
  sessions, not Google API access;
- the hook can reject a new auth.users insert from an allowlist;
- grant hook execution only to supabase_auth_admin and revoke public/anon/
  authenticated execution; and
- keep the hook within its two-second database timeout.

The hook governs first admission only. Every route and command must re-check
current application membership, because removing an existing user from the
allowlist does not recreate them. Test all unintended auth methods as disabled,
callback allowlists/open redirects, hook timeout/dependency failure, case/Unicode
normalization, and removed-user access.

Sources:
[Google login](https://supabase.com/docs/guides/auth/social-login/auth-google),
[provider tokens](https://supabase.com/docs/guides/auth/social-login), and
[before-user-created hook](https://supabase.com/docs/guides/auth/auth-hooks/before-user-created-hook).

### Supabase Storage

Private buckets plus RLS are a documented fit for transcripts, validated CSV
uploads if that product decision is enabled, and durable integration/raw
artifacts. Resumes/CVs are not a selected V1 artifact in the current PRD or tech
stack. Service-role credentials bypass Storage RLS and must never reach the
browser.

Prefer authenticated application downloads for sensitive objects. Individual
signed URLs cannot be self-revoked, and Smart CDN content can remain cached after
the token expires until cache expiry; deletion invalidation can also take about a
minute. Test company/role isolation, object-ID guessing, MIME/size rules,
expiration/cache, delete/revocation, and service-role bypass.

Database backups retain Storage metadata, not object bytes. Supabase's S3
interface does not implement bucket versioning or Object Lock; deleted objects
are permanently unrecoverable there. Generated S3 credentials are server-only
full-access keys that bypass RLS. A project clone also does not copy Storage
objects or settings.

Independent daily object capture is therefore mandatory before the first live
product bucket. Classify every bucket, prove complete list/download/checksum
capture, and implement hosted bucket/settings/object restore plus reconciliation.
The current repository recovery path intentionally stops when a Storage bucket is
classified, so it does not yet prove hosted Storage recovery.

Sources:
[bucket fundamentals](https://supabase.com/docs/guides/storage/buckets/fundamentals),
[access control](https://supabase.com/docs/guides/storage/security/access-control),
[private downloads](https://supabase.com/docs/guides/storage/serving/downloads),
[Smart CDN](https://supabase.com/docs/guides/storage/cdn/smart-cdn),
[S3 compatibility](https://supabase.com/docs/guides/storage/s3/compatibility),
[S3 authentication](https://supabase.com/docs/guides/storage/s3/authentication),
[bulk download](https://supabase.com/docs/guides/storage/management/download-objects),
and [project clone limits](https://supabase.com/docs/guides/platform/clone-project).

### Supabase Vault

Vault remains a conditional credential store. The hosted guide no longer calls
it Public Alpha, while the official repository labels it Beta. ADR-0003's exact
maturity wording has drifted, but its recovery and access gate is still correct.

The decrypted_secrets view exposes plaintext to anyone allowed to query it.
Secrets stay encrypted in backups/replication, but manual cross-project restore
requires the external per-project root key. Plaintext SQL literals may enter
statement logs.

Before real credentials, test a synthetic create/read/rotate/revoke, narrow
accessor authorization, redacted audit, log absence, branch/PITR/manual recovery,
root-key escrow without outputting it, and the actual recovery topology. Keep AWS
Secrets Manager behind the same credential port if the gate fails.

Sources:
[hosted Vault guide](https://supabase.com/docs/guides/database/vault) and
[official Vault repository](https://github.com/supabase/vault).

### Supabase database backup and PITR

Current official plan behavior:

- Pro, Team, and Enterprise projects receive daily backups with roughly 7, 14,
  and 30 days of retention respectively;
- PITR is an add-on requiring at least Small compute;
- enabling PITR replaces daily backups and offers selectable 7/14/28-day
  retention with up-to-second restore selection;
- an in-place restore makes the project unavailable during restoration; and
- custom-role passwords are not restored.

Select a production plan/PITR window that supports the repository's 15-minute
database RPO, but do not infer the four-hour RTO from PITR availability. Measure
it. Rehearse an isolated restore, reprovision runtime login passwords and
external settings, and name recovery owners. Supabase project deletion also
removes provider-held backups, which is why the independent logical/object copy
remains necessary. See
[database backups and PITR](https://supabase.com/docs/guides/platform/backups).

### Inngest

Inngest is a scheduler and retry engine, not the durable business ledger:

- duplicate events trigger duplicate functions unless an event ID is supplied;
- event/function idempotency lasts only 24 hours;
- default execution is the initial attempt plus four retries;
- each step.run receives its own retry budget;
- successful steps are checkpointed, but provider-success/response-loss can
  still duplicate an effect before checkpoint;
- concurrency limits active steps, not sleeping functions;
- throttling queues work, while rate limiting discards excess starts; and
- event and step data are visible orchestration state.

Use throttling, not dropping rate limits, for must-process integration work.
Keep permanent consumer/effect idempotency in PostgreSQL. Continue the repository
rule of opaque-ID-only events even though encryption middleware exists.

Current public pricing lists Hobby at five concurrent steps and Pro at 100. The
target architecture declares lanes above five, so confirm Pro or revise the
declared limits before lock.

For Vercel, Inngest recommends setting maxDuration on /api/inngest and keeping
checkpointing maxRuntime roughly 20–40% lower. The repository's current
300-second route and 240-second checkpoint maximum are correctly paired, but
hosted behavior still needs proof. Inngest invokes the route over HTTP, so
deployment protection must allow the signed control-plane request. Prove
registry sync, signed invocation, canonical-origin reachability, canary, signing
key rotation fallback, and rollback/resync separately in staging and production.

Sources:
[idempotency](https://www.inngest.com/docs/guides/handling-idempotency),
[retries](https://www.inngest.com/docs/features/inngest-functions/error-retries/retries),
[concurrency](https://www.inngest.com/docs/functions/concurrency),
[throttling](https://www.inngest.com/docs/guides/throttling),
[rate limiting](https://www.inngest.com/docs/guides/rate-limiting),
[encryption](https://www.inngest.com/docs/reference/typescript/v4/middleware/encryption),
[pricing](https://www.inngest.com/pricing),
[Vercel deployment](https://www.inngest.com/docs/deploy/vercel),
[checkpointing](https://www.inngest.com/docs/setup/checkpointing), and
[signing keys](https://www.inngest.com/docs/platform/signing-keys).

### Vercel runtime and release

Vercel supports Node 24.x but controls patch updates; a repository declaration
cannot guarantee hosted 24.19.0 exactly. Record process.version in sanitized
readiness evidence and treat the runtime compatibility contract as 24.x.

The default Node function location is iad1, which matches the selected North
Virginia data topology. Current function documentation lists a 300-second
default; exceeding configured duration returns a 504 timeout. The exact limits
and Fluid Compute behavior vary by plan and are provider-controlled.

Before provider execution credentials enter either project, prove:

- separate web and workflow Vercel projects and runtime database logins;
- Node runtime, iad1, Fluid Compute, bundle size, memory, and duration settings;
- Git deployments disabled so the protected GitHub release preserves migration
  ordering;
- immutable candidate deployment, readiness, domain promotion, and exact
  rollback without rebuild;
- build-time credentials absent at runtime and product-provider credentials
  absent from the web project unless its route requires them; and
- timeout/retry behavior for the longest real AI and provider steps.

Current repository evidence includes protected release automation and an August
29, 2026 credentialed staging run that revalidated the existing database, synced
and exercised the neutral Inngest canary, verified web readiness, and promoted an
immutable deployment. It does not prove the exact hosted Node patch, real
provider-step duration, production projects or release, or a live rollback.

Sources:
[Node versions](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions),
[regions](https://vercel.com/docs/functions/configuring-functions/region),
[function limits](https://vercel.com/docs/functions/limitations), and
[CLI deployments](https://vercel.com/docs/cli/deploy).

### Sentry and OpenTelemetry

Telemetry is selected and substantial instrumentation is checked, but there is a
current activation blocker:

- both server Sentry configurations set skipOpenTelemetrySetup: true while the
  apps register @vercel/otel;
- the checked setup does not configure SentryContextManager,
  SentryPropagator, or SentrySampler, which Sentry's custom-OTel guide still
  requires for request isolation and trace propagation, including error-only
  use; and
- scrubSentryEvent is attached only to beforeSend, while server logging is
  enabled. Sentry documents separate beforeSendSpan and beforeSendLog hooks.

This is a research finding, not a live-telemetry claim. The relevant checked
files are
[web Sentry config](../apps/web/src/sentry.server.config.ts),
[workflow Sentry config](../apps/workflows/src/sentry.server.config.ts), and
[web instrumentation](../apps/web/src/instrumentation.ts).

Block hosted activation until the custom OTel integration is corrected and a
synthetic canary proves that secrets, email, message body, URL query, cookie,
Authorization header, Prisma value, error, log, and span data reach neither
backend. Apply both SDK hooks and server-side Sentry scrubbing; approve
retention, access, and residency; and repeat the canary after instrumentation
upgrades. OpenTelemetry makes sensitive-data review the implementer's
responsibility. Sentry is also evolving from sendDefaultPii toward explicit
dataCollection controls, so pin/test the installed SDK contract.

Sources:
[Sentry custom OpenTelemetry setup](https://docs.sentry.io/platforms/javascript/guides/nextjs/opentelemetry/custom-setup/),
[sensitive data](https://docs.sentry.io/platforms/javascript/guides/nextjs/data-management/sensitive-data/),
[SDK options](https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/),
[server-side scrubbing](https://docs.sentry.io/security-legal-pii/scrubbing/server-side-scrubbing/),
and
[OpenTelemetry sensitive-data guidance](https://opentelemetry.io/docs/security/handling-sensitive-data/).

### GitHub Actions, AWS S3, and SSE-KMS recovery

The checked CI/release/backup foundation is meaningful code, but it is not
operational evidence. GitHub environment rules run before protected jobs receive
environment secrets. On the repository's current GitHub Team plan, required
reviewers are unavailable for private repositories, so the intended two-person
recovery approval cannot currently be enforced by GitHub alone. Upgrade the plan
or record an external/manual two-person control.

For AWS, use GitHub OIDC rather than long-lived AWS credentials:

- job permissions limited to contents:read and id-token:write;
- audience sts.amazonaws.com;
- IAM trust restricted to the exact repository/environment subject;
- observed verification of the current immutable owner/repository subject form;
- full-commit-SHA pins for every third-party Action; and
- separate least-privilege production-backup write/verify and
  production-recovery read roles.

S3 Versioning preserves versions after ordinary overwrite/delete, but a principal
with version-delete rights can permanently remove them. SSE-KMS upload needs
kms:GenerateDataKey and restore needs kms:Decrypt. KMS rotation preserves
decryptability of old ciphertext but does not re-encrypt existing objects.
Object Lock is the WORM control; the checked bucket intentionally does not enable
it pending a retention/legal decision.

Activation requires a non-root company operator to deploy and verify exact
account/region, blocked public access, versioning, the dedicated KMS key and
bucket key, no-delete writer, read-only restorer, access logs, completion
objects, monitors/alarms, and confirmed notification owners. Protect the KMS key
from deletion, decide Object Lock and enforceable 35-daily/12-monthly retention,
then run exact-version round-trip and quarterly hosted restoration.

Current boundary:

- the AWS stack and live backup environment values are not deployed;
- production and recovery Supabase/Vercel resources do not exist;
- the production classification currently contains only app.schema_revisions
  and no Storage buckets;
- current hosted recovery deliberately fails once a Storage bucket is
  classified; and
- current recovery proves only current-schema app database data, not Auth,
  Storage, Vault/root key, provider configuration, traffic cutover, or the full
  RTO.

Sources:
[GitHub deployment environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments),
[secure Actions use](https://docs.github.com/en/actions/reference/security/secure-use),
[GitHub OIDC for AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws),
[AWS OIDC roles](https://docs.aws.amazon.com/IAM/latest/UserGuide/id_roles_create_for-idp_oidc.html),
[S3 Versioning](https://docs.aws.amazon.com/AmazonS3/latest/userguide/Versioning.html),
[version workflows](https://docs.aws.amazon.com/AmazonS3/latest/userguide/versioning-workflows.html),
[SSE-KMS](https://docs.aws.amazon.com/AmazonS3/latest/userguide/UsingKMSEncryption.html),
[Object Lock](https://docs.aws.amazon.com/AmazonS3/latest/userguide/object-lock.html),
and [KMS rotation](https://docs.aws.amazon.com/kms/latest/developerguide/rotate-keys.html).

### JD extraction

No external scraper is required initially. Implement and measure the documented
hardened direct-fetch boundary with pasted text fallback. The spike corpus must
cover static and JavaScript-heavy pages, common ATS hosts, login/paywall pages,
redirects, PDFs, wrong MIME, huge bodies, timeouts, redirect loops, localhost,
RFC1918/link-local/IPv6 destinations, DNS rebinding, and public-to-private
redirects.

Retain source URL and retrieval timestamp, enforce HTTP(S)/DNS/redirect/time/
MIME/byte limits, and treat page text as untrusted even when it contains
instructions aimed at the model. Add a scraping vendor only if measured coverage
misses an agreed target.

### Explicitly manual or deferred boundaries

- Granola transcript intake is manual paste/upload in V1; there is no assumed
  Granola API.
- Calendly or Cal.com is a user-configured link, not a calendar API integration.
- ATS synchronization is out of V1.
- LinkedIn campaign creation may remain manual in HeyReach.
- Native mailbox infrastructure and automated scheduling are out of scope.
- Vercel, Sentry/OpenTelemetry, Supabase hosted environments, GitHub Actions, and
  AWS backup/recovery are platform activation gates detailed above, not
  product-provider evidence.
- Railway is only a contingency if the selected runtime cannot meet workflow
  execution requirements.

## Cross-provider contract design

### Keep raw and normalized contracts separate

Provider packages should validate wire payloads and expose a small adapter result.
Domain/application code should never import a Crustdata, Instantly, HeyReach, or
Slack raw schema.

Conceptual normalized records:

    PersonProviderIdentity {
      provider
      providerPersonId
      canonicalProfileUrl
      observedAt
    }

    ContactEvidence {
      provider
      providerPersonId
      addressCiphertextOrReference
      addressFingerprint
      type: personal | business | unknown
      verification: verified | risky | unverified | invalid
      providerStatus
      verifiedAt?
      observedAt
      provenanceReference // Provena's secured raw-payload reference
    }

    ProviderEffect {
      intentId
      provider
      operation
      providerResourceId
      requestFingerprint
      state: pending | accepted | confirmed | failed | ambiguous
      attemptCount
      lastObservedAt
    }

The application command decides whether normalized evidence is sufficient.
Adapters translate; they do not implement product approval or suppression policy.

### Search strategy boundary

Represent the sourcing strategy as a provider-neutral validated AST. Compile the
supported subset into Crustdata's unusual operator language. Reject unsupported
clauses explicitly; never silently weaken a filter. Record:

- the requested strategy version;
- compiled provider query and version;
- provider API version;
- sort/cursor;
- total/result count;
- credit/rate metadata; and
- immutable raw/normalized snapshot references.

This lets a future Clay or other search adapter implement the same business
strategy without leaking vendor paths throughout the domain.

### Durable side-effect pattern

For every order, launch, lead add, send, stop, update, and webhook:

    validate command and authorization
      -> transaction: persist intent + outbox
      -> dispatch opaque event
      -> provider call in a named retry step
      -> store observed response/effect
      -> reconcile provider state
      -> transition canonical state

The provider call is never inside the database transaction. A timeout after the
call produces ambiguous, not failed. Only a confirmed provider effect permits
the final canonical transition.

### Webhook inbox

Every ingress should:

1. preserve the raw bytes long enough to authenticate;
2. verify signature or configured authorization before parsing;
3. enforce size/content-type/timestamp rules where the provider supports them;
4. derive or validate a delivery ID;
5. insert once into a durable inbox;
6. acknowledge within the provider deadline;
7. process asynchronously with runtime schemas and transition guards; and
8. reconcile by polling because webhooks are generally at-least-once/best-effort,
   not a complete ledger.

When a provider lacks a signature or signed delivery ID, record that weaker trust
explicitly. Use a rotating high-entropy header only when the observed
subscription contract supports it; a secret URL is not equivalent to HMAC. If no
authenticated ingress is available, a webhook must not authorize a mutation:
quarantine it as a reconciliation hint or use polling.

### Credential boundary

Each credential record needs provider, environment, owning company/installation,
purpose, status, rotation metadata, and an opaque secret reference. Retrieve
plaintext only inside the server adapter call. Never include it in:

- browser bundles or DTOs;
- database errors;
- Inngest event data/step results;
- logs or traces;
- webhook fixtures;
- Git or PR content; or
- provider support screenshots.

### Observability without PII

Log correlation and operational metadata:

- internal intent/outbox/inbox/effect ID;
- company/role/campaign UUIDs when policy allows;
- provider and operation;
- provider request/resource ID;
- HTTP class, normalized error code, attempt, latency;
- rate remaining/reset and credits; and
- reconciliation result.

Do not log names, profile URLs, email addresses, bodies, transcripts,
Slack response URLs, auth headers, signed URLs, or raw provider payloads.

## API lock register

This register is the handoff artifact to update during F5.

| Contract                          | Documentation answer                                                                                                                                                                                                  | Evidence still required                                                                                                                                                            | Lock owner       |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| Crustdata filters and operators   | Broadly sufficient; exact catalog and unusual operators documented.                                                                                                                                                   | Account-enabled fields and sanitized successful/invalid fixtures.                                                                                                                  | A                |
| Crustdata synchronous search pull | limit up to 1000; 300 costs 9 list-price credits.                                                                                                                                                                     | Actual credits, stable cursor/sort, duplicate and latency measurements.                                                                                                            | A                |
| Crustdata profile payload         | Match envelope plus optional profile sections.                                                                                                                                                                        | Selected field response, nullable/union cases, freshness.                                                                                                                          | A                |
| Crustdata personal email          | Separate personal array with deliverable/catch_all/invalid/unknown.                                                                                                                                                   | Enterprise entitlement, ownership/classification precision, TTL, cohort fill.                                                                                                      | A                |
| Crustdata batch callback          | webhook_url exists; security/delivery contract absent.                                                                                                                                                                | Written contract or use polling.                                                                                                                                                   | A                |
| Crustdata role descriptions       | `description` documented beside `current.title`; `experience` block already requested.                                                                                                                                | Whether Search returns it, and for past roles or only current. Blocks V1-REV-12 wording.                                                                                           | A                |
| Crustdata profile image           | No image field named anywhere in documented Search output.                                                                                                                                                            | Presence or absence confirmed. Blocks V1-REV-11 photo path.                                                                                                                        | A                |
| Crustdata review-time enrich      | Profile Enrich documented at 1–7 credits per record.                                                                                                                                                                  | Measured cost and latency at real Tier-1 volume, not one record.                                                                                                                   | A                |
| Slack external buttons            | Documented interaction delivery is plausible.                                                                                                                                                                         | Real external member click with verified team/install identity.                                                                                                                    | B                |
| Slack external modal              | Not explicitly guaranteed for the one-sided token path.                                                                                                                                                               | views.open and submit in two workspaces.                                                                                                                                           | B                |
| Slack threads/updates/dedupe      | Event IDs, subtypes, retries, and authorship rules documented.                                                                                                                                                        | Root/reply/edit/delete/replay/wrong-token/disconnect matrix.                                                                                                                       | B                |
| Instantly DFY order               | Simulation and chargeable order API documented. Observed 2026-09-02: Hyper Growth plan with a payment method, a valid simulated Google DFY quote, and the blank-`last_name` rejection (see "Observed on 2026-09-02"). | Approved real order and reconciliation of an ambiguous call, which has no order id and no idempotency key to lean on.                                                              | B                |
| Instantly warmup                  | Background job, account state, analytics, slow ramp documented; readiness guidance is 2–3 weeks by product. Observed 2026-09-02: only the empty analytics envelope, because no account exists yet.                    | Ordered account type, observed start clock, and a `stat_warmup_score` series from a live account; the time floor and health threshold already live in `app.sending_warmup_policy`. | B                |
| Instantly campaign/lead           | Draft/update/activate/pause and bulk 1000 documented.                                                                                                                                                                 | Explicit defaults, partial mapping, no-activation safety checks.                                                                                                                   | B                |
| Instantly webhook                 | Test/resume/events and custom headers documented; no HMAC.                                                                                                                                                            | Plan entitlement, authenticated dev delivery, duplicate/gap/disable recovery.                                                                                                      | B                |
| Instantly existing-thread reply   | reply_to_uuid endpoint and returned Email record documented.                                                                                                                                                          | Synthetic reply/intro, threading, authorization, ambiguous-response recovery.                                                                                                      | B                |
| Instantly address resume          | Email replacement is not permitted by the documented PATCH /leads/{id} schema.                                                                                                                                        | Exact safe next step or a binding manual fallback. **OOO half removed — V1-TRI-12 cut from the PRD.**                                                                              | B                |
| HeyReach conversation read        | V3 cursor/filter response and GetChatroom documented.                                                                                                                                                                 | Account entitlement, stable dedupe, timestamp/order/edit behavior.                                                                                                                 | B                |
| HeyReach reply send               | Endpoint documented; 200 body empty and no idempotency documented.                                                                                                                                                    | Synthetic send plus response-loss reconciliation.                                                                                                                                  | B                |
| HeyReach stop                     | Endpoint documented with empty success.                                                                                                                                                                               | Repeated/ambiguous stop and future-action proof.                                                                                                                                   | B                |
| OpenAI structured outputs         | Strict schema behavior documented.                                                                                                                                                                                    | Pinned model eval, refusal/incomplete/cost/latency and privacy mode.                                                                                                               | Platform         |
| OpenAI workload semantics         | Model/API primitives exist; semantic correctness is not guaranteed.                                                                                                                                                   | Separate transcript/profile/triage/drafting adversarial eval gates.                                                                                                                | Product/platform |
| Company research                  | Checked bounded OpenAI `web_search` adapter, strict five-section output, consulted-source validation, fake fixtures, and controlled missing-key/error states.                                                         | Approved hosted model/tool entitlement, spend/data controls, and a separately authorized live smoke; broader quality evaluation remains required.                                  | Product/platform |
| Clay fallback                     | Async routines and verifier states documented.                                                                                                                                                                        | Exact routine/plan/schema/credits/accuracy/rights.                                                                                                                                 | A                |
| Crunchbase entitlement            | Basic exposes three organization endpoints; all others need Advanced/Commercial. Free tier discontinued.                                                                                                              | Account, plan, endpoint access, rate limits, and refresh cost at our company volume.                                                                                               | A                |
| Crunchbase storage rights         | Terms grant limited use per Order Form; caching/storage not described; purge-on-termination in 10 days.                                                                                                               | **Written right to store and refresh.** Blocks V1-INT-27 and the whole local-company-cache design.                                                                                 | A                |
| Crunchbase client-use rights      | Terms prohibit use on behalf of a third party without authorisation; no sublicensing.                                                                                                                                 | **Written authorisation for agency/client use**, including a logo in a client-visible Slack card.                                                                                  | A                |
| Crunchbase logo field             | `profile_image_url`/`logo_url` documented for v3.1 legacy only.                                                                                                                                                       | v4 schema confirmation, or formal descope of logos to placeholders.                                                                                                                | A                |
| Crunchbase attribution            | Support material requires "Powered by Crunchbase"; Data Access Terms are silent.                                                                                                                                      | Written confirmation or waiver; if required, a visible UI obligation, not a footnote.                                                                                              | A                |
| Supabase Auth                     | Google OAuth and admission hook documented.                                                                                                                                                                           | Hosted callback/provider config and fail-closed authorization tests.                                                                                                               | Platform         |
| Supabase Storage                  | Private/RLS behavior documented.                                                                                                                                                                                      | Cross-scope, signed URL cache, delete, and service-role tests.                                                                                                                     | Platform         |
| Supabase Vault                    | Encryption/recovery behavior documented; maturity wording conflicts.                                                                                                                                                  | Narrow access, clean logs, root-key/recovery drill, support confirmation.                                                                                                          | Platform         |
| Supabase PITR                     | Paid-plan/add-on behavior and in-place restore documented.                                                                                                                                                            | Plan/window, isolated rehearsal, measured RPO/RTO, runtime-login reprovision.                                                                                                      | Platform         |
| Independent Storage backup        | Supabase S3 reads work; source has no versioning/Object Lock.                                                                                                                                                         | Classified object capture plus hosted bucket/settings/object restore drill.                                                                                                        | Platform         |
| Inngest                           | Retry, 24-hour dedupe, concurrency/throttle behavior documented.                                                                                                                                                      | Actual plan capacity, PII audit, response-loss and replay tests.                                                                                                                   | Platform         |
| Vercel runtime/release            | Node 24.x, regions, duration, immutable deployments documented; staging readiness and workflow sync passed.                                                                                                           | Hosted runtime/settings evidence, real provider-step duration, production promotion/rollback, and plan limits.                                                                     | Platform         |
| Sentry/OpenTelemetry              | SDK primitives exist; current custom-OTel setup and scrubbing are incomplete.                                                                                                                                         | Correct context/propagation/sampling and zero-PII error/log/span canary.                                                                                                           | Platform         |
| GitHub deployment controls        | Environments/OIDC documented; current private Team plan cannot enforce required reviewers.                                                                                                                            | Plan upgrade or external two-person recovery control; live subject/trust verification.                                                                                             | Platform         |
| AWS independent recovery          | Versioning/SSE-KMS/OIDC foundation is checked but not deployed.                                                                                                                                                       | Non-root deployment, retention/Object Lock decision, alarms, exact-version hosted restore.                                                                                         | Platform         |
| JD extraction                     | Direct hardened fetch plus paste fallback is viable architecture.                                                                                                                                                     | Corpus coverage and SSRF/parser robustness measurements.                                                                                                                           | Product/platform |

## Questions that require written vendor answers

### Crustdata

- Is Contact Enrich enabled for the selected plan, fields, geography, and intended
  recruiting use?
- What method/provider produces deliverable, what is its maximum age, and is the
  timestamp per address?
- How is personal versus business classified and what quality remedy exists?
- What are effective team-wide limits, credit expiration, deprecation/version
  notice, and support SLA?
- What is the batch callback authentication/payload/retry/idempotency contract?
- What rights, deletion/opt-out propagation, DPA, subprocessors, transfer,
  residency, retention, and breach terms apply to stored profiles and personal
  emails?

### Crunchbase

- May we store Crunchbase fields in our own database, and for how long between
  refreshes? The Data Access Terms describe a right to use, not to cache.
- May we use those fields on behalf of client companies — specifically, may a
  Crunchbase-derived logo and funding stage appear in a client's Slack channel
  and in a product a client's hiring manager influences?
- Is "Powered by Crunchbase" attribution contractually required, and if so where
  must it appear?
- Does v4 expose an organization logo or profile-image field, and is hotlinking
  it permitted, or must it be copied and re-served?
- What are the rate limits, credit accounting, and per-refresh cost at our
  expected company volume?
- On termination, what exactly satisfies the ten-day destruction and officer
  certification requirement for data held in a managed PostgreSQL and its
  backups, including point-in-time recovery snapshots?

### Slack

- Is the intended app internal/single-workspace, commercially distributed, or
  Marketplace-bound, and which history limits apply?
- Does Slack support the observed external trigger_id/views.open flow as a stable
  supported topology?
- What scopes and admin approvals are required for the exact shared-channel type?
- What happens to app visibility, messages, IDs, and callbacks on disconnect,
  host transfer, or workspace migration?

### Instantly

- Which DFY account types, warmup APIs, webhook APIs, and granular scopes are
  enabled on the selected plan?
- What retry/dedupe semantics apply to orders, background jobs, lead adds, and
  webhook delivery?
- Is there an undocumented signature or recommended webhook-authentication
  contract beyond custom headers?
- What are account-type daily caps, safe warmup criteria, suspension rules,
  retention/deletion, DPA, and subprocessor terms?

### HeyReach

- Does the selected plan enable GetConversationsV3, GetChatroom, SendMessage,
  StopLeadInCampaign, lead import, and webhooks?
- Are stable message IDs available in any current response?
- What are webhook signature, event ID, retry, ordering, replay, and disablement
  semantics?
- How should a caller reconcile SendMessage or StopLeadInCampaign after an
  accepted request with a lost response?
- Are API quotas workspace-wide or key/account scoped, and what deprecation
  notice applies to V3/beta campaign routes?

## Recommended build order after F5

1. Freeze provider API versions/spec snapshots and commit sanitized contract
   fixtures.
2. Implement provider-neutral domain invariants and source/search/contact models.
3. Implement Crustdata raw schemas and adapter mapping, then the sourcing vertical
   slice. Settle the review-evidence questions first — per-role `description` and
   profile image — because the candidate snapshot shape depends on both, and a
   snapshot is captured once at surface time and never re-fetched.
4. Resolve the Crunchbase commercial gate before building anything that reads a
   company logo or a stored firmographic. If the answer is no, apply the fallback
   in the same change: web-research Company Brain, placeholder logos, and a PRD
   amendment recording it. Do not carry an unresolved right into a slice.
5. Implement durable intent/outbox/inbox/effect/reconciliation primitives once
   and reuse them across all providers.
6. Implement authentication/company-role authorization and secret retrieval
   before any provider mutation.
7. Implement Instantly provisioning/warmup visibility without campaign activation.
8. Implement HeyReach read-sync; add send only if the Friday decision is go.
9. Lock ADR-0004 and only then implement the matching Slack installation topology.
10. Add launch/send vertical slices last, after suppression, approval, contact
    verification, plan entitlements, and recovery paths pass.

This order prevents UI fixtures or provider success responses from becoming an
accidental source of truth and keeps every external side effect behind the same
fail-closed durability model.
