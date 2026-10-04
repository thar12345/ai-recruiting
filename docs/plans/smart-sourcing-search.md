# Smart sourcing search implementation plan

| Field                    | Value                                                                                   |
| ------------------------ | --------------------------------------------------------------------------------------- |
| Status                   | `Done`                                                                                  |
| Owner                    | Shivam Suri                                                                             |
| Tracking                 | N/A — create the Linear project/tickets before P1 starts                                |
| Target                   | N/A                                                                                     |
| Target branch            | `main`                                                                                  |
| Verified repository base | `cc8dd842e4fc8d9ee955953324df9049cd31bbb0`                                              |
| Last verified            | 2026-09-29                                                                              |
| Review cadence           | Before each slice starts, after any rebase onto `main`, and whenever a decision changes |

This document is both the **context record** and the **draft delivery plan** for replacing the
Sourcing tab's hard-filter search with a "smart search": pull a broad pool of candidates, then
check every requested condition — including OR conditions, derived facts and company facts — in
Provena itself, and score what passes. It was written at the end of a working session between the
owner and Claude on 2026-09-24/25 and is meant to be self-sufficient: someone who reads it should
understand the problem, the evidence, the experiments, the research, the decisions already made,
the proposed engine, the scoring model and the UI without having been in that session.

Everything below is labelled as one of:

- **Observed** — measured in code, the local database, Crustdata or OpenAI documentation, with the
  date. Local database evidence comes from the owner's disposable local stack, not production.
- **Illustrative** — made-up numbers or candidates used only to explain a mechanism.
- **Proposed** — design that does not exist in code yet.

Candidate-level results from the Crustdata experiment (names, LinkedIn URLs) are deliberately **not**
in this repository: the repository forbids committing personal data or private provider payloads
(`AGENTS.md`, `docs/plans/README.md`). The owner received that list out of band on 2026-09-25 as a
CSV. This document keeps every count, company, definition and method, and describes individual
candidates only by role and company.

## Contents

1. [Summary](#1-summary)
2. [How sourcing works today](#2-how-sourcing-works-today)
3. [Why it has to change](#3-why-it-has-to-change)
4. [Evidence: real turns and exactly why they failed](#4-evidence-real-turns-and-exactly-why-they-failed)
5. [Reference experiment: the same request through Claude and the Crustdata MCP](#5-reference-experiment-the-same-request-through-claude-and-the-crustdata-mcp)
6. [Research: can we know a company's growth "while they worked there"?](#6-research-can-we-know-a-companys-growth-while-they-worked-there)
7. [Decisions the owner has made](#7-decisions-the-owner-has-made)
8. [The new engine](#8-the-new-engine)
9. [Scoring](#9-scoring)
10. [Worked examples](#10-worked-examples)
11. [UI](#11-ui)
12. [Cost and speed model](#12-cost-and-speed-model)
13. [What shipped with this plan and what was held back](#13-what-shipped-with-this-plan-and-what-was-held-back)
14. [Architecture and contract impact](#14-architecture-and-contract-impact)
15. [Delivery graph](#15-delivery-graph)
16. [Open decisions](#16-open-decisions)
17. [Risks](#17-risks)
18. [Glossary](#18-glossary)
19. [Validation evidence and progress log](#19-validation-evidence-and-progress-log)

- [Appendix A. Interim improvements considered for the current engine](#appendix-a-interim-improvements-considered-for-the-current-engine)
- [Appendix B. Chronology of the design session](#appendix-b-chronology-of-the-design-session-2026-09-2425)

## 1. Summary

- **Today** the Sourcing chat agent turns a recruiter's message into hard provider filters from a
  closed 31-field catalog, and the run sends those filters to one Crustdata person search. Anything
  the provider cannot filter on directly is either dropped, turned into a ranking hint, or
  approximated badly.
- **That breaks on ordinary recruiter language.** "SDRs who worked at Ramp **or other high-growth
  startups**, 1–2 years in their current role, promoted once" needs an OR between one named company
  and a _class_ of companies nobody has listed, needs "worked at" to mean current _or_ past, and
  needs a derived fact (promotion count) as a requirement. None of that fits hard filters.
- **Observed failures (local, 2026-09-24/25):** on `gpt-5.6-luna`, 8 of 40 chat runs failed (7
  `sourcing_chat_output_invalid`, 1 dead-lettered), including both attempts at the SDR request. After
  switching to `gpt-6-astra` at high reasoning effort with doubled limits, the chat stopped running out
  of budget but the results were still wrong: the SDR request saved a search with **1** match, and the
  equivalent software-engineer request first failed on a company name containing `|`, then saved a
  search with **0** matches.
- **The same SDR request, done by Claude through the Crustdata MCP** with a "broad pool, then check
  in code" approach, found **20** matching people (7 strong) for about **59** Crustdata credits and
  no AI judgement at all.
- **The proposal** is a four-stage funnel: (1) a deliberately broad pool from Crustdata, (2) person
  facts checked in code, (3) company facts looked up once per company and cached, (4) AI judgement
  only for genuinely fuzzy criteria, only on survivors. The chat agent stops writing provider filters
  and instead writes a **checklist** — search pool, requirements, preferences — with explicit,
  editable definitions. Results are scored by closeness to each requirement and split into
  **Matches** and **Near misses**.
- **This PR ships** the failure-reason diagnostics that made the evidence above visible, plus this
  document. The `gpt-6-astra` switch and the raised limits were an experiment and are **not** merged.

## 2. How sourcing works today

Observed at `cc8dd842`. `AGENTS.md` (Sourcing paragraphs F1–F14) and
[`sourcing-chat.md`](./sourcing-chat.md) are the authoritative descriptions; this is the part that
matters for this plan.

### Flow

1. **Chat** (`private.request_sourcing_chat_turn` → `respond-sourcing-chat-v1`). A Member sends a
   message. One OpenAI Responses call per round (`packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts`)
   returns `{ reply, spec, assumptions }`. The spec is a list of **filters** and **ranking
   criteria** from the closed field catalog.
2. **Validation** (`packages/application/src/sourcing-chat-turn.ts`). The spec must parse
   (`sourcingSearchSpecSchema`), every company id must be grounded by this turn's tools or the base
   spec, the grounded names are rewritten, and the spec must compile (`compileSourcingSearch`). Any
   failure rejects the **whole** answer as `sourcing_chat_output_invalid`; nothing partial is saved.
3. **Approve** (`private.set_sourcing_strategy_approval`) points at an exact strategy version.
4. **Run** (`execute-sourcing-run-v1`). The approved spec compiles to one **paid** Crustdata
   `POST /person/search` call for a batch of 100–500 people (`sourcingRunBatchSizes`), issued at most
   once (`retries: 0`). Profiles are normalized (`sourcing-run-normalizer.ts`, schema v3: dated job
   history, first ten entries) and persisted.
5. **Code ranking** (F7, `packages/application/src/sourcing-signal-scorer.ts`). A pure scorer already
   merges each person's jobs into whole-company tenure by company id, counts **promotions** and
   computes a trajectory and tenure block — but only to feed **ranking signals**
   (`promotion_velocity`, `tenure_stability`, `job_change_recency`, `company_set`, `title_match`,
   `school_set`, `experience_fit`), never as pass/fail requirements.
6. **AI judgement** (F13, `sourcing-run-evaluation.ts`, `sourcing-judgement-blend.ts`). Plain-English
   ranking criteria are judged by OpenAI in batches of 25 profiles, blended with F7 signals
   (weights high/medium/low = 3/2/1; met/partly/not/not-enough-evidence = 1/0.5/0/0) into a 0–100
   score and a 1–3 tier.
7. **Review**. Results table, approve into Ready / reject / skip.

### The field catalog and its limits

- `packages/contracts/src/sourcing-field-catalog.ts`: **31** fields. Company fields exist only as
  `current_company` and `past_company` — there is **no "current or past" field**, and prompt v8 tells
  the agent to put companies in one or the other, "never both".
- `current_title` uses Crustdata's fuzzy `(.)` operator; company include filters match on company id.
- `packages/contracts/src/sourcing-search-spec.ts`: at most 40 filters, 12 ranking criteria, 25
  values per filter, 50 company ids per filter. Every filter value must pass `isCanonicalWireLiteral`:
  trimmed, NFC, no control characters, at most 200 code points, and **no `|`**.

### The chat agent's tools and budgets (main, prompt v8)

| Tool             | What it does                                                            | Per-turn cap        |
| ---------------- | ----------------------------------------------------------------------- | ------------------- |
| `resolve`        | Free Crustdata identify/autocomplete: named company, school, title, …   | shares the caps     |
| `preview_people` | One small **paid** `/person/search` on a draft spec: count + 5 samples  | 3                   |
| `explore_values` | Free autocomplete: a field's real vocabulary                            | shares the caps     |
| `find_companies` | One **paid** Company Search: turns a _kind_ of company into ≤ 25 rows   | 1                   |
| `web_search`     | OpenAI built-in web search for public events (accelerator batch, lists) | 2                   |
| All tools        |                                                                         | 8 calls, 25 queries |

`find_companies` returns at most 25 companies, sorted by **headcount descending** then company id
(`apps/workflows/src/lib/sourcing-chat-find-companies.ts`). Sorting by growth was proven possible in
the F11 probe but is not offered to the agent.

Timing: 120 s overall tool-loop deadline, a forced final round (`tool_choice: "none"`) when fewer than
45 s remain, 60 s per round, at most 4 tool rounds, a 180 s worker claim lease. Model:
`gpt-5.6-luna`, reasoning effort `low`, prompt `sourcing_chat_turn` v8.

### The current Sourcing tab UI

`apps/web/src/features/roles/components/sourcing/sourcing-screen.tsx`: a two-column row with the
**chat** (5 fr) beside the **strategy card** (7 fr) whose tabs are **Filters** and **Ranking**; below
it the approval/activation/run controls; below that the results table with columns Candidate,
Current role, Match, Tier, Reason, Growth trajectory, Tenure and Status, and filters for Company,
Tier and Score.

## 3. Why it has to change

These are structural, not model-quality, problems. A smarter model hides some of them and fixes
none of them (section 4.3 shows this).

1. **An OR across a named company and a class of companies cannot be a hard filter.** "Ramp or other
   high-growth startups" as a filter either restricts everyone to Ramp or needs every high-growth
   company listed up front.
2. **The agent cannot know the universe of companies.** `find_companies` returns 25 rows out of
   hundreds of thousands of matches — 352,544, 15,595 and 4,455 in the real turns below — sorted by
   size, so the list is effectively random. The right companies (the ones the candidates actually
   worked at) are almost never in it.
3. **"Worked at" means current or past.** The catalog forces a choice; `past_company` drops people
   who are at the company now unless they also held an earlier title there.
4. **Derived facts cannot be requirements.** Promotion count, time at a company across promotions,
   and "the company was growing while they were there" are not provider fields. Today they can only
   be ranking hints, so "must have been promoted" silently becomes "promoted people rank higher".
5. **One bad value discards the whole answer.** A single grounded company name containing `|`
   rejected an 11-lookup, 1.5-credit turn that had run for more than two minutes (section 4.3).
6. **Complex requests exceed the budget.** Successful complex turns on the stronger model used 10–12
   tool calls and 124–154 s — over the main limits of 8 calls and 120 s.
7. **Until this PR, failures were invisible.** Every rejection was stored as the same
   `sourcing_chat_output_invalid` with no reason and no record of what the model produced.

The owner's framing (2026-09-25): "if I ask for candidates from Ramp and other high growth startups,
it cannot filter for Ramp because then it filters out all companies that are not Ramp. It also cannot
add random high growth startups as filters because it doesn't know the universe of candidates that
exist. We need a better solution than hard filters."

### 3.1 Why Claude with the Crustdata MCP succeeded where the chat did not

The difference is the working method, not the data source — both use Crustdata.

- **Claude worked like a researcher with a spreadsheet.** It pulled hundreds of raw profiles and
  company records, did the hard parts in its own code (counting promotions from job history, checking
  headcount growth, joining people to companies), noticed when a number looked wrong (only 479 NYC
  SDRs), found the cause (whole-token title matching) and re-ran. About 15 provider calls, no time
  limit, results checked end to end.
- **The chat agent works like someone filling in a form.** Its only job is to fill a fixed menu of 31
  fields that later run as one search. It never sees the full result set while writing the filters,
  it has a small lookup budget and a two-minute deadline, every company it names must be confirmed by
  a lookup, and one invalid value rejects the whole answer.

### 3.2 Would a better model fix it?

Asked by the owner on 2026-09-25 and then tested (section 4.3). A stronger model can spend a lookup
budget more sensibly, produce a valid answer when forced to stop, and route "promoted once" to
ranking instead of trying to filter on it. It cannot add missing fields ("promoted once",
"high-growth", "current or past company"), cannot see more than 25 companies from `find_companies`,
cannot stop one invalid value from rejecting a whole answer, and a bigger model at higher effort is
slower and more expensive per message. The experiment confirmed this: fewer budget failures, still 1
and 0 results.

## 4. Evidence: real turns and exactly why they failed

All times UTC. All data from the owner's local disposable database. Credits are Crustdata credits
(`credits_used_milli / 1000`). OpenAI cost is not recorded for chat turns (the adapter reports
`costMinor: 0`).

### 4.1 Aggregate (observed, `app.ai_runs`, capability `sourcing_chat_turn`)

| Model / prompt           | Window                              | Runs | Succeeded | Failed `sourcing_chat_output_invalid` | Dead-lettered                     |
| ------------------------ | ----------------------------------- | ---- | --------- | ------------------------------------- | --------------------------------- |
| `gpt-5.6-luna`, v8, low  | 2026-09-24 03:55 → 2026-09-25 03:10 | 40   | 32        | 7                                     | 1 (AI run `provider_unavailable`) |
| `gpt-6-astra`, v10, high | 2026-09-25 05:04 → 05:28            | 5    | 4         | 1                                     | 0                                 |

The luna-era failures carry no reason: diagnostics did not exist yet. Their start times: 2026-09-24
03:55:23, 03:56:03, 04:45:04 and 07:07:16; 2026-09-25 01:30:11, 02:55:33 and 02:56:08; the
dead-letter was 2026-09-25 01:30:58. Failing runs took 5–44 s. The individual luna turn rows were
later removed from `app.sourcing_chat_turns` (their `ai_runs` rows remain); the per-turn details in
4.2 were captured during the session before that.

### 4.2 Luna era, 2026-09-25 (observed)

| Time     | Member message                                                                                                                                                        | Outcome                                                                             | Tool calls | Credits |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ---------- | ------- |
| 01:29:07 | im looking for software engineers from ramp, based in nyc                                                                                                             | succeeded                                                                           | 6          | 0.15    |
| 01:30:11 | rank highly someone who has been at the company for more than 1 year but less than 2 years and has been promoted once                                                 | **failed** `sourcing_chat_output_invalid`                                           | 0          | 0       |
| 01:30:24 | (same message, resent)                                                                                                                                                | succeeded                                                                           | 0          | 0       |
| 01:30:58 | i want them to be young                                                                                                                                               | **dead-lettered** (job `workflow_retries_exhausted`, AI run `provider_unavailable`) | 1          | 0       |
| 01:31:08 | (same message, resent)                                                                                                                                                | succeeded                                                                           | 1          | 0       |
| 02:28:22 | SDRs from ramp based in nyc                                                                                                                                           | succeeded                                                                           | 6          | 0.15    |
| 02:29:02 | add some ranking criteria based on the role brain                                                                                                                     | succeeded                                                                           | 1          | 0.15    |
| 02:30:07 | they should be at their current company for more than 1 year but less than 2 years                                                                                    | succeeded                                                                           | 1          | 0.03    |
| 02:55:33 | im looking for SDRs who have worked at ramp or other high growth startups based in nyc that have been at their current role for 1-2 years and have been promoted once | **failed** `sourcing_chat_output_invalid` (~28 s)                                   | 6          | 0.78    |
| 02:56:08 | (same message, resent)                                                                                                                                                | **failed** `sourcing_chat_output_invalid` (~34 s)                                   | 8          | 0.75    |

**Why the SDR request failed (analysis).** The exact check cannot be recovered — nothing recorded it.
What is known: the second attempt used exactly 8 tool calls, the per-turn cap, which forces a final
answer with no more lookups; the rejection can come from eight distinct checks (section 13.1). The
request needs everything section 3 lists as impossible. Asked step by step (the 02:28 → 02:30
sequence), each smaller change succeeded, which is consistent with "the combined request exceeds what
hard filters and the tool budget can express".

### 4.3 Experiment: stronger model, higher effort, doubled limits (observed, not merged)

On a local test branch the chat was switched to `gpt-6-astra` with reasoning effort `high`, and the
limits were raised (240 s loop, 90 s forced-final threshold, 120 s per round, 8 rounds, 16 calls, 50
queries, 5 previews, 2 `find_companies`, 4 web searches, 300 s lease). The failure-reason diagnostics
were also active. Prompt v10 = v8 with only the three cap sentences changed.

**SDR request**

| Time     | Message                         | Result                                                                                                                                                                  |
| -------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 05:04:58 | the full SDR request (as above) | succeeded in 23 s with a clarifying question: "Should 'based in NYC' mean the SDRs themselves are based there, or that the startups they've worked at are based there?" |
| 05:05:58 | the SDRs should be based there  | succeeded in 124 s, **12** tool calls, 0.78 credits; saved a search whose preview found **1** person                                                                    |

The saved search:

- `current_title` includes "Sales Development Representative", "Sales Development Representative
  (SDR)", "SDR" (fuzzy)
- `person_city` includes "New York"
- `past_company` includes Ramp (689494), Metal (809909), True Anomaly (780303)
- `current_role_tenure_months` between 12 and 24
- ranking: `promotion_velocity`, weight high

The agent's own reply and assumptions (verbatim excerpts): "For other startups, I used 10–500
employees, at least 30% annual headcount growth, and recorded seed or series funding; the retained
companies represent only a small slice of the broader company pool"; "The company lookup returned 25
of 352,544 size-and-growth matches; only Metal and True Anomaly in that slice had the funding
evidence used here"; "Prior experience includes earlier roles at a candidate's current employer, not
just former employers"; "I interpreted promoted once as at least one promotion, used promotion history
as a ranking proxy rather than a hard requirement, and the preview returned 1 match."

**Why only one person:** (1) "other high-growth startups" became Metal and True Anomaly (a space and
defence company) — a size-sorted 25-row slice of 352,544; (2) `past_company` excludes people who are
at Ramp now unless they held an earlier Ramp title — the single match qualified only because they had
an earlier business-development title at Ramp; (3) BDR titles were not included. The one match is the
same Ramp Senior SDR that the reference experiment (section 5) ranked first. Under main's limits this
turn (12 calls, 124 s) would have been cut off.

**Software-engineer request**

| Time     | Message                                                                                                                                                               | Result                                                                                                                                             |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 05:13:45 | im looking for software engineers who have worked at high growth startups based in nyc that have been at their current role for 1-2 years and have been promoted once | succeeded in 16 s with a clarifying question: "Should 'based in NYC' apply to the engineers, the high-growth startups they've worked at, or both?" |
| 05:14:55 | it should apply to the engineers                                                                                                                                      | **failed** after 137 s, **11** tool calls, **1.5** credits: `spec_schema_invalid issues=[filters.3.values.22: custom]`                             |
| 05:28:25 | it should apply to the engineers (resent)                                                                                                                             | succeeded in 154 s, **10** tool calls, 0.9 credits — but the saved search matches **0** people                                                     |

**Why 05:14:55 failed (exact, from the new diagnostics).** The rejected answer's 4th filter was
`past_company` with 25 company ids from `find_companies` and `values: null` (allowed: Provena fills
names from its own grounding). The 23rd id, Crustdata company **1257933**, has the LinkedIn name
**"Zerocoder | All top AI models in one place l AI Academy l AI Experts"**. Provena copied that name
into the filter; `isCanonicalWireLiteral` forbids `|`; the custom zod issue at `filters.3.values.22`
rejected the whole answer. Zerocoder is a UK (London) "AI academy" with 195 employees, IT services,
and $0 recorded funding — not a relevant high-growth startup either. The rejected reply also said
"Candidate previews returned errors, so the matching pool size and sample fit could not be verified"
and described its company list as "a 25-company slice of 15,595 matches using 1–200 employees, at
least 30% annual headcount growth and pre-seed–Series C funding". **This is a Provena bug**
independent of the model: grounded company names are never checked against the filter-value rules.
It is not fixed in this PR (section 13.3).

**Why 05:28:25 found nobody.** The saved search: `current_title` includes "Software Engineer",
"Software Developer", "Software Development Engineer"; `person_city` "New York";
`current_role_tenure_months` 12–24; `past_company` includes Osfin.ai, ClearQuote, Grapefruit
Health, Professional.me, Netoyed, Trio, QuickShift, REBEL, Aivar Innovations, HeHealth, Rowden,
Maxvolt Energy Industries Limited, Arab Therapy, Spendbase, Dragonfly, Retell, Anon, Kue, MindFi (YC
S21), Grace, Quortex, Offline, Maqsam, Drivio, Mana; ranking `promotion_velocity` high. The agent
itself reported: "Defining high-growth startups as 11–200 employees, at least 30% annual headcount
growth, and a latest funding round from pre-seed through Series C yielded 4,455 companies, but the
available 25-company slice produced zero candidate matches; removing only that employer restriction
returned 6,026". Its assumptions add that it used "companies' currently indexed size and growth rather
than their metrics during the candidate's employment" and that "exactly one promotion requires manual
verification".

**Conclusion.** A stronger model with a bigger budget stops the chat from running out of time, but
the results are 1 and 0 people, because the engine can only express the request as hard filters over
a company list it cannot know.

**Side evidence for later model decisions.** `gpt-6-astra` completed multi-round tool loops of 10–12
calls under `store: false` with reasoning items replayed (`include: ["reasoning.encrypted_content"]`),
which the OpenAI model page does not document; the canary (`pnpm local:sourcing:canary`) has still
never completed a run (its second live attempt completed one `gpt-6-sol` turn through a three-round
tool loop, then failed the next case; see the progress table). Both clarifying questions came back in 16–23 s; tool-using turns took 124–154 s.

## 5. Reference experiment: the same request through Claude and the Crustdata MCP

Observed 2026-09-25. Claude ran the SDR request directly against Crustdata through the Crustdata MCP
server (v1 `people_search_db`, `company_search_db`, `company_identify`), then did every check in
local code. Crustdata balance went from about 266 to about 207 credits (≈ 59 spent, including
mistakes and diagnostics). No AI model judged any candidate.

### 5.1 Steps, counts and credits

| #   | Step                                                                                                                                                                                                                                                                                                                                  | Result                                   | Credits |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- | ------- |
| 1   | Count: SDR/BDR abbreviation titles, within 25 mi of New York, current position started 2024-09-24 → 2025-09-24                                                                                                                                                                                                                        | 83                                       | 3       |
| 2   | Same without the date window                                                                                                                                                                                                                                                                                                          | 381                                      | 3       |
| 3   | Region substring "New York" with the date window, no exclusions                                                                                                                                                                                                                                                                       | 123                                      | 3       |
| 4   | Pull every abbreviation match (NYC radius or NYC region strings), no date window                                                                                                                                                                                                                                                      | 479 profiles                             | 15      |
| 5   | **Found a recall bug:** Crustdata's `[.]` matches whole tokens, so "Sales Development Rep" never matched "Representative". Counted the full titles ("Sales Development Representative", "Business Development Representative", "Sales Development Associate", "Sales Development Specialist") with the window 2024-09-01 → 2025-09-30 | 750                                      | 3       |
| 6   | Pulled those 750 with full work history (`compact: false`); 722 had past employers                                                                                                                                                                                                                                                    | 750 profiles                             | 23      |
| 7   | Pulled the 60 abbreviation matches not in the 750, by person id, with full history                                                                                                                                                                                                                                                    | 60 profiles                              | 3       |
| 8   | Merged                                                                                                                                                                                                                                                                                                                                | 810 people                               | —       |
| 9   | Location: NYC core only (see 5.2)                                                                                                                                                                                                                                                                                                     | 735                                      | —       |
| 10  | Current (latest-start) role is SDR-family                                                                                                                                                                                                                                                                                             | 650                                      | —       |
| 11  | Current role started 2024-09 → 2025-09 (12–24 months as of 2026-09)                                                                                                                                                                                                                                                                   | 616                                      | —       |
| 12  | Exactly one sales-track promotion (see 5.2)                                                                                                                                                                                                                                                                                           | 87 (38 promoted into their current role) | —       |
| 13  | Looked up all 386 distinct employers of those 87                                                                                                                                                                                                                                                                                      | 386 companies                            | 12      |
| 14  | Kept venture-backed private startups (see 5.2)                                                                                                                                                                                                                                                                                        | 58                                       | —       |
| 15  | Re-fetched the 58 with growth metrics                                                                                                                                                                                                                                                                                                 | 58                                       | 3       |
| 16  | Kept people with any employer (current or past) that is Ramp or grew ≥ 20% in headcount over 12 months                                                                                                                                                                                                                                | **20**                                   | —       |

### 5.2 Definitions used

- **NYC core:** regions "New York, New York, United States", "New York City Metropolitan Area",
  "Manhattan", the boroughs (Brooklyn, Queens, Queens County, Jamaica, Bronx, Staten Island), and
  Jersey City and Hoboken. Excluded: state-level "New York, United States", upstate (Buffalo,
  Rochester, Albany, …) and the wider New Jersey suburbs that a 25-mile radius pulls in.
- **SDR-family title:** matches "sales development", "SDR", "business development rep", "BDR";
  excludes manager, director, intern, lead, head, enablement, VP, chief, recruit, coach, trainer,
  trainee, candidate, bootcamp.
- **Current role:** the current position with the latest start date (Crustdata often lists the old and
  new titles of a promotion as two concurrent "current" positions).
- **Promotion (heuristic):** a consecutive pair of positions at the same company where both titles
  are sales-track and the new title scores higher. Seniority score: intern/trainee 0; base SDR/BDR 2;
  associate/junior/"I" −1; senior/Sr/"II" +1; "III"/principal +2; enterprise/strategic/majors/named
  +1; mid-market/commercial +0.5; account executive/account manager 5; manager/lead/head/director 6.
  Transitions out of an intern title do not count. A raw "any title change at the same company" count
  was far too noisy (distribution over the 616: 0 changes 272, 1 175, 2 85, 3 46, 4 18, 5 12, more
  than 5 8) — it counted things like "Economics TA → Study Group Facilitator".
- **Venture-backed private startup:** founded 2010 or later, no IPO date, not acquired, not a public
  company, at least $20M raised.
- **High-growth:** 12-month headcount growth ≥ 20% (today's snapshot). Ramp was kept by name although
  its own 12-month growth was only +4%.

### 5.3 Results (aggregate; the named list is not in the repository)

| Tier | Meaning                                                                      | People | Current employers (count)                                                                                     |
| ---- | ---------------------------------------------------------------------------- | ------ | ------------------------------------------------------------------------------------------------------------- |
| A    | Promoted into their current role at their current company                    | 7      | Rippling (2), Ramp, Cyera, EliseAI, Hyro, Daloopa                                                             |
| B    | Promoted once as an SDR or AE at an earlier company                          | 7      | Vanta (2), Chainguard, Dash0 (also ex-Temporal), Loop AI, Rippling, Adobe (via earlier Anrok and Materialize) |
| C    | Promoted once, but outside sales development (retail, account management, …) | 6      | Topline Pro (2), Tomo Mortgage, Eon.io, Unleash, Vitesse (via earlier Cato Networks)                          |

Tier A promotion paths, by role only: BDR → BDR II; SDR → Senior SDR (twice); BDR → Senior Enterprise
SDR; SDR → Senior SDR; business development → Senior SDR (Ramp); BDR → Senior Enterprise BDR; SDR →
Enterprise SDR. The Ramp person also had an earlier promotion as a recruiter at another company; under
a strict whole-career "promoted once" they would not qualify.

High-growth companies that qualified (12-month headcount growth, observed 2026-09-25):

| Company               | Growth | Company                       | Growth |
| --------------------- | ------ | ----------------------------- | ------ |
| Dash0                 | +291%  | Tomo Mortgage                 | +38%   |
| Temporal Technologies | +77%   | Hyro                          | +37%   |
| Eon.io                | +74%   | Topline Pro                   | +31%   |
| Loop AI               | +70%   | Chainguard                    | +31%   |
| Cyera                 | +64%   | Rippling                      | +28%   |
| EliseAI               | +63%   | Materialize                   | +25%   |
| Unleash               | +55%   | Daloopa                       | +25%   |
| Anrok                 | +54%   | Cato Networks                 | +24%   |
| Vanta                 | +43%   | Ramp (named, not high-growth) | +4%    |

Excluded by the startup definition, with Crustdata's status: Brex (acquired), Melio (acquired), Navan
(IPO 2025-10-30), Instacart (public), Amplitude (acquired/public), Sprout Social (public). Counting
Brex and Melio would have added one SDR from each.

### 5.4 Lessons that transfer to the implementation

- **Pull broad, check precisely.** Stage 1 must only use conditions that cannot drop a real match.
- **Most "AI filters" are facts.** Tenure, promotions and company growth were computed in code; no
  model call was needed. AI should be reserved for genuinely fuzzy criteria.
- **Company facts belong to companies.** 386 employer lookups served 87 people; a cache would serve
  every later search.
- **Crustdata quirks:** `[.]` is whole-token matching; the `fields` parameter silently dropped
  `past_employers`, `current_employers.company_id` and nested `employee_metrics.*` (use full records);
  a `current_employers.*` filter can match any concurrent current position; region strings vary
  widely; a 25-mile radius from New York includes suburban New Jersey; some company names carry
  taglines with `|`. The MCP used the v1 database search; Provena's adapter uses
  `POST /person/search` with different field paths, so every quirk must be re-verified there.
- **Coverage is thin for narrow pools.** Only about 800 NYC SDR/BDR profiles fell in the tenure
  window. Results will never be exhaustive.

## 6. Research: can we know a company's growth "while they worked there"?

Observed 2026-09-25 by pulling real records (about 9 credits).

| Data                                                                                                   | Source                                            | What exists                                                                                                                                             | Cost                                                  |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Snapshot: headcount now, growth over 1/3/6/12 months, last round type and date, IPO date, founded year | v1 `company_search_db`, v2 `company_search_db_v2` | Every company                                                                                                                                           | v2 ≈ 0.03 credits per company; v1 ≈ 3 credits per 100 |
| **Weekly headcount history** (`headcount.linkedin_headcount_timeseries`), plus by-function history     | v1 company enrich with `fields: ["headcount"]`    | Robinhood from 2021-06-28 (244 points), Anrok from 2021-09-27 (242), Daloopa from 2022-05-30 (224)                                                      | ≈ 2 credits per company (with funding)                |
| **Funding rounds with dates** (`funding_and_investment.funding_milestones_timeseries`)                 | same call                                         | Anrok: all 4 rounds back to seed (2021-06-14); Daloopa: all 6 back to seed (2019-01-01); Robinhood: the 10 most recent only (from Series F, 2020-07-13) | same call                                             |

Neither v1 nor v2 company **search** returns history; only enrichment does.

Headcount history examples (January values unless stated):

- **Robinhood:** 3,669 (Jul 2021) → 4,499 (Jan 2022) → **3,245 (Jan 2023, −28%)** → 3,380 → 3,789 →
  4,632 (Jan 2026) → 4,950 (Sep 2026). Someone at Robinhood during 2022 was at a shrinking company
  although Robinhood is growing today (12-month snapshot +11.7%). IPO 2021-07-29.
- **Anrok** (founded 2020): 9 (Sep 2021) → 15 → 31 → 41 → 73 → 132 (Jan 2026) → 180 (Sep 2026);
  Series C $55M on 2025-10-21; $109.3M raised; snapshot +54%.
- **Daloopa** (founded 2019): 185 (May 2022) → 162 (Jan 2023) → 294 → 402 → 481 (Jan 2026) → 543
  (Sep 2026).

**Conclusion.** "Growth while they worked there" is knowable for any stint overlapping roughly
mid-2021 onward, and funding stage at a date is knowable from dated rounds plus the IPO date. For
older stints there is no headcount history, so Provena falls back to today's figure for that stint
and labels it "measured today". History costs about 60× the snapshot per company, so it is fetched
lazily (only for employers that decide a candidate's pass/fail) and cached permanently, because
weekly history only grows.

Source pages: Crustdata [Company Enrichment API](https://crustdata.com/apis/company-enrichment)
(marketing claim of historical headcount; the API reference at `docs.crustdata.com` requires login, so
the facts above come from real responses).

## 7. Decisions the owner has made

| #                     | Question                                                             | Decision (2026-09-25)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1                    | Should "based in NYC" apply to candidates or employers?              | Candidates (answered in the chat).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D2                    | When the agent is unsure what the recruiter means, ask or assume?    | **Ask**, unless the answer is unknowable. For "high-growth now or while they worked there": default to "now" only if "while there" cannot be known — research (section 6) shows it can for recent stints, so the agent asks, and falls back to "now" per stint only where history does not exist, labelled.                                                                                                                                                                                                                                                                         |
| D3                    | Do internships count as "worked at"?                                 | **Yes.** Junior roles often have only internship experience.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| D4                    | Contractors?                                                         | Out of scope; do not special-case them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| D5                    | Near misses?                                                         | **Show them**, scored lower than matches.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| D6                    | The owner's own engine idea                                          | "Get the universe of candidates that match the title (or a related title), then check each against every condition, and keep going until the requested number." The owner's own concerns: it "might take a lot of time" and "will probably be really expensive or inefficient". **Adopted**, with one change that answers both concerns: factual conditions are checked in code (milliseconds, no model cost), company facts once per company and cached, AI only for fuzzy criteria on survivors, plus safe narrowing, early stopping and an estimate before spending (section 8). |
| D7                    | Model upgrade (`gpt-6-astra`, effort `high`) and doubled limits      | Tried as an experiment on a local branch. **Not merged.** Choose the model with an evaluation against the new agent's prompt.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| D8                    | What to merge now                                                    | Failure-reason diagnostics and this document only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| D9                    | UI                                                                   | Filters/Ranking tabs replaced by one **Checklist** card (section 11); proposed and reviewed by the owner.                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| D10 (S5a, 2026-09-28) | Find N more and a rescore: carry parent rows forward, or start over? | **Carry forward.** Both kinds of child run copy the parent's result rows (same person, snapshot and `candidacy_id`, decisions kept) before adding their own work, so the newest run in a lineage always holds the whole lineage and every per-run reader, review command and the Publish gate stays per-run.                                                                                                                                                                                                                                                                        |
| D11 (S5a, 2026-09-28) | A new run kind for a continuation/rescore, or reuse `crust_search`?  | **`lineage_kind` instead of a new `app.run_source` value.** `source` stays `crust_search` and a new `parent_run_id`/`lineage_kind` (`continuation \| rescore`) pair carries the distinction, so the one-active-run index and every `source = 'crust_search'` reader apply unchanged.                                                                                                                                                                                                                                                                                                |
| D12 (S5a, 2026-09-28) | Does a rescore need the current version approved, like Run does?     | **No -- review now, spend later.** A rescore pins the new, unapproved version and is reviewable immediately (its whole point is checking cheaply before a real, paid scan commits to the edit). Find N more does require the current approved version, like Run, since it is a paid continuation of the same search.                                                                                                                                                                                                                                                                |
| D13 (S5a, 2026-09-28) | Can a tuning edit save while a search is running?                    | **No.** `save_sourcing_checklist_tuning` refuses `run_active` before writing anything, because the edit's whole point is the rescore it can trigger, which must read a run that is not still writing rows.                                                                                                                                                                                                                                                                                                                                                                          |
| D14 (S6, 2026-09-28)  | When does a judged-version survivor get a Candidacy?                 | **After judging.** Code survivors of a version with any judgement criterion are stored as `awaiting_judgement` with no Candidacy and no evaluation; settle opens the Candidacy only for a final Match or Near-miss, re-running duplicate, suppression and open order at that moment. A row the judge hides becomes `filtered` and never has one (nothing can close a `surfaced` Candidacy, so opening it early would orphan it).                                                                                                                                                    |
| D15 (S6, 2026-09-28)  | Where may a judgement predicate appear?                              | **Only as a requirement's whole rule**, never inside `and`/`or`/`not`. Final bands then come from the stored per-requirement code closeness plus verdicts, with no evaluator re-run and no company-facts load in the judge worker.                                                                                                                                                                                                                                                                                                                                                  |
| D16 (S6, 2026-09-28)  | Do awaiting rows count toward a scan's N?                            | **Yes, as provisional Matches.** The final count can be lower after judging; the Run card and results say so and Find N more tops up.                                                                                                                                                                                                                                                                                                                                                                                                                                               |

Wording to confirm during P3: the original prompt said "promoted **once**"; the owner's later design
message said "promoted **at least once**". The reference experiment used exactly one. Under D2 the
agent should ask when this matters.

## 8. The new engine

### 8.1 Principles

1. **Recall first, precision second.** What goes to Crustdata must never drop a real match.
2. **Facts in code, judgement in AI.** Anything computable from the profile or company data is a code
   check. AI is used only for criteria no field answers, and only on candidates that passed
   everything else.
3. **Companies are checked once.** Company facts are cached and shared across searches and Roles.
4. **Definitions, not guesses.** "High-growth" is a stated, editable definition applied to whichever
   companies actually appear — never a guessed list.
5. **Explain every result.** Each candidate carries evidence for each rule.
6. **Stop when there is enough.** Scan in pages until the requested number of matches.

### 8.2 The four-stage funnel (stages 1-4 implemented; stage 4 by S6, PRO-305)

| Stage            | What happens                                                                                                                                            | Cost                                        |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| 1. Search pool   | Crustdata person search with only recall-safe conditions: related titles (from `explore_values`/`resolve`), location, and safe narrowing (8.4). Paged.  | Crustdata people search credits             |
| 2. Person facts  | Code evaluates tenure, promotions, past titles, schools, years of experience, "any employer is company X". The F7 scorer already derives most of these. | ≈ 0                                         |
| 3. Company facts | For each distinct employer: snapshot (cheap) always; history (expensive) only when it decides a pass/fail. Cached in Provena with a refresh policy.     | Company credits, falling as the cache fills |
| 4. AI judgement  | Fuzzy criteria only ("strong writer", "worked on payments infrastructure"), only for candidates who passed stages 2–3, in F13-style batches.            | OpenAI tokens, small                        |

### 8.3 The checklist (proposed replacement for the spec's filters/ranking)

The chat agent produces a checklist instead of provider filters:

- **Search pool** — the recall-safe conditions sent to Crustdata.
- **Requirements** — pass/fail rules checked by Provena. Rules can be combined with AND, OR and NOT,
  and employer rules take a quantifier: **any employer** (current or past, internships included per
  D3), **current employer**, or **past employer**. Each rule has a kind: person fact, company fact or
  AI judgement.
- **Preferences** — ranking criteria with weights high/medium/low (existing F7/F13 semantics).
- **Definitions** — named, editable terms used by rules, e.g. `high-growth = private, ≥ $20M raised, ≥
20% annual headcount growth, measured while they were there`.
- **Assumptions and answers** — what the agent assumed (labelled "assumed") and what the recruiter
  chose ("you chose"), shown on the rows they affect.

Example for the SDR request:

```text
Pool:  titles like SDR / BDR / Sales Development, NYC metro
Must:  ANY employer (current or past) is Ramp OR is high-growth
         high-growth = private, ≥$20M raised, ≥20% headcount growth a year   ← editable
Must:  12–24 months in current role
Must:  promoted at least once
Rank:  promotion speed, employer growth
```

### 8.4 Safe narrowing (implemented, S4, PRO-304)

A condition may be sent to Crustdata only if the provider version can never drop a candidate that
would pass Provena's exact check. Worked example with "time at the current **company**" (which, per
the F7 scorer, spans promotions):

- "At most 4 years at the company" ⇒ the current **role** started after Sep 2022 (a role cannot start
  before the company stint). **Safe**: send "current position start ≥ 2022-09".
- "At least 12 months at the company" does **not** imply "current role started before Sep 2025":
  someone who joined two years ago and was promoted three months ago has a new role start date.
  **Unsafe**: do not send it; check it in code.
- For "time in the current **role**" (the SDR request), the position start date is the exact field,
  so both bounds are safe.
- Named companies inside an OR are never sent: that is exactly what broke the SDR search.

**Owner decision (S4):** rather than the exact bound above, the shipped narrowing widens by the
requirement's own **allowance** instead of deriving a mathematically tight one. A `role_tenure_months`
requirement widens both its min and max by its allowance before becoming a `current_role_tenure_months`
pool bound; a `company_tenure_months` requirement widens only its max the same way (a promotion can
restart the role's own start date, so no safe min exists for it, matching the "unsafe" case above).
`deriveSafeNarrowing` (`packages/application/src/sourcing-safe-narrowing.ts`) walks only top-level and
`and`-group requirement rules — never `or`/`not`, where a decisive sibling can make the whole group pass
independently of the narrowed leaf — and intersects multiple contributions to the widest safe bound. This
is a deliberately generous superset of the evaluator's own near-miss threshold (half the tolerance), so
narrowing can never exclude someone the evaluator would still band Match or Near-miss, including a
person with concurrent current-employment entries. `compileSourcingSearch` refuses a checklist spec
whose stored derived filter no longer matches what `deriveSafeNarrowing` would produce for its current
requirements, and both the chat turn and the human-edit save path re-derive it before every persist.

### 8.5 Company facts store (implemented, S3, PRO-302)

- One row per Crustdata company id in `app.company_facts`: snapshot fields (headcount, growth
  1/3/6/12 m, funding stage and dates, IPO date, acquisition status, founded year) with an
  observation time, plus `app.company_headcount_history` (weekly points) and
  `app.company_funding_rounds` (dated rounds), both append-only.
- Snapshot refreshes when older than 30 days, on demand from a scan page rather than a schedule;
  history is fetched once (capped at 100 companies per run, 25 per page) and cached permanently --
  never re-fetched for the same company.
- `ensureCompanyFacts` (`packages/application/src/sourcing-company-facts.ts`) is the rule
  evaluation's own reader: it reserves, fetches in provider-sized batches and records whatever a
  run's rows still need before `evaluateSourcingChecklist` runs, so a page's employers are always
  fully fetched before their `employer_definition` requirements are scored.
- Only rows whose company facts can still change their band are looked up (S7, PRO-306, after the
  2026-09-29 canary): a page's rows are evaluated first with no company facts, and a row needs its
  employers looked up only when some requirement containing an `employer_definition` predicate is
  not already `pass` and counting every such requirement as `pass` would leave the row above
  Hidden (`selectRowsNeedingCompanyFacts`). With an `employer_growth` ranking, rows not Hidden
  without facts also get snapshots. History is planned from the deciding rows alone and may use only
  the budget left after reserving the people-search price of every further page the run could still
  claim (`companyHistoryReserveMilli`: `pageSize` x 30 milli-credits x the pages left up to the
  forty-page cap; twenty from PRO-315, ten before); snapshots keep the page's whole budget. Unfetched history falls back to today's
  snapshot growth, labelled `today`. `estimate_checklist` prices only the same rows.
- The store never holds person data.

### 8.6 When the agent asks (implemented backend, S4, PRO-304; UI not yet built)

The agent asks only when an answer changes who is found and cannot be observed from the data. It
asks everything in **one** message with tap-to-answer options and a preselected default, e.g.
"SF city or Bay Area? · High-growth now or while they were there? · 'Too long' = 3, 4 or 5 years?".
Everything else is assumed and labelled so the recruiter can change it after seeing results.
As shipped, a bundle is one to three questions, each two to four options with a `defaultOptionId`;
the model returns it only alongside a null spec, `runSourcingChatTurn` validates it against
`sourcingChatQuestionsSchema`, and `private.request_sourcing_chat_turn`'s 8-arg overload resolves a
CPL's answers against the Role's exact newest bundle server-side, composing `member_message` from the
stored prompt/label text so the browser can never spoof it. The CPL-facing tap-to-answer surface
itself (the Sourcing tab rendering a bundle and posting an answer) is a separate, not-yet-built slice.

### 8.7 The run loop

1. **Estimate before spending (implemented backend, S4, PRO-304; UI not yet built).** The agent's
   sixth tool, `estimate_checklist`, samples up to 100 people through the existing `preview_people`
   port (not the 300 this section originally sketched), evaluates them against the checklist's own
   Match/Near-miss bands, and reports the sample size, match/near-miss/total counts, the provider's
   own count relation, credits spent, and a bounded, most-frequent-employer-first company-facts
   estimate trimmed to a twelve-credit ceiling (an owner decision, so a request touching many distinct
   employers cannot balloon the estimate's own cost). The executor refuses (spending nothing) a
   redundant re-estimate whose compiled filters deep-equal a base version an earlier turn already
   estimated. The reply-facing estimate itself is a separate, not-yet-built Sourcing tab slice.
2. **Scan in pages.** Evaluate each page through stages 2–4; stop when the requested number of
   **matches** is reached, the pool is exhausted, or the run's credit cap is hit.
3. **Near misses are collected along the way** at no extra cost.
4. **Find more continues from where the scan stopped (implemented, S5a/S5b, PRO-303).** A continuation
   is eligible only when the parent is the Role's newest completed `crust_search` run in a checklist
   lineage, stopped `target_reached`/`credit_cap`/`page_cap` with a `more_available` cursor, and the
   current approved version still equals the parent's; the child bulk-carries every parent row and
   evaluation forward (same `candidacy_id`, a fresh `carried_from_result_id`, `match_rank` offset by
   +2,000,000, `provider_rank` by +1,000,000) before resuming `execute-sourcing-scan-v1` from the
   inherited cursor and pool date. A byte-different provider query refuses `pool_changed` rather than
   silently searching a different pool under the same lineage. The Sourcing tab's Run card offers Find N
   more with the same 25/50/100/200 selector and credit-cap dialog Run itself uses once the newest
   checklist run has completed and its own `findMore.available` reads true, or names why not otherwise.
5. **Editing a rule re-scores already-scanned people (implemented, S5a/S5b, PRO-303) in place at no
   Crustdata cost; only scanning further spends.** An allowance, preference-weight or definition edit
   through `saveSourcingChecklistTuning` requests a rescore of the Role's newest completed checklist run
   in the same transaction as the edit; the new `rescore-sourcing-run-v1` worker re-evaluates every
   carried row from its stored profile snapshot and the cached company facts alone (never
   `ensureCompanyFacts`), so `credits_used_milli` settles at zero. A rescore's pinned version is
   unapproved and reviewable immediately, unlike a continuation's, which requires the current approved
   version (owner decision, section 7). The Checklist card's inline allowance stepper and preference
   weight `Select` post through the same tuning action and report "Version N saved · re-checking scanned
   people" when a rescore was triggered; the Run card's own status line reports the rescore's own
   progress and settled counts.

## 9. Scoring

Proposed. Designed with the owner on 2026-09-25.

### 9.1 Closeness per requirement

Every requirement produces a closeness between 0 and 1 plus evidence.

| Rule type                             | Closeness                                                                                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Membership (named company, school, …) | 1 or 0 — there is no "almost worked at Palantir"                                                                                               |
| Numeric with a bound (tenure, growth) | 1 inside the bound; outside, `1 − distance / allowance`, floored at 0. Example: "≤ 48 months" with a 12-month allowance → 54 months scores 0.5 |
| OR                                    | the highest branch                                                                                                                             |
| AND inside a rule                     | the lowest part                                                                                                                                |
| Missing data                          | "unverified" — never counted as a pass                                                                                                         |

Each numeric rule shows its allowance on the checklist (e.g. ±12 months, ±10 growth points) and the
recruiter can change it.

### 9.2 Bands

- **Match** — every requirement is 1.
- **Near miss** — exactly one requirement is at least 0.5 and below 1, or exactly one is unverified;
  every other requirement is 1.
- **Hidden** — anything else.

Bands never interleave: a near miss is always listed below every match (D5). The run's stop
condition counts matches only.

### 9.3 Preference score within a band

_Status: implemented for AI-judged preferences by S6 (PRO-305), which reuses F13's blend over the row's stored signal scores plus its judgement verdicts._

`score = 100 × Σ(weight × fulfilment) / Σ weight`, weights high 3 / medium 2 / low 1 (the existing F7
convention), fulfilment 0–1 per preference. AI-judged preferences use F13's met/partly/not = 1/0.5/0
and are only evaluated for matches and near misses.

A near miss's displayed score is `preference score × closeness of its failing rule`, so "4 months
over" ranks above "11 months over".

### 9.4 Default preference curves used in the examples

- **Named-company experience:** full-time job 1.0; internship 0.6 (D3 makes internships count as
  requirements; as a preference they are discounted by default; for senior roles the Role Brain's
  seniority could lower that to 0.3 — open decision).
- **Employer growth strength** (best qualifying employer, growth while there when known): 20%/yr →
  0.5, 50%+/yr → 1.0, linear between; below 20% falls linearly to 0 at 0%.
- **Tenure sweet spot** (months at current company): 24–42 → 1.0; 12 → 0.5 rising linearly to 24;
  above 42 falling to 0.5 at 48, then to 0 at 60.

### 9.5 What the recruiter can change on a result

Each requirement's allowance; each preference's weight; "make this requirement a preference"; any
definition. Changes re-score already-scanned people immediately and at no Crustdata cost.

## 10. Worked examples

### 10.1 NYC SDRs — the request that failed

Request: "SDRs who have worked at Ramp or other high growth startups based in NYC that have been at
their current role for 1-2 years and have been promoted once."

| Wording                                      | Checklist                                                                                                                                 |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| SDRs                                         | Pool: SDR/BDR/sales-development titles, not managers (full words, not only abbreviations — see 5.4)                                       |
| based in NYC                                 | Pool: NYC metro (D1: candidates, not employers)                                                                                           |
| worked at Ramp or other high-growth startups | Requirement: **any employer** is Ramp **or** meets the high-growth definition (while there, where history exists)                         |
| current role 1–2 years                       | Requirement: 12–24 months in current **role**; safe to send both bounds as a position-start window                                        |
| promoted once                                | Requirement: promotion count — "once" vs "at least once" asked if unclear (section 7)                                                     |
| —                                            | Preferences (agent-proposed): promoted within sales development (high); promoted into the current role (medium); employer growth (medium) |

Expected behaviour against the reference data: with the reference experiment's rules (exactly one
promotion, counted by the sales-track heuristic in 5.2) the stages were ≈ 810 profiles → NYC core
735 → SDR now 650 → role tenure 616 → one promotion 87 → employer rule 20 matches. "At least once"
would admit more people at the promotion step; that variant was not measured. The preferences above
reproduce the reference experiment's tiers: tier A (promoted into the current role) ranks first,
then tier B, then tier C.
People at an employer that grew 15–20% would appear as near misses with a ±10-point allowance.
Brex/Melio employees fail the definition's "not acquired" part, which is categorical, so they are
hidden unless the recruiter edits the definition.

Compare: main produced errors; the stronger-model experiment produced 1 match.

### 10.2 SF software engineers — designed on 2026-09-25

Request: "find me software engineers in SF who have worked at robinhood, palantir, or other high
growth startups. They should have vested some equity at their current company but not stuck at the
same company for too long."

**Translation**

| Wording                       | Checklist                                                                                                                                         | Why                                                                                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| software engineers            | Pool: related titles (Software Engineer, Senior/Staff SWE, Backend, Frontend, Full-stack, Member of Technical Staff), managers excluded (assumed) | Titles vary; the vocabulary comes from `explore_values`                                                                                 |
| in SF                         | Pool: SF Bay Area — asked (SF city or Bay Area)                                                                                                   | D2                                                                                                                                      |
| worked at Robinhood, Palantir | Requirement: any employer, internships included, is the exact Robinhood (631432) or Palantir company id                                           | Checked per person; never shrinks the pool. Both are public now and would fail the high-growth definition, so they are included by name |
| other high-growth startups    | Definition applied to every employer in the pool, measured "while they were there" (asked)                                                        | Never a guessed list                                                                                                                    |
| vested some equity            | Requirement: ≥ 12 months at the current **company** (the usual 1-year cliff)                                                                      | Company tenure, because a promotion does not restart vesting                                                                            |
| not stuck too long            | Requirement: ≤ 48 months at the current company (the usual 4-year vest) — asked (3/4/5 years)                                                     | A guess, so asked                                                                                                                       |

**Safe narrowing:** send "current position started after Sep 2022" (implied by ≤ 4 years); do not
send the ≥ 12 months bound; never send the companies (section 8.4).

**Estimate (illustrative):** broad pool ~41,000 → after safe narrowing ~18,500 → sample pass rate 24%
→ to find 100, scan ~420 → about 13 credits for profiles plus about 5 for companies not yet cached; no
AI checks are needed because every rule is a fact.

**Run (illustrative):** scanned 420 of 18,500; companies checked 512 (301 already cached); employer
rule 160 → ≥ 12 months 116 → ≤ 4 years 100 matches; 23 near misses (15 at their company 4–5 years, 8
whose employer grew 15–20%).

**Scoring (illustrative candidates, real arithmetic).** Rules: must 1 = the employer rule (allowance
10 growth points); must 2 = ≥ 12 months at company (allowance 3 months); must 3 = ≤ 48 months
(allowance 12 months). Preferences: Robinhood/Palantir experience (high, 3), employer growth
(medium, 2), tenure sweet spot (low, 1); Σ weight = 6.

| Candidate | Profile                                                                                                        | Band                                          | Score  | Calculation                                            |
| --------- | -------------------------------------------------------------------------------------------------------------- | --------------------------------------------- | ------ | ------------------------------------------------------ |
| A         | Senior SWE at Ramp, 27 months; Robinhood full-time 2020–23; Ramp +35%/yr during the stint (illustrative)       | Match                                         | **92** | (3×1.0 + 2×0.75 + 1×1.0) / 6 = 5.5 / 6                 |
| B         | SWE II at Rippling, 20 months; Palantir intern 2019; Rippling +28% (measured today — no history for the stint) | Match                                         | **65** | (3×0.6 + 2×0.633 + 1×0.833) / 6 = 3.9 / 6              |
| C         | Staff engineer at Anrok, 37 months; Anrok grew ≈ 36 → 180 people over the stint (≈ 69%/yr, real history)       | Match                                         | **50** | (3×0 + 2×1.0 + 1×1.0) / 6 = 3 / 6                      |
| D         | SWE at Daloopa, 52 months; Daloopa 185 → 543 over the stint (≈ 28%/yr, real history)                           | Near miss (must 3 closeness 1 − 4/12 = 0.667) | **18** | preference (0 + 2×0.633 + 1×0.333) / 6 = 26.7; × 0.667 |
| E         | 72 months at the current company                                                                               | Hidden (must 3 closeness 0)                   | —      | —                                                      |

Observations the design must support:

- B (a Palantir internship) outranks C (three years at a very fast-growing startup) with these
  defaults. Lowering the named-company preference to medium gives A 90, B 66, C 60; valuing
  internships at 0.3 for a senior role gives B 50, level with C. The breakdown must be visible so a
  recruiter can see why and change it.
- B's growth is labelled "measured today" because the stint predates usable history.

### 10.3 Side by side

| Request                | Main (luna, hard filters)                     | Stronger model + limits (hard filters)               | Claude + MCP (broad pool, checks in code) |
| ---------------------- | --------------------------------------------- | ---------------------------------------------------- | ----------------------------------------- |
| NYC SDRs               | Failed twice (`sourcing_chat_output_invalid`) | 1 match                                              | 20 matches (7 tier A)                     |
| NYC software engineers | not tried                                     | Failed once (pipe in a company name), then 0 matches | not run                                   |

## 11. UI

Proposed and reviewed with the owner. User-visible copy must come from `apps/web/messages/en.json`
and follow `docs/COLOUR_SYSTEM.md`, `docs/TYPOGRAPHY.md` and `docs/LOCALIZATION.md`.

### 11.1 What changes

| Today                                                          | Proposed                                                                                                                                                                                  |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Strategy card with **Filters** and **Ranking** tabs            | One **Checklist** card with three always-visible sections: **Search pool** (sent to Crustdata), **Requirements** (checked by Provena, each with its allowance), **Preferences** (weights) |
| Clarifying questions as plain chat text                        | Tap-to-answer options with a preselected default; answers write into the checklist                                                                                                        |
| Assumptions only in the chat reply                             | Row labels: "assumed", "you chose", "safe narrowing", "definition"                                                                                                                        |
| Run card: batch size 100–500, Run                              | Estimate before (pool size, pass rate, credits); progress during; **Find N more** after                                                                                                   |
| Results columns Match, Tier, Reason, Growth trajectory, Tenure | **Score** and **Why** (evidence chips per rule); clicking the score shows the calculation                                                                                                 |
| Results filters Company, Tier, Score                           | **Matches** / **Near misses** tabs; Company and Score filters                                                                                                                             |
| —                                                              | After a run, each requirement shows how many people passed it (e.g. 160 → 116 → 100)                                                                                                      |

Unchanged: chat beside the strategy in the same 5/7 layout; approval of an exact version (now the
checklist version); approve/reject/skip on each result; the Company filter.

Why one card instead of tabs: a checklist is usually 6–10 rows; requirements decide who appears and
must not hide behind a tab; the per-rule pass counts make the card its own diagnosis ("which rule is
cutting people?"); every assumption is visible where it applies. Tabs may return for narrow screens.

### 11.2 Wireframes (text)

Chat, with one bundled question:

```text
┌ Chat ─────────────────────────────────────────┐
│ You: find me software engineers in SF who …   │
│ Agent: A few quick checks before I draft this │
│   Location            [Bay Area] [SF city]     │
│   High-growth measured [while there] [today]   │
│   "Too long"          [3 yrs] [4 yrs] [5 yrs]  │
│ Agent: Drafted the checklist. 24% of a        │
│        300-person sample passes.              │
└───────────────────────────────────────────────┘
```

Checklist card:

```text
┌ Checklist ────────────────────────── v3 · approved ┐
│ Search pool · sent to Crustdata          ~18,500   │
│   Software engineer titles, not managers  assumed  │
│   San Francisco Bay Area                  you chose│
│   Current role started after Sep 2022     safe     │
│ Requirements · checked by Provena         passed   │
│   Worked at Robinhood or Palantir, or a            │
│   high-growth startup while there   ±10 pts   160  │
│   12+ months at current company     ±3 mo     116  │
│   At most 4 years at current company ±12 mo   100  │
│ Preferences · ranking                     weight   │
│   Robinhood or Palantir experience        high     │
│   Employer growth strength                medium   │
│   2–3.5 years at current company          low      │
└────────────────────────────────────────────────────┘
```

Run card and results:

```text
Run complete · scanned 420 of 18,500 · 100 matches, 23 near misses · 18 credits  [Find 50 more]

[Matches 100] [Near misses 23]                                   Company · Score
Candidate A  Senior SWE · Ramp     92  Robinhood 2020–23 · 27 mo at Ramp · Ramp +35%/yr while there
Candidate B  SWE II · Rippling     65  Palantir intern 2019 · 20 mo at Rippling · growth measured today
Candidate D  SWE · Daloopa         18  4 mo over 4-year limit · Daloopa +28%/yr while there   (near miss)
```

Refining:

```text
You: make "too long" 3 years instead
Agent: Re-checked the 420 people already scanned: 74 still match, 0 credits.
       Scanning more to get back to 100…
```

## 12. Cost and speed model

Observed prices (2026-09-25):

| Item                                                      | Cost                                                                                                                                  |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Crustdata people search (DB)                              | 3 credits per 100 results; a 1-result call was charged 3                                                                              |
| Crustdata company search v1                               | 12 credits for 386 companies; 3 for 58; 3 for 1                                                                                       |
| Crustdata company search v2                               | 0.03 credits per company                                                                                                              |
| Crustdata company enrich with headcount + funding history | 2 credits per company                                                                                                                 |
| Crustdata identify / autocomplete                         | free                                                                                                                                  |
| OpenAI `gpt-6-astra`                                      | $10 input / $1 cached input / $12.5 cache writes / $50 output per million tokens; 1,050,000-token context; reasoning effort low → max |
| OpenAI `gpt-6-sol`                                        | $2 / $10 per million tokens (positioned for agentic workflows)                                                                        |
| OpenAI `gpt-6-luna`                                       | $0.10 / $0.50 per million tokens                                                                                                      |

Reference points:

- Reference experiment: ≈ 59 credits for 810 profiles, 386 + 58 company lookups, 20 matches, zero
  model tokens.
- Chat turns in section 4: 0.75–1.5 credits each plus unrecorded OpenAI cost.
- AI judgement on every candidate would dominate cost: roughly 1.2 million input tokens for 800
  profiles ≈ $12 on Astra or ≈ $0.12 on GPT-6 Luna. The design avoids it for factual rules.
- History for 500 employers would cost ≈ 1,000 credits if fetched naively, hence lazy fetching and a
  permanent cache.
- Large pools (tens of thousands) need safe narrowing, early stopping and a per-run credit cap.

Sources: [GPT-6 Astra model page](https://developers.openai.com/api/docs/models/gpt-6-astra),
[Introducing GPT-6 Sol and Luna](https://openai.com/index/introducing-gpt-6-sol-and-luna/),
[The New Stack on GPT-6 Sol and Luna](https://thenewstack.io/openai-gpt-6-sol-luna-release/).

## 13. What shipped with this plan and what was held back

### 13.1 Shipped in the same pull request: failure-reason diagnostics

A failed Sourcing chat turn now records which check rejected it.

| Reason                                | Where                                                                                                                                                                                                                                                  | Detail recorded              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `envelope_json_invalid`               | adapter — the model's final output is not JSON                                                                                                                                                                                                         | —                            |
| `envelope_schema_invalid`             | adapter — the output fails the turn's output schema                                                                                                                                                                                                    | zod issues as `path: code`   |
| `web_search_call_incomplete`          | adapter — a `web_search_call` did not complete                                                                                                                                                                                                         | —                            |
| `forced_final_returned_function_call` | adapter — the forced final round still returned a tool call                                                                                                                                                                                            | —                            |
| `spec_schema_invalid`                 | application — the spec fails `sourcingSearchSpecSchema`                                                                                                                                                                                                | zod issues as `path: code`   |
| `spec_company_ungrounded`             | application — a company id neither the base spec nor this turn's tools grounded                                                                                                                                                                        | the offending ids (up to 20) |
| `spec_regrounded_invalid`             | application — rewriting company names to their canonical grounded names breaks the schema (a `\|` in a grounded name surfaces here when the model wrote its own names; when it left names blank, as on 05:14:55, it surfaces as `spec_schema_invalid`) | zod issues                   |
| `spec_compile_failed`                 | application — `compileSourcingSearch` fails                                                                                                                                                                                                            | compiler code/path           |

- Detail goes to `app.ai_runs.error_detail` as plain text, e.g.
  `spec_schema_invalid issues=[filters.3.values.22: custom]`: at most 10 issues, 20 company ids and
  2,000 characters, and never the failing value itself.
- The rejected parsed answer (reply, spec, assumptions — never tool results or raw provider
  responses) goes to `app.ai_runs.output_json`, at most 20,000 bytes, for the four application-layer
  reasons; the adapter-layer reasons have no parsed answer to keep.
- The worker logs one `sourcing_chat_turn_failed` line with correlation id, job id, turn id, error
  code, reason, tool call count and elapsed milliseconds — no message, Brain or model text.
- Migration `20260925033256_sourcing_chat_failure_detail.sql` adds two optional trailing parameters
  to `private.fail_sourcing_chat_turn`; older five-argument callers keep working.
- Query:

```sql
select t.created_at, t.status, t.error_code, a.error_detail, t.tool_call_count, a.output_json
from app.sourcing_chat_turns t
join app.ai_runs a on a.id = t.ai_run_id
order by t.created_at desc
limit 20;
```

### 13.2 Held back (local test branch `feat/sourcing-chat-failure-diagnostics`, never pushed)

- `20260925032418_sourcing_chat_astra_model.sql`: prompt v9 on `gpt-6-astra`; adapter effort `high`.
- `20260925043130_sourcing_chat_widen_limits.sql`: prompt v10 (three cap sentences), 300 s lease,
  progress bound 16; code limits 240 s / 90 s / 120 s / 8 rounds / 16 calls / 50 queries / 5 previews
  / 2 `find_companies` / 4 web searches; Sourcing tab poll budget 90 → 150 ticks.
- Why held back: two real runs are not evidence for a model that costs $10/$50 per million tokens;
  the new engine rewrites the agent's job and prompt anyway; the right limits depend on the new
  design. The owner's local database has all three migrations applied; returning it to `main` needs a
  local reset, which deletes local test data.
- `scripts/local/sourcing-canary-core.ts` still assumes luna pricing on that branch.

### 13.3 Known bug, fixed by P0b (PRO-299)

Grounded company names from `find_companies` and `resolve` used to be copied into filter values
without checking `isCanonicalWireLiteral`, surfacing 2026-09-25 as a real turn (11 tool calls, 1.5
Crust credits, 137 s) rejected as `sourcing_chat_output_invalid` / `spec_schema_invalid` once
Crustdata company 1257933, named `"Zerocoder | All top AI models in one place l AI Academy l AI
Experts"`, was grounded and echoed back. P0b drops such a company at the tool boundary --
authoritatively in `packages/application/src/sourcing-chat-tools.ts`'s executor and again in both
`company-identify.ts` and `sourcing-chat-find-companies.ts` -- so the model never sees it and it
never enters `groundedCompanies`, and reports a `droppedCount` so the reply can say a company could
not be used. The name is never rewritten: `past_company`/`current_company` **exclude** filters
compile to `company_name not_in` on the exact name, so an edited name would silently stop excluding
that company. The new engine removes the need to put company names into provider filters at all.

## 14. Architecture and contract impact

| Surface                  | Current behaviour                                                    | Intended change                                                                                       | Compatibility or failure concern                                               |
| ------------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| Product/domain           | Spec of provider filters + ranking                                   | Checklist: pool, requirements (AND/OR/NOT, employer quantifiers), preferences, definitions            | Existing strategy versions must stay readable; decide migration or coexistence |
| Data/migrations          | `app.strategy_versions.filters_json`; run results with F7/F13 scores | Checklist storage; per-candidate rule evaluations and bands; company facts store (snapshot + history) | New tables need grants, RLS, pgTAP, backup classification, Prisma projection   |
| API/events               | `provena/sourcing-run.requested.v1`, one paid search per run         | Paged scan-until-N run; possibly per-page events                                                      | Idempotency per page; never double-spend a page; stop conditions durable       |
| UI/copy/accessibility    | Filters/Ranking tabs; tier/reason columns                            | Checklist card; quick answers; estimate; Matches/Near misses; Why chips                               | Keyboard, labels, colour-independent status, responsive layout                 |
| Providers/workflows      | One `/person/search`; company search inside chat                     | Paged person search; company snapshot/history fetch with cache                                        | Crustdata rate gate (`admit_crust_token_rate`), credit caps                    |
| Config/security/privacy  | Profiles normalized by allow-list                                    | Possibly more profiles scanned than stored                                                            | Decide whether non-matching profiles are stored (open decision)                |
| Operations/observability | Failure reasons (this PR)                                            | Per-run funnel counts and costs                                                                       | Budget alerts                                                                  |

### Invariants

- Nothing sent to Crustdata may drop a candidate that Provena's exact checks would pass.
- A near miss never ranks above a match.
- Every displayed pass/fail/near-miss carries evidence and, where applicable, "measured today".
- AI is never used for a condition that a field answers.
- Suppression, authorization and data-scope rules are unchanged (fail closed).

## 15. Delivery graph

Proposed. Each slice must be a coherent vertical slice with its own tests (`AGENTS.md`).

```text
P0 (this PR) ──► P1 ──► P2 ──► P3 ──► P4
                   └──► P0b (pipe-name fix, independent, can land any time)
```

| ID  | Outcome                                                                                                                                                             | Depends on | Status                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| P0  | Failure-reason diagnostics + this plan                                                                                                                              | —          | In review                                                                                                                                                                |
| P0b | Drop company names that violate filter-value rules at the tool boundary                                                                                             | —          | Shipped                                                                                                                                                                  |
| P1  | Checklist model with person-fact requirements (tenure, promotions, "any employer is X") evaluated in code after a broad pull; scan-until-N run; Matches/Near misses | P0         | Shipped (S1 backend+UI, S2 scan-until-N)                                                                                                                                 |
| P2  | Company facts store (snapshot, lazy history, cache) and company-fact requirements with editable definitions ("high-growth")                                         | P1         | Shipped (S3, PRO-302), including prompt v10 teaching the vocabulary and a first draft; no live turn has drafted one yet (corpus cases are provisional and hand-authored) |
| P3  | Chat agent writes the checklist; bundled questions; sample-based estimate; safe narrowing                                                                           | P2         | Shipped (S4, PRO-304: S4a backend, S4b Sourcing tab UI -- the bundle's tap-to-answer surface, the estimate's chat and Run-card display, and the credit-cap confirmation) |
| P4  | AI-judged requirements/preferences on survivors (reuse F13); model choice by evaluation                                                                             | P3         | Shipped (S6, PRO-305: S6a backend, S6b UI); model chosen by live evaluation in S7 (PRO-306): `gpt-6-sol` at medium effort                                                |

The UI changes land inside the slice whose behaviour they expose, not as a separate UI-only PR.

Find N more and rescore (S5a/S5b, PRO-303) do not fit this table's own P0-P4 outcomes -- they extend
the shipped P1/P2 scan and checklist rather than deliver a new one -- and are Shipped end to end
(S5a: the lineage columns, the continuation/rescore doors, `rescore-sourcing-run-v1`; S5b: the Run
card's Find N more form and lineage-aware status lines, and the Checklist card's inline allowance
stepper and preference weight `Select`).

## 16. Open decisions

| Decision                                       | Options / trade-off                                                                                                                                                                                                                | Needed by |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| Store non-matching profiles?                   | Settled (S1): a Hidden person is recorded with no Candidacy and no rank, and a snapshot referenced only by Hidden rows is redacted thirty days after its newest reference.                                                         | P1        |
| Default "high-growth" definition               | e.g. private, ≥ $20M raised, ≥ 20%/yr headcount growth; the agents in section 4 used 10–500 or 1–200 employees, ≥ 30%, seed–Series C                                                                                               | P2        |
| Default "now" vs "while there" when unanswered | D2 says ask; the default must still exist                                                                                                                                                                                          | P2        |
| Per-run credit cap and approval threshold      | Settled (S2, S4b, S7): a fixed 250-credit cap (100 from PRO-315 to PRO-320, 30 before) covering people and company spend together; a projection above it asks for confirmation before Run submits.                                 | P1        |
| Default allowances per rule type               | Settled (S1): a three-month floor and twelve-month ceiling for the two tenure predicates and years of experience, zero tolerance for promotion count; editable per requirement.                                                    | P1        |
| Internship weight in preferences by seniority  | 0.6 default, 0.3 for senior roles?                                                                                                                                                                                                 | P3        |
| "Promoted once" vs "at least once" default     | Exact vs minimum                                                                                                                                                                                                                   | P1        |
| Existing strategy versions                     | Settled (S1): kept. A legacy version keeps its Filters/Ranking tabs, its batch-size run and its table; only a new checklist draft changes the shape.                                                                               | P1        |
| Model for the new agent                        | Settled (S7, PRO-306, 2026-09-29): `gpt-6-sol` at medium effort. On the 34 live evaluation cases it passed 33 (97%) against 27 for `gpt-6-luna` and 28 for `gpt-6-astra`, at US$0.088 a turn (section 19); the owner confirmed it. | P3–P4     |
| Title-family recall check                      | How the agent verifies a title family is broad enough (e.g. sample + autocomplete)                                                                                                                                                 | P3        |
| Crustdata's first-ten employment entries       | Partly settled (S1): the normalizer records field truncation and collection loss within the first-ten limit, so a shortfall is visible; older stints beyond it are still not read.                                                 | P1        |

## 17. Risks

- **Crustdata coverage and freshness** — profiles lag; some pools are small (≈ 800 NYC SDR/BDRs in
  the window). Results are never exhaustive.
- **Heuristic promotion detection** — title ladders vary; sideways moves and re-titles can look like
  promotions. Show evidence; allow correction.
- **Cost of large pools** — mitigated by safe narrowing, early stopping, caps and the company cache.
- **History gaps** — no headcount history before ~2021; labelled "measured today".
- **Model and provider cost drift** — prices above are dated evidence.

## 18. Glossary

- **Pool** — the broad candidate set requested from Crustdata.
- **Requirement** — a pass/fail rule Provena checks.
- **Preference** — a weighted ranking criterion.
- **Closeness** — 0–1 measure of how nearly a requirement is met.
- **Allowance** — how far outside a numeric bound still counts as a near miss.
- **Match / Near miss / Hidden** — bands (section 9.2).
- **Safe narrowing** — a pool condition that can only drop non-matches.
- **Company tenure vs role tenure** — time at the company across promotions vs time in the current
  title.
- **Measured today** — a company fact taken from today's snapshot because no history covers the stint.

## 19. Validation evidence and progress log

| Scope                      | Evidence                                           | Result                            | Date       |
| -------------------------- | -------------------------------------------------- | --------------------------------- | ---------- |
| Failure-reason diagnostics | see the pull request's Validation section          | —                                 | 2026-09-25 |
| Reference experiment       | Crustdata MCP calls and local analysis (section 5) | 20 matches, ≈ 59 credits          | 2026-09-25 |
| History research           | Crustdata enrich/search responses (section 6)      | History from 2021–22; ≈ 9 credits | 2026-09-25 |

| Date       | Change or evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Next step                                                                                                                                                                      |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-09-25 | Plan drafted from the design session; diagnostics shipped alongside                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Create tracking tickets; resolve P1 decisions                                                                                                                                  |
| 2026-09-25 | P0b (PRO-299) shipped: company names failing filter-value rules are dropped at the tool boundary, never grounded, with a `droppedCount` reaching the model                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | P1 decisions remain open                                                                                                                                                       |
| 2026-09-25 | S1 (PRO-300) backend shipped: the closed requirement/allowance/rule contracts (section 8.3), the pure `evaluateSourcingChecklist` band producer (section 9), `persist_sourcing_run_chunk`'s Hidden/Match/Near-miss branching, the filtered-page band filter and run-wide counts, prompt v9's checklist-capable envelope with grounded employer requirements, and the filtered-snapshot redaction worker — pgTAP suite `167_sourcing_checklist_bands.test.sql`, four new chat evaluation corpus cases and a real-worker integration scenario (`exerciseChecklist`) are the evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | S1b: the Sourcing tab UI (Checklist card, Match/Near-miss tabs, Score/Why columns, requirement chip removal)                                                                   |
| 2026-09-26 | S1b (PRO-300) UI shipped: `sourcing-checklist.tsx` (Search pool / Requirements / Preferences, picked by `isSourcingChecklistSpec` in `sourcing-screen.tsx`) replaces the Filters/Ranking tabs for a checklist version; `sourcing-results.tsx` adds Matches/Near-misses tabs (`?resultsBand=`, server-resolved to `match` for a checklist run with no explicit choice) and Score/Why columns in place of Match/Tier/Reason, hiding the Tier filter the database also refuses alongside a band; a legacy run keeps its existing tabs and table exactly. `apps/web/e2e/sourcing-checklist.spec.ts` drives a real settled run whose fixture rows land in Match, Near-miss and Hidden, proving the tabs, Why chips, that a Hidden person opens no Candidacy, and that removing a requirement appends a version; `sourcing-strategy.spec.ts` gained one case proving a legacy version is unaffected. Fixed in the same change: `apps/workflows/testkit/sourcing-run-browser-fixture.ts` and its two e2e callers still asserted the real worker's persisted profile schema version as `3`, stale since S1a bumped the normalizer to schema `4` — every non-checklist sourcing browser test that settles a run through the real worker was failing closed on that mismatch before this fix                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | S2 (paging until N)                                                                                                                                                            |
| 2026-09-26 | S2 (PRO-301) shipped: a checklist version's request now requires `requestedMatchCount`/`creditCapMilli` and always writes the new `execute-sourcing-scan-v1` job/`sourcing-scan.requested.v1` event; a new `retries: 3` worker scans one provider page per Inngest step through `claim_sourcing_run_page` (claim/resume/stop-decision), `mark_sourcing_run_page_dispatched` and `settle_sourcing_run_page` (persisted counts derived in SQL from `app.sourcing_run_pages`), stopping on `target_reached`/`pool_exhausted`/`page_cap` (10)/`credit_cap` (30,000 milli default); `persist_sourcing_run_chunk` gained a cross-page duplicate skip and `run_duplicate_count`; `complete_sourcing_run`'s new 6-arg overload requires the stop reason and re-ranks the whole run over `eligibility <> 'filtered'`; `load_sourcing_workspace` reports scan progress and per-requirement pass counts. The Sourcing tab's Run card gained a "Matches to find" selector and scan progress/stop-reason copy; the Checklist card names each requirement's own pass count. Evidence: `176_sourcing_scan_pages.test.sql` (46 assertions; the full 137-file, 6561-assertion `pnpm db:test` suite stays green), `sourcing-run-scan.test.ts`, `execute-sourcing-scan.test.ts`, `sourcing-controls.test.tsx`, `sourcing-checklist.test.tsx`, `apps/web/e2e/sourcing-scan.spec.ts` (browser proof of the selector, progress line, stop-reason line and per-requirement pass counts)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | S3 (company-fact requirements), S4 (questions/estimates), S5 (re-score) and S6 (AI-judged requirements) remain planned                                                         |
| 2026-09-26 | S2 correctness fix: a rate-gate horizon overrun (five waits or a wait past ten minutes) now settles the scan `failed`/`provider_rate_limited` with `stop_reason = 'failed'` in its own worker step -- one direct `dead_letter_sourcing_scan(jobId, "provider_rate_limited")` call, no throw, no retry spent -- rather than exhausting three Inngest retries first and settling `workflow_retries_exhausted`. `private.dead_letter_sourcing_scan` gained an optional `p_failure_code` parameter (default `workflow_retries_exhausted`, validated against the closed sourcing-run failure-code set), threaded through `SourcingRunScanPort` and the repository. Evidence: `176_sourcing_scan_pages.test.sql`'s new 2-arg-door case, a repository test and a worker test proving one give-up step and no search call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | none; S2 is otherwise complete                                                                                                                                                 |
| 2026-09-26 | S3 (PRO-302) shipped: editable `company_class` definitions and the `employer_definition` predicate (section 8.3/8.5), the company-facts store (`app.company_facts`/`company_headcount_history`/`company_funding_rounds`, migration `20260927120000`), the pure `ensureCompanyFacts` planning/fetch use case and `growthWhileThere`/`growthToday` arithmetic, two new preference signals (`employer_growth`, `current_company_tenure_sweet_spot`), the `or`/`and` combinator fix (a decisive branch now wins over an unverified sibling), checklist evidence schema v2 with an in-place v1-to-v2 upgrade on read, the two real Crust adapters (`company-search-by-ids.ts`, `company-enrich.ts`), `execute-sourcing-scan-v1`'s wiring of `ensureCompanyFacts` between normalize and evaluate, and the Checklist card's Definitions section with its structured inline edit form. The Step 0 probe (2026-09-26, via the vendor's MCP wrapper, 2 real ids, 4.0 credits total) confirmed `/company/enrich`'s v2 field names and per-company billing. Evidence: `sourcing-checklist-evaluator.test.ts`'s worked-example goldens (A 92 / B 65 / C 50 / D near-miss 18 / E hidden, reproducing section 10.2 exactly), `sourcing-company-facts.test.ts` (18 tests), `sourcing-run-scan.test.ts`'s new company-facts wiring cases, `crust/company-search-by-ids.test.ts` and `company-enrich.test.ts`, and a real-worker integration scenario (`exerciseCompanyFacts`) proving the first scan records one snapshot and one history fetch, bands the row Match with `while_there` evidence, and a second run over the same employer spends zero further company-facts calls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | S4 (questions/estimates), S5 (re-score) and S6 (AI-judged requirements) remain planned                                                                                         |
| 2026-09-27 | S3 follow-up shipped: prompt v10 retires v9, teaching the model the `high-growth` default definition and the `employer_definition` predicate (three new provisional, hand-authored corpus cases -- no live turn has drafted one yet); migration `20260927140000` widens `claim_sourcing_run_page`'s credit-cap comparison to include `company_credits_used_milli` alongside the people-search total, and widens `load_sourcing_workspace`'s `latest_run_json` with that same figure so the Run card can show the people/company split. `apps/web/e2e/sourcing-checklist.spec.ts` gained the browser proof of the Definitions section itself (render, inline edit with a version-saved alert and a persisted new value, and a settled run's Why chip showing the growth figure and while-there/today label, at phone width and in dark mode) -- `scoreSourcingFixtureRows`/`settleQueuedSourcingRun` in `sourcing-fixture.ts` gained an optional in-memory `companyFacts` map, since the browser lane has no worker to run `ensureCompanyFacts`. That spec surfaced and fixed two real bugs: `DefinitionRow` discarded its own save's success alert by closing the edit form in the same render before the alert ever committed to the DOM (it now renders in the collapsed view too), and `readResultRow` refused a `checklist`-kind row with a null score even though `candidate_evaluations_kind_check` always allowed one for a version with no ranking criteria -- a checklist spec with only requirements reproduced this and reached "Results aren't available right now" for a valid Match row. Evidence: `176_sourcing_scan_pages.test.sql`'s new credit-cap-with-company-credits case, a `sourcing-run-repository.test.ts` regression case for the null-score fix, a `sourcing-checklist.test.tsx` regression case for the alert fix, a `sourcing-controls.test.tsx` case for the credits split copy, and the full 62-test `sourcing-*.spec.ts` browser suite passing in one `--workers=1` run                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | S4 (questions/estimates), S5 (re-score) and S6 (AI-judged requirements) remain planned                                                                                         |
| 2026-09-28 | S4 (PRO-304) backend shipped: bundled clarifying questions (`questions_json`/`answers_json` on `app.sourcing_chat_turns`, migration `20260928000000`), `private.request_sourcing_chat_turn`'s 8-arg overload resolving a Member's answers against the Role's exact newest question turn (composing `member_message` server-side, refusing `question_turn_stale`/`answers_invalid`), the widened claim (`answers_json`/`base_version_estimated`, `schema_version` 5) and 16-arg completion door (`p_questions`/`p_estimate` mutual exclusivity), the `estimating` progress label, `company_facts_claim_job` admitting a chat job for a snapshot fetch (never history, which needs a `sourcing_run_id`), and `load_sourcing_workspace`'s `latest_estimate_json`. Prompt v11 (migration `20260928010000`) retires v10 and teaches the model both. The agent's sixth tool, `estimate_checklist` (`packages/application/src/sourcing-chat-tools.ts`, `sourcing-chat-estimate.ts`), samples up to 100 profiles through the existing preview port, evaluates them against the checklist's own bands, and prices a bounded, most-frequent-employer-first company-facts slice trimmed to a 12-credit ceiling (owner decision). `deriveSafeNarrowing` (`sourcing-safe-narrowing.ts`, section 8.4) widens a `role_tenure_months`/`company_tenure_months` requirement's derived pool bound by its own allowance, walking only top-level/`and`-group rules; `compileSourcingSearch` refuses a stale derived filter (a version saved before S4, carrying none, compiles unnarrowed) and both the chat turn and the human-edit save path re-derive it before every persist. Evidence: pgTAP suite `177_sourcing_chat_questions_estimate.test.sql` (26 assertions; the full 138-file, 6590-assertion `pnpm db:test` suite stays green), `sourcing-safe-narrowing.test.ts` (15 tests, including a concurrent-current-position safety proof), `sourcing-chat-estimate.test.ts` (10 tests), and the full `application`/`contracts`/`database`/`integrations`/`testkit`/`workflows`/`web` package test suites (order of 10,000 tests total) passing. The Sourcing tab UI that lets a Member actually answer a bundle or see an estimate (S4b) is a separate slice. Four evaluation-corpus cases (provisional, hand-authored) and a real-worker `exerciseChatEstimate` integration scenario (401 employers, 300 dispatched, ≤ 12,000 milli, no re-estimate on an identical turn) close the backend; building that scenario found and fixed `ensureCompanyFacts` reserving more than 25 snapshot ids in one call.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | S4b (Sourcing tab UI for questions/estimate), S5 (re-score) and S6 (AI-judged requirements) remain planned                                                                     |
| 2026-09-28 | S4b (PRO-304) UI shipped over S4a's backend: a new `apps/web/src/components/ui/radio-group.tsx` base-nova primitive over `@base-ui/react/radio-group`; `sourcing-chat.tsx`'s `AgentBubble` renders a turn's `questions` as one fieldset/radio-group per question with the default preselected, interactive only on the Role's newest turn while no turn is active and the Role/Brain allow sending, posting the new `answerSourcingChatQuestionsAction` (a strict form action calling `requestSourcingChatTurn`'s answering overload); an answered bundle reads the next turn's own resolved `answers` read-only, and a superseded unanswered bundle disables itself and says why. A turn's kept `estimate` renders the ticket's own "~18,500 in pool · 24% of a 100-person sample pass · about 13 credits for 50 matches" line (an honest empty state at zero matches, plus a partial company-fact-coverage note), and the Run card shows the same figures re-projected through `projectSourcingChecklistScan` for the selected "Matches to find" count. `SourcingSearchChip`/`SourcingChipView` (`sourcing-search-compiler.ts`, `sourcing-view-model.ts`) widened with `origin`/`derived`, so a checklist pool chip now carries an Assumed/You-chose badge and `deriveSafeNarrowing`'s own chip carries a "Safe narrowing" badge with computed month text ("Current role started after Sep 2021") and no remove control. `runSourcingSearchAction` re-projects the selected count from `view.latestEstimate` before submitting and refuses a new `credit-cap-acknowledgement-required` code without an `acknowledgeCreditCap` field; Run opens a shadcn `Dialog` confirmation instead of submitting whenever that client-side re-projection would exceed the fixed 30-credit cap, and only the confirmed form posts the acknowledgement -- the cap itself never moves. Evidence: `sourcing-chat.test.tsx`/`sourcing-checklist.test.tsx`/`sourcing-controls.test.tsx` (new S4 cases plus every pre-existing case in those files), `sourcing-actions.test.ts` (the new answer action and the credit-cap acknowledgement branch, both against the real `requestSourcingChatTurn`/`projectSourcingChecklistScan`), `packages/application/test/sourcing-search-compiler.test.ts` and its `sourcing-search.vectors.json` golden fixture (additive `derived`/`origin` fields on every case), and the `sourcing-*.spec.ts` browser suite (68 passed in one `--workers=1` run) proving a real answered bundle's settled `origin: chosen` and Safe-narrowing rows, the estimate line in chat and on the Run card, and the credit-cap dialog opening/confirming/cancelling, at phone width and in dark mode. `pnpm check`'s `test` step hit the pre-existing, already-documented `publish-dialog.test.tsx` full-parallel-load timeout (21/21 pass alone); `sourcing-checklist.spec.ts`'s "bands a completed run..." case and its three phone/dark siblings fail with "No sourcing run exists yet for Role" on this local stack on both the S4a tip and this branch (confirmed via `git stash` bisection before writing any S4b code), so it predates this slice.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Evaluation corpus and `exerciseChatEstimate` (tracked since S4a); S5 (re-score) and S6 (AI-judged requirements) remain planned                                                 |
| 2026-09-28 | S5a/S5b (PRO-303) shipped end to end: lineage columns (`parent_run_id`/`lineage_kind`/`lineage_root_run_id`/`pool_as_of_date`/carried counts on `app.sourcing_runs`, `carried_from_result_id` on `app.sourcing_run_results`), the 13-arg `request_sourcing_run` continuation branch (bulk-carrying every parent row and evaluation forward), `save_sourcing_checklist_tuning`/`request_sourcing_checklist_rescore` and the worker-only claim/load/persist/complete rescore doors, and the `rescore-sourcing-run-v1` worker (S5a); the Run card's sibling "Find N more" form (the same match-count selector and credit-cap `Dialog` Run itself uses, gated on the newest checklist run's own `findMore.available`), lineage-aware status lines for a rescore ("Re-checked N people: M still match, K near-misses · 0 credits") and a completed continuation ("Found N more people scanned · M matches and K near-misses in all · stopped: …"), the Checklist card's inline allowance stepper (a new `number-field.tsx` base-nova primitive) and preference weight `Select`, and one `kind`-discriminated `saveSourcingChecklistTuningAction` that folds S3-2's own definition-edit action in (S5b). `approve/reject/skip_reviewed_candidate`'s `run_superseded` refusal (already database-level in S5a) is now named distinctly on the review screen too, with a link back to Sourcing. Building S5b's own browser proof found and fixed two real bugs neither S5a's pgTAP suite nor any component test had caught: `AllowanceEditor`/`WeightEditor` initially rendered their own `<form>` nested inside the Requirements/Preferences sections' pre-existing chip-removal `<form>`s -- invalid HTML that breaks React's own hydration and silently drops the Save click to a native, non-React form submission in a real browser (fixed by calling the `useActionState` dispatch directly with a hand-built `FormData` from a plain `<div>` instead); and `private.claim_sourcing_rescore`'s `pool_as_of_date date` column crossed `pg`'s default type parser as a `Date` object rather than a `YYYY-MM-DD` string, corrupting the rescore's own `asOfDateUtc` and silently mis-evaluating every requirement as unverified -- fixed in the fixture's own SQL with an explicit `::text` cast (`sourcing-fixture.ts`'s `settleSourcingRescore`), following the same fix S5a's own backend already needed for the ordinary scan-claim path. A third gap, found while building S5b, was fixed in S5a: `persist_sourcing_rescore_chunk` refused a null `matchScore` on a Match/Near-miss row, which a checklist spec with requirements but no ranking criteria legitimately produces -- the same case S1's `readResultRow` fix already tolerates on the ordinary results path; the door now persists it, and `178_sourcing_run_lineage.test.sql` covers a scoreless Match. Evidence: `sourcing-controls.test.tsx`/`sourcing-checklist.test.tsx`/`sourcing-actions.test.ts`/`sourcing-view-model.test.ts` (new S5b cases plus every pre-existing case in those files), a new `apps/web/src/components/ui/number-field.tsx`, and the new `apps/web/e2e/sourcing-lineage.spec.ts` (four cases: Find N more into a child run with combined results while an earlier Approve decision never re-enters the lineage tip's queue, a real allowance-stepper edit re-checking scanned people at zero cost, and phone-width/dark-mode variants with axe) passing in a `--workers=1` run together with the full pre-existing `sourcing-*.spec.ts` suite.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | S6 (AI-judged requirements) and S7 (live canary) remain planned                                                                                                                |
| 2026-09-28 | S6 (PRO-305) shipped: AI-judged checklist requirements and preferences on survivors (D14-D16). S6a: the `judgement` predicate (requirement whole-rule only), `pending_judgement` status, evidence v3, `awaiting_judgement` eligibility with `code_checklist_evidence_json`, checklist branches in the evaluation begin/settle/finalize doors, judge prompt v2 and chat prompt v12 (`gpt-6-sol`, medium), three provisional hand-authored corpus cases. S6b: AI-judged labels, verdict Why chips with the judge sentence, Scoring/Not judged/Not fully scored states, provisional-count Run card line, Retry scoring hidden for checklist runs, and the provider-free browser proof in `sourcing-checklist.spec.ts`. No live agent turn or judge call has run; a "N matches after AI checks (M before)" line is not built because the provisional count is not persisted after finalize.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 2026-09-28 | S7 (PRO-306) tooling shipped; the runs are pending. **A1 product fix:** company-facts spend on a scan page is now bounded to what the run's credit cap leaves. Migration `20261001000000` makes `claim_sourcing_run_page` also return `remaining_credit_milli` (the same arithmetic as its `credit_cap` stop, via `private.sourcing_scan_credit_projection`), and `ensureCompanyFacts` reserves each provider batch's worst case (30 milli-credits per snapshot id, 2,000 per history id) against it, trimming or stopping, so unfetched companies stay unverified instead of overshooting the cap (before, only the next page's claim compared the cap, so one page could spend about 50 credits on history alone). **Tooling:** the canary cohort is fifteen cases (the original eight plus the SF-engineers and NYC-SDRs reference flows: question bundle, answered turn with `estimate_checklist`, paged scan, cache-only rescore, and a judgement pass) with dependent-case state, an in-memory scan port that reproduces the SQL claim order, a local company-facts bundle, `schemaVersion` 5 and dated prices (150 credits and US$15 reserved; 147.15 credits and US$11.48 worst case); the local run search now forwards the provider page cursor; the recorder captures live tool rounds, keeps five adversarial cases verbatim, has budgets and `--model`/`--effort`/`--out`, and `pnpm local:ai:sourcing-chat:compare` scores runs. The fixture carries per-case `source` labels and data-only `expect` blocks and stays `provisional_hand_authored`. The latency report gained p95, a strategy-kind split, scan and rescore jobs and read timings; a new idle Playwright case covers a settled scan, a rescore and a judged run. ADR 0010 records the engine. **No live call was made:** the canary, the re-record and the comparison have not run, so the tables below are empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Owner approves, per run, the canary preview then execute, the fixture re-record and the luna/sol/astra comparison; fill the tables below; then set Status.                     |
| 2026-09-29 | S7 (PRO-306) first live canary attempt failed at `simple_turn` in 1.9 s with no tokens and no credits spent: OpenAI strict Structured Outputs rejected the chat prompt's output schema (`400 invalid_json_schema`, "Invalid schema for response_format"), and rejected `estimate_checklist`'s parameters for the same reason (`400 invalid_function_parameters`). **Cause:** `sourcingChecklistSpecJsonSchema`'s nullable `values` and `companyIds` arrays were written as `type: ["array", "null"]`, a form that mode rejects inside the recursive `checklistRulePredicate` definition (a leave-one-out probe isolated the two properties). The bug dates from prompt v9 (S1) and was carried by v10-v12, so no live checklist turn could have run; `main` (prompt v8) was never affected because this stack is unmerged. Free probes confirmed the other four tool schemas and the judge v2 schema are accepted. **Fix:** the checklist filter, ranking-criterion and predicate definitions now write those arrays as `anyOf: [array, null]` (the same instances validate; the zod schemas are unchanged), a contracts test walks `sourcingChecklistSpecJsonSchema` and `estimateChecklistToolJsonSchema` and fails on any nullable array written as a `type` array, and prompt v13 (migration `20261001010000`) retires v12 with a byte-identical template, the same model and effort, and the corrected schema (the schema-drift test now reads it). The failed attempt is kept verbatim in `docs/LOCAL_SOURCING_CANARY_EVIDENCE.json` and consumed `execute`'s one-shot guard, so `pnpm local:sourcing:canary -- continue --confirm-reviewed-s7-continuation <commit> workspace-owner workflows-openai-project` (A14's continuation shape) re-runs the full fifteen-case cohort under the same caps and reservation, writes `docs/LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json` (format `local-sourcing-canary-continuation-v1`, carrying `predecessorEvidence` with the first file's path and pinned SHA-256), and is blocked unless that first file is intact and records `failed` and no continuation file exists. **No live call was made for this change**; the continuation has not been run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Owner approves, per run, the canary `continue` (after reviewing its preview), the fixture re-record and the luna/sol/astra comparison; fill the tables below; then set Status. |
| 2026-09-29 | S7 (PRO-306) second live canary attempt (the `continue` phase) got past the schema and ran two cases before stopping. `simple_turn` completed in 24.4 s on 37,251 input and 1,208 output tokens (about US$0.087) over three model rounds with one `resolve` and four `explore_values` calls; it was marked not accepted only because it expected no tool, which prompts v12 and v13 make the wrong expectation (using the free lookups is correct). `vague_resolve` then failed as `invalid_output` (`sourcing_chat_output_invalid`) after 9.8 s and one `resolve` call, which stopped the cohort; the evidence kept only the coarse category, so the reason is unknown. No Crust credit was spent. Evidence: `docs/LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json` (SHA-256 `4a5e4e0e4aa8ef5f7c83b0d2b9609898ce7235379946880be5b61603f1e0fe98`), committed verbatim. **Tooling response:** every turn case now records `errorCode`, `failureReason`, up to ten `failureIssues` (`code` and schema `path`) and `ungroundedCompanyIdCount` (a count, never the ids), sanitized to closed vocabulary; a `sourcing_chat_output_invalid` turn is a recorded finding and the cohort continues, skipping only the cases that depend on it (`skipped`, `dependency_failed`, nothing dispatched); every other stop condition is unchanged; `simple_turn` and the two checklist turns accept the free lookups (`resolve`, `explore_values`) and still reject paid tools. Later retries use `attempt --confirm-reviewed-s7-attempt <N> <predecessor-sha256> <commit> workspace-owner workflows-openai-project` (N of 3 or more), which writes `docs/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json` (`local-sourcing-canary-attempt-v1`) and is pinned to the failed predecessor's hash: the continuation file for attempt 3, attempt N-1's file after that. **No live call was made for this change**; attempt 3 has not been run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Owner approves, per run, canary attempt 3 (after reviewing its preview), the fixture re-record and the luna/sol/astra comparison; fill the tables below; then set Status.      |
| 2026-09-29 | S7 (PRO-306) third live canary attempt (`attempt 3`, commit `49c7f43a9`) ran the whole cohort for the first time: 15 cases, about US$0.81 (the two rejected turns' usage was not recorded, so the true figure is slightly higher) and 32.93 Crust credits; SHA-256 `23d986f72d827248d0e035f237761e07f4a8956f904e380cf6cafd3a3e022027`, committed verbatim. **Worked:** `run_100_with_judgement` judged all 100 profiles in 47 s for US$0.20 and 3 credits; `nyc_sdr_turn` saved a checklist with an employer-definition requirement; `nyc_sdr_judgement` judged its 11 survivors; `simple_turn`, `vague_explore_values` and `vague_web_search` completed. **Findings and fixes.** (1) The NYC SDR scan found 3 matches, not 20: it stopped on `credit_cap` after one page, 26.93 of its 29.93 credits spent on company facts (bands 3 match, 8 near-miss, 89 hidden). `runSourcingScanPage` and `planCompanyHistoryNeeds` fetched facts and history for all 100 rows, including people already failing person-fact requirements, contrary to §6/§8.2, and A1's page budget let one page's history (about 2 credits per company) take the whole run cap. Company facts are now fetched only for rows whose `employer_definition` requirement can still change their band (`selectRowsNeedingCompanyFacts`: some such requirement is not already `pass`, and counting them all as `pass` would leave the row above Hidden; with an `employer_growth` ranking, also rows not Hidden without facts, snapshots only); the estimate prices only those rows; and history may use only the surplus left after reserving the people-search price (`pageSize x 30` milli-credits) of every further page up to the ten-page cap, while snapshots keep the page budget. Unfetched history still falls back to today's snapshot growth, labelled `today`. (2) `vague_resolve` ("people who used to work at Ramp") returned a checklist with an empty search pool: zod refuses it, the JSON schema had no `minItems`. The checklist `filters` array and the array branch of every nullable `values`/`companyIds` property now carry `minItems: 1`, and prompt v14 (migration `20261001020000`, v13's template plus one sentence) tells the model to ask one question rather than return an empty pool. (3) `sf_engineers_questions_turn` was rejected as `invalid_union` at the root after 8 tool calls: the union hid the rule that broke. A spec that claims `kind: "checklist"` is now judged by the checklist schema alone and the legacy branch otherwise, so the failure names the field; and because a strict-mode model will sometimes violate a `superRefine` rule JSON Schema cannot express, `runSourcingChatTurn` hands the tool-loop adapter a pure validator (the same schema, grounding, safe-narrowing and compile checks) and the adapter makes at most one bounded `tool_choice: none` repair request, with at least 20 s of the 120 s deadline left, listing the validator's messages; the application still validates the result and rejects a still-invalid answer, and a content-free `repairRoundUsed` flag reaches the run result, the turn telemetry and the canary. (4) Three tool-choice expectations predate S3 and S4 (`vague_find_companies` used only `explore_values`, a kind of company being a `company_class` definition now; `vague_preview_people` and `zero_result_repair` used free lookups). The canary now records `toolExpectationMet` per case and never fails a case or the run for it; `passed` needs every case to run without error or skip, inside its bounds and meeting its own outcome acceptance (a completed turn, at least 20 NYC and at least one SF match inside 30 credits, a zero-credit zero-call rescore, every judgement survivor judged). NYC is answered "today" (the reference method of §5.3) and SF "while there"; the per-turn request bound is 5 + 1 (reservation US$12.58 and 147.15 credits); a rejected turn reports the usage its responses carried; and `rehearse --cases <ids> --out <path>` runs named cases (plus their dependencies) on any clean commit under the same caps, with no one-shot guard, writing a scratch report outside `docs/`. **No live call was made for these changes**; attempt 4 has not been run. |
| 2026-09-29 | S7 (PRO-306) closed. Attempt 4 ran the fixed engine (13 of 15 accepted; SF 25 matches in 22.14 credits; NYC 9 matches at a 1.8% density, credit cap). `nyc_sdr_find_more` (a Find N more continuation with its own 30-credit cap, carrying the scan's rows and cache forward) joined the cohort (16 cases, 185 credits and US$15 reserved). Attempt 5 accepted 14 of 16: SF 26 matches in 23.34 credits, a zero-credit rescore, every judgement survivor judged; NYC's pool exhausted at 297 people with 3 matches, so Find more had nothing to continue -- a recall gap in the agent's title and location breadth, tracked as a follow-up. The evaluation fixture was re-recorded live on `gpt-6-sol` at medium (34 cases plus 5 adversarial ones kept verbatim; status `recorded`); its test replays every case exactly (tool rounds grouped by wire exchange) and asserts what each case proves. The luna/sol/astra comparison at medium passed 27, 33 and 28 of 34; the owner confirmed `gpt-6-sol`. Evidence: `docs/LOCAL_SOURCING_CANARY_ATTEMPT_4_EVIDENCE.json`, `docs/LOCAL_SOURCING_CANARY_ATTEMPT_5_EVIDENCE.json`, the fixture and the tables below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | None for S7. Follow-up: pool recall prompt tuning for role families and metro areas, then re-measure NYC.                                                                      |

### S7 evidence (five live canary attempts, the live fixture recording and the model comparison)

Only what the three attempts below measured is recorded. Each later table cell is filled from
the terminal report of an owner-approved run (see `docs/OPERATIONS_RUNBOOKS.md`). The canary's
evidence files are `docs/LOCAL_SOURCING_CANARY_EVIDENCE.json` (the failed first attempt of
2026-09-29, which measured nothing: it stopped before any model ran),
`docs/LOCAL_SOURCING_CANARY_CONTINUATION_EVIDENCE.json` (the second attempt, which completed
`simple_turn` and stopped at `vague_resolve`),
`docs/LOCAL_SOURCING_CANARY_ATTEMPT_3_EVIDENCE.json` (the third, the whole cohort, SHA-256
`23d986f72d827248d0e035f237761e07f4a8956f904e380cf6cafd3a3e022027`) and, once an owner-approved
`attempt` runs, `docs/LOCAL_SOURCING_CANARY_ATTEMPT_<N>_EVIDENCE.json`; all are metadata only.
The acceptance criteria are: the NYC SDR scan returns at least 20 matches inside the 30-credit run
cap, the SF engineers scan returns a non-empty result, the rescore makes no provider call and
spends no credit, and every scan stays within its cap. Attempt 3 met none of the three scan
criteria (NYC found 3; SF was skipped) and is not a measurement of the fixed engine.

Canary execution, attempt 3 (status `failed`; prompt v13, judge v2, both `gpt-6-sol` at medium
effort; Crust total 32.93 credits, OpenAI about US$0.81):

| Case                          | Latency | Rounds | Tokens (in / out) | Est. USD | Credits | Stop reason | Counts                                                                               |
| ----------------------------- | ------- | ------ | ----------------- | -------- | ------- | ----------- | ------------------------------------------------------------------------------------ |
| `simple_turn`                 | 33.8 s  | 3      | 33,316 / 1,319    | 0.080    | 0       | n/a         | completed; 8 free lookups                                                            |
| `vague_resolve`               | 13.0 s  | 2      | not recorded      | n/a      | 0       | n/a         | rejected: `spec_schema_invalid`, `too_small` at `filters`                            |
| `vague_explore_values`        | 14.7 s  | 2      | 24,426 / 610      | 0.055    | 0       | n/a         | completed                                                                            |
| `vague_find_companies`        | 28.2 s  | 3      | 37,251 / 1,364    | 0.088    | 0       | n/a         | completed; `find_companies` not used                                                 |
| `vague_web_search`            | 56.9 s  | 3      | 42,042 / 2,257    | 0.117    | 0       | n/a         | completed; `web_search` used                                                         |
| `vague_preview_people`        | 16.9 s  | 2      | 24,360 / 648      | 0.055    | 0       | n/a         | completed; `preview_people` not used                                                 |
| `zero_result_repair`          | 22.5 s  | 3      | 37,545 / 1,045    | 0.086    | 0       | n/a         | completed; `preview_people` not used                                                 |
| `run_100_with_judgement`      | 47.3 s  | 4      | 62,136 / 7,743    | 0.202    | 3       | n/a         | 100 judged: tier 1 x 3, tier 2 x 7, tier 3 x 90                                      |
| `sf_engineers_questions_turn` | 36.8 s  | 3      | not recorded      | n/a      | 0       | n/a         | rejected: `spec_schema_invalid`, `invalid_union` at the root                         |
| `sf_engineers_answered_turn`  | skipped | n/a    | n/a               | n/a      | n/a     | n/a         | skipped (dependency failed)                                                          |
| `sf_engineers_scan`           | skipped | n/a    | n/a               | n/a      | n/a     | n/a         | skipped (dependency failed)                                                          |
| `sf_engineers_rescore`        | skipped | n/a    | n/a               | n/a      | n/a     | n/a         | skipped (dependency failed)                                                          |
| `nyc_sdr_turn`                | 46.4 s  | 3      | 41,009 / 2,609    | 0.108    | 0       | n/a         | checklist saved, employer-definition requirement present                             |
| `nyc_sdr_scan`                | 59.0 s  | n/a    | n/a               | n/a      | 29.93   | credit_cap  | 1 page, 100 scanned: 3 match, 8 near-miss, 89 hidden; 26.93 credits on company facts |
| `nyc_sdr_judgement`           | 12.7 s  | 1      | 7,166 / 854       | 0.023    | 0       | n/a         | 11 survivors judged: tier 2 x 3, hidden x 8                                          |

Attempt 4 (commit `47ba97146`, 15 cases, US$1.10, 52.5 credits, SHA-256
`4be5f53a111d2a4eefb9fdcc4d9ec84f1d7a7e1e2824bd692b75fb8cce098b2f`) was the first run of the fixed
engine: 13 of 15 cases accepted. The SF scan reached its 25-match target in two pages for 22.14
credits (16.14 of them company facts) and its rescore re-checked 198 people with no provider call;
the repair round rescued three turns; `run_100_with_judgement` judged all 100 profiles. The NYC scan
stopped on its credit cap after five pages: 500 scanned, 9 matches, 29 near-misses, 27.36 credits
(12.36 company facts). At that 1.8% match density no single 30-credit run can reach 20, so attempt 5
added `nyc_sdr_find_more`, the product's own Find N more continuation with a fresh 30-credit cap.

Canary execution, attempt 5 (the final run; commit `f711873ac`, status `failed` on the NYC
criterion only; prompt v14 and judge v2, both `gpt-6-sol` at medium effort; 16 cases; OpenAI
about US$1.14, Crust 38.58 credits; SHA-256
`b1ae2ca002b3d365eca964cee3e0303197c07eaff4c6eb0e29120bb5eefa4f70`):

| Case                          | Latency | Rounds | Tokens (in / out) | Est. USD | Credits | Stop reason    | Outcome                                                                                                 |
| ----------------------------- | ------- | ------ | ----------------- | -------- | ------- | -------------- | ------------------------------------------------------------------------------------------------------- |
| `simple_turn`                 | 26.2 s  | 3      | 37,649 / 1,309    | 0.088    | 0       | n/a            | checklist saved; explore_values x6, resolve x1                                                          |
| `vague_resolve`               | 13.4 s  | 2      | 24,380 / 633      | 0.055    | 0       | n/a            | question bundle; resolve x1                                                                             |
| `vague_explore_values`        | 18.1 s  | 2      | 24,511 / 1,076    | 0.060    | 0       | n/a            | checklist saved; explore_values x2, resolve x1                                                          |
| `vague_find_companies`        | 25.0 s  | 3      | 36,844 / 1,589    | 0.090    | 0       | n/a            | checklist saved; explore_values x2                                                                      |
| `vague_web_search`            | 27.4 s  | 2      | 28,735 / 1,515    | 0.083    | 0       | n/a            | checklist saved; resolve x1, explore_values x1, web_search x1                                           |
| `vague_preview_people`        | 18.8 s  | 3      | 37,187 / 897      | 0.083    | 0       | n/a            | checklist saved; explore_values x4                                                                      |
| `zero_result_repair`          | 16.0 s  | 2      | 28,747 / 598      | 0.073    | 0       | n/a            | question bundle; resolve x1, explore_values x2, web_search x1                                           |
| `run_100_with_judgement`      | 26.3 s  | 4      | 62,136 / 7,594    | 0.200    | 3       | n/a            | 100 of 100 judged; tiers {1: 4, 2: 4, 3: 92}                                                            |
| `sf_engineers_questions_turn` | 52.4 s  | 4      | 48,436 / 3,307    | 0.130    | 0.09    | n/a            | checklist saved; repair round used; explore_values x5, resolve x2, find_companies x1 **(not accepted)** |
| `sf_engineers_answered_turn`  | 36.0 s  | 2      | 27,998 / 2,091    | 0.077    | 0       | n/a            | checklist saved                                                                                         |
| `sf_engineers_scan`           | 80.1 s  | n/a    | n/a               | n/a      | 23.34   | target_reached | 200 scanned, 2 pages: 26 match, 41 near-miss, 131 hidden; 17.34 credits on company facts                |
| `sf_engineers_rescore`        | 0.0 s   | n/a    | n/a               | n/a      | 0       | n/a            | 198 re-checked, 0 provider calls: 26 match, 42 near-miss                                                |
| `nyc_sdr_turn`                | 69.6 s  | 5      | 67,955 / 3,382    | 0.170    | 0       | n/a            | checklist saved after 1 question(s); resolve x2, explore_values x3                                      |
| `nyc_sdr_scan`                | 17.6 s  | n/a    | n/a               | n/a      | 12.15   | pool_exhausted | 297 scanned, 3 pages: 3 match, 11 near-miss, 283 hidden; 3.24 credits on company facts                  |
| `nyc_sdr_find_more`           | 0.0 s   | n/a    | n/a               | n/a      | 0       | pool_exhausted | not applicable (pool_exhausted): no cursor to continue **(not accepted)**                               |
| `nyc_sdr_judgement`           | 12.3 s  | 1      | 8,967 / 1,054     | 0.028    | 0       | n/a            | 14 of 14 judged; tiers {2: 3, hidden: 11}                                                               |

**Acceptance against the ticket.** Met: the SF engineers request returns a non-empty result inside
its cap (26 matches, 23.34 credits); every scan stays inside its 30-credit cap; the rescore makes no
provider call and spends nothing; every judgement survivor is judged; every chat turn completes.
Not met: **the NYC SDR request did not reach the reference's 20 matches** (9 in attempt 4, 3 in
attempt 5). The engine behaved as designed -- attempt 5's pool was exhausted after 297 people, so
Find more had no cursor to continue -- and the cause is recall in the agent's draft: a local
diagnostic turn (not recorded) showed the pool as five Sales Development Representative title
variants with no BDR / Business Development Representative / Sales Development Associate family,
and the five borough names as cities, where the reference experiment (section 5) used the whole
SDR/BDR family and NYC-metro region strings over about 810 people. The draft also chose exactly one
promotion and measured growth while there, both stricter than the reference. Follow-up: teach the
chat prompt role-family synonyms and metro-area breadth for the pool, then re-measure (tracked in
Linear). `sf_engineers_questions_turn` is marked not accepted only because it drafted a valid
checklist instead of asking the 1-3 questions its acceptance required; the evaluation rule adopted
the same day accepts either for an ambiguous request.

Attempt 5 also measured the Sourcing chat agent's own latency: turns took 13-70 s (median about
26 s), the two-turn NYC flow 70 s, and one diagnostic NYC turn outside the canary hit the 120 s turn
deadline and failed as `timeout`.

Model comparison at medium effort on the 34 live evaluation cases, 2026-09-29 (prompt v14, all
three runs through the real OpenAI and Crust adapters; `pnpm local:ai:sourcing-chat:compare --
--rescore-from-fixture` over the three run files). The `gpt-6-sol` run is the fixture recording
itself:

| Model         | Prompt row | Pass rate   | Latency p50 | Latency p95 | Cost per turn (USD) | Run total (USD) | Crust credits per turn | Notes                                                             |
| ------------- | ---------- | ----------- | ----------- | ----------- | ------------------- | --------------- | ---------------------- | ----------------------------------------------------------------- |
| `gpt-6-luna`  | v14        | 27/34 (79%) | 27.9 s      | 50.2 s      | 0.006               | 0.21            | 0.73                   | 4 kind misses, 3 tool misses                                      |
| `gpt-6-sol`   | v14        | 33/34 (97%) | 25.9 s      | 54.7 s      | 0.088               | 3.00            | 0.82                   | 1 tool miss: `sf_startup_answered_with_estimate` did not estimate |
| `gpt-6-astra` | v14        | 28/34 (82%) | 21.0 s      | 59.2 s      | 0.356               | 12.11           | 0.62                   | 6 kind misses                                                     |

Pass rate is the share of cases that completed through `runSourcingChatTurn` and met their own
data-only `expect` kind and tools. Cost uses the dated per-million-token prices in section 12.
Each case's `expect` was rewritten from its request text after the `gpt-6-sol` recording existed
(a request with no recall-safe pool condition, or one ambiguous in a way that changes who is
found, also accepts a question bundle; `tools` lists only what the request cannot be answered
without), so the table may slightly favour `gpt-6-sol`; the gap to the next model (six cases) is
larger than that risk. **Owner decision (2026-09-29): keep `gpt-6-sol` at medium effort.** No
prompt-row migration is needed.

## Appendix A. Interim improvements considered for the current engine

Before the redesign was chosen, these were proposed for the hard-filter engine, in order of impact.
They are superseded by the new engine but recorded for completeness:

1. Score employer growth after the run, as a ranking signal, instead of listing companies first.
2. Add a "current or past company" field (Crustdata supports it; the MCP experiment used
   `all_employers`).
3. Let `find_companies` sort by growth instead of size (proven possible in the F11 probe).
4. Assume "NYC" means the candidates instead of asking (superseded by D2: ask when unsure).
5. Drop company names that violate filter-value rules at the tool boundary (shipped: P0b, PRO-299).

## Appendix B. Chronology of the design session (2026-09-24/25)

1. Confirmed the Crustdata MCP server was available to Claude.
2. Ran the NYC SDR request through the MCP (section 5): 20 matches, ≈ 59 credits.
3. The owner reported the same request erroring in Provena. Local evidence showed
   `sourcing_chat_output_invalid` with no recorded reason (section 4.2).
4. Explained the structural difference between the two methods (section 3.1) and whether a better
   model would help (section 3.2).
5. On a local test branch, three agents implemented: failure-reason diagnostics; the switch to
   `gpt-6-astra` at high effort (the model id was confirmed on the OpenAI model page); and doubled
   time/lookup limits (after the owner asked for them). The model-switch agent refused a mid-task
   message raising the limits because it contradicted its original brief, treating it as a possible
   prompt injection, so a separate agent applied the limits from a fresh brief.
6. Restarted the local workflows server by touching `apps/workflows/next.config.ts` (the dev servers
   were started by another app, and killing one process could stop its siblings).
7. The owner re-ran both requests (section 4.3): SDR → 1 match; software engineers → the pipe-name
   failure, then 0 matches. The new diagnostics pinpointed the failure within minutes.
8. The owner proposed "universe first, then check each candidate" (D6); the four-stage funnel was
   designed from it.
9. Walked through the SF software-engineer example step by step, including a mockup of the flow.
10. The owner answered the open questions (D2–D5); growth history was researched (section 6); the
    scoring model was designed (section 9).
11. Designed the UI (section 11) replacing the Filters/Ranking tabs.
12. Decided to merge only the diagnostics and this document (D8); the test branch stays unmerged.
