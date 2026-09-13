# Sourcing quality: diagnosis and improvement plan

## Context

The String AI "Senior Software Engineer (NYC)" Strategy + Sourcing Run returned 99 scored
candidates, all Tier 3, max score 26.0 (Tier 2 needs 50). The user wants runs that surface
high-quality candidates who are _realistically movable_ (recently left, laid off, vested,
employer in trouble, etc.), the way a real recruiter would source. This plan diagnoses the
current pipeline from the local database and code, summarises what the market and Crustdata
offer, and lays out vertical slices to fix it.

Evidence sources: local DB (role `e3738b89-…`, strategy version `b3c7664c-…`, runs 1–4),
`packages/domain/src/strategy.ts`, `packages/contracts/src/strategy-crustdata.ts`,
`packages/application/src/strategy-crustdata-compiler.ts`, `packages/domain/src/sourcing-scoring.ts`,
`packages/application/src/sourcing-search-normalizer.ts`, prompt migrations
`20260907045029`, `20260908094853`, `20260910201641`, and
`docs/plans/a5-crustdata-sourcing/provider-findings.md`.

## Diagnosis (what actually happened)

### 1. Retrieval was an arbitrary slice of a 7.4M-person pool

- Stored Filters (schema v2) = ten OR'd `text/phrase` leaves on `any_title`
  (`experience.employment_details.title`, which includes **past** jobs). `hardConstraints: []`.
  No location, seniority, headcount, tenure, or exclusion node, although the Role Brain had a
  covered `location_rule` ("NYC area or willing to relocate") and four `anti_pattern` items.
- Crustdata reported `total_count = 7,400,151`. The frozen request sorts by
  `crustdata_person_id asc`, so the run took the 100 _oldest indexed_ profiles.
- Composition of the 99 scored: 76 founders/C-level/VP/Director, 7 lead/architect, **5 IC
  engineers**; 75 in India, **10 in the US**, 0 identifiable as NYC.
- Why the model did this: prompt v6/v7 says "Optimize for recall", "Few filters are not
  inherently safer", "Do not use Staff, Senior, Lead… alone", "Never promote a preference…
  into a mandatory restriction", "Do not emit seniority enums, funding filters, or a
  total-years-of-experience field". "Willing to relocate" turned the NYC rule into a
  preference, and management anti-patterns became penalties (prompt: "prefer a penalty for
  qualitative concerns").
- The schema cannot express what a recruiter would use: seniority level, years of
  experience, recently changed jobs, past-role end date, no current employment, employer
  status (shut down), open-to-work, profile recency, past-employer headcount, sorts, or a
  ranked/semantic query. Policy pins one Search per run, no pagination, no routes.

### 2. The scorer was starved of evidence

- Search projection requests 10 fields; the account's Search entitlement returns no role
  descriptions, summary, skills, honors, certifications (provider-findings.md). Snapshots
  mark them `not_requested`; no employment `description` exists in any of 598 snapshots.
- 1,331 of 1,485 criterion verdicts were `unknown`; median evidence coverage 0.08; 71/99 at
  ≤8%. The scoring contract keeps unknown criteria in the denominator, so sparse profiles
  cannot exceed ~30. Tier 2 was mathematically unreachable before the model was called.
- Penalties never fired: the four anti-pattern penalties were `unknown` for 82–95 of 99, so
  founders/CTOs took no hit. The one criterion that resolved
  (`broad_responsibility_environment`, keyed on `company_headcount`) rewarded founders of
  4-person companies.
- `nyc_area_or_relocation_fit` was `unknown` for 98/99: the scorer looked in
  `basic_profile.summary` instead of the populated `location.city/region/country`.
- The criteria themselves are mostly prose-only ("production software ownership",
  "end-to-end ownership", "hands-on independent IC judgment"): unresolvable from
  titles/dates/companies even in principle.

### 3. No notion of receptivity / timing exists anywhere

No tenure, vesting window, between-jobs, recently-left, employer distress, layoffs,
open-to-work, or profile-recency computation in schema, scoring, or UI. Raw
`startDate/endDate` per employment are stored but never used.

### 4. Secondary findings

- Run 1 quarantined 100/100 rows as `invalid_professional_profile` (uniform shape evidence)
  and burned 3 credits; run 2 sent a byte-identical request and ingested 97. Worth a
  regression test on the normalizer.
- Scoring cost reservation is ~6× actual (17.4 vs 2.9 USD for run 4).
- `feedback_events` = 0: the A5-13 feedback loop has no data yet.
- All 15 `strategy_criteria` rows have `source_role_brain_item_key = null`.

## Market and provider research (what is available)

### Crustdata (already integrated; API 2025-11-01)

Person search filterable fields we do not use: `recently_changed_jobs` (past role ended
≤90 days; filterable + sortable), `professional_network.open_to_cards` (contains
`CAREER_INTEREST` = LinkedIn Open-to-Work), `experience.employment_details.{current,past}.
seniority_level / function_category / start_date / end_date / years_at_company_raw /
company_status (active|deleted) / company_headcount_latest / company_type`,
`years_of_experience_raw`, `metadata.updated_at`, `education.schools.field_of_study`,
`dev_platform_profiles.*` (GitHub `is_hireable`, stars), operators `is_null`, `not_in`,
`has_all`, `all_of`; sorts on 24 fields; `explain: true`; `limit: 1` gives `total_count`
for 0.03 credits; semantic/hybrid `search.query` with `mode: "exact"` (filters define the
pool, query ranks, `fit` strong/possible/weak for top 200, 100-result window, 30 rpm).
Company dataset search: `headcount.growth_percent.{1m,3m,6m,12m}`, `funding.last_round_type`,
`funding.last_fundraise_date`, `revenue.acquisition_status`, 0.03 credits/result.
Company Enrich v2 (2 credits): funding rounds, headcount timeseries, hiring trend,
acquisition status, employee reviews, news. Person Enrich v2 (1 credit): summary, role
descriptions, skills, open_to_cards. Watcher API: discovery watches on person filters
(0.5 credits per new match, 24h cadence), entity watches for job changes.

### This account's actual entitlements (live `GET /account/endpoints`, 2026-09-11)

- `/person/search` enabled, 30 rpm, 0.03 cr/result. Returned at no extra cost but **not
  requested today**: per-employment `seniority_level`, `function_category`, `start_date`,
  `end_date`, `years_at_company_raw`, `company_status`, `company_type`,
  `company_headcount_latest`, `crustdata_company_id`, `location.raw`; `metadata.updated_at`;
  `fit`; `profile_ranking`; `basic_profile.normalized_title`. Not returned on Search:
  descriptions, summary, skills, honors, certifications, `open_to_cards`,
  `recently_changed_jobs`, `years_of_experience_raw`, `field_of_study`. All of those remain
  usable as **filters** at 0 credits.
- `/person/enrich` enabled, 15 rpm, 1 credit: returns summary, role descriptions, skills,
  honors, `profile_ranking`, GitHub (+1). `open_to_cards` and `recently_changed_jobs` are not
  returned anywhere, so they are retrieval-only signals; "recently left" must be derived from
  returned `end_date`/`start_date`.
- `/company/enrich` enabled 15 rpm 2 cr; `/company/search` enabled 30 rpm 0.03; batch
  endpoints disabled; Search `preview` mode not listed (use `limit: 1` + `total_count`).

### Recruiter heuristics backed by data

- Pin study of 4M+ job changes: engineer median tenure 15–17 months at VC-backed companies;
  29.6% leave within 12 months, 58.9% within 24; each hiring cohort's largest exodus happens
  at the **next funding round** (54% of Series-A hires who leave do so at Series B). Sourcing
  heuristic: when a company announces round N+1, target its round-N hiring class.
- 62% of VC companies vest over 4 years with a 1-year cliff → receptive windows at 12–18
  months (post-cliff) and ≥46 months (fully vested); "vest and bounce".
- Post-acquisition attrition is elevated (recruiting 26%; entry and exec roles hardest hit);
  acquired-startup employees churn more unless founders remain and the unit stays separate.
- RTO mandates (~14% higher turnover, concentrated in seniors), career/title stagnation
  (top-3 attrition predictor per MIT/Revelio), layoffs (Glassdoor drops persist a year),
  down rounds/underwater options, hiring freezes, manager departure.
- LinkedIn Open-to-Work: +35% InMail response; "Active Talent" (recent profile update).
- Layoff feeds: layoffs.fyi (free with attribution; Apify scrapers), WARNTracker/WARN data.
- Competitors (Juicebox "Likely to Switch", hireEZ availability signals, Glozo behavioural
  receptivity on tenure/activity, LinkedIn "Likelihood of interest") all rank on tenure,
  recent activity and company signals; none is deeply role-specific, which is our edge.

## Decisions taken with the user (2026-09-11)

- Budget: ~70 Crustdata credits per 100-candidate run (Search 3 + employer facts ~4 +
  Person Enrich top-60 = 60) plus ~$7–8 actual OpenAI.
- Scope: the full roadmap below, delivered as one epic in ordered PRs, each independently
  green. Re-run the String AI role after Phase 1 and after Phase 2 as the acceptance check.

## Target end state (what "vastly improved" means)

1. A Strategy retrieves a **defensible pool** (thousands, not millions): firm location, an
   IC occupational anchor on the _current_ title, hard exclusions for management/founder
   titles, seniority proxies; pool sizes are measured before spend and shown to the CPL.
2. A run executes **2–4 named routes** with recruiter intents ("core NYC ICs", "active
   movers", "recently left a competitor", "relocation-willing with NYC history",
   "distressed employers"), each with its own sort and budget, deduped across routes.
3. Every candidate carries a **receptivity score and signal chips** computed
   deterministically from dates, employer status, employer facts (funding rounds, headcount
   decline, acquisition), layoff events, open-to-work and profile recency, with transparent
   versioned weights. Ranking is a Fit × Receptivity quadrant.
4. **Fit scoring is fair to sparse evidence**: criteria declare what evidence can resolve
   them; unresolvable criteria leave the denominator; coverage floors gate tiers; the top-K
   are enriched (Person Enrich, optionally GitHub for thin engineering profiles) so prose
   and hands-on criteria get real evidence.
5. Everything stays inside the repo's contracts: durable fenced paid calls, IDs-only events,
   immutable prompts/policies, professional-only model input, suppression re-checks.

## Roadmap (ordered PRs; each names the slice it delivers)

Ticket numbering continues the A5 series. "Canary" = the existing preview/execute pattern in
`scripts/providers/a5-search-canary.ts` under `canary-and-activation.md` rules.

### Phase 1 — make the existing pipeline retrieve and score sensibly (fixes String AI)

**PR-1a (A5-16 Retrieval boundary)** — no schema change to Filters.

- Prompt **v8** for `strategy_generation` (new immutable row `a4000000-…-00000000000d`,
  targets Filters V2, seeded inactive, activated locally via `scripts/local/ai-prompts.ts`).
  Migration follows `20260908094853_seed_strategy_filters_v2_prompts.sql` (load v7 by id +
  hash, `replace()` sentences, append amendment, pin hashes). Exact replacements in the v6
  base text (`20260907045029_improve_strategy_filter_coverage.sql`):
  1. "Optimize for recall within genuine eligibility requirements…Do not optimize for the
     fewest output items or the most restrictive query." → a Run retrieves only the first
     few hundred of the pool in provider order, so a pool of millions is a retrieval
     failure; every route must carry the firm location boundary, a current-role
     occupational anchor and the exclusions the anti-patterns require; no unbounded route.
  2. "Few filters are not inherently safer or better." → add: nor are few firm constraints.
  3. "Do not use Staff, Senior, Lead… Seniority usually belongs in Criteria…" → express
     seniority via searchable proxies (current_title excludes for Founder/Co-Founder/CEO/
     CTO/Chief/VP/Director/Head of; tenure or headcount bounds the Brain states; level-
     bearing title families beside the plain family), and assess level in Criteria too.
  4. "Put genuine non-negotiable eligibility in hardConstraints…" → a covered
     `location_rule` is eligibility: `person_location` radius (grounded centre) or
     `person_region`/`person_city` set in hardConstraints; relocation permission adds one
     separate route with grounded ties to the area, it never removes the boundary.
  5. "Use current_title when current occupation matters. Use any_title when…" → for an IC
     role the anchor is `current_title`; `any_title` only inside a route that also
     constrains the present.
  6. Criteria: management/founder/executive anti-patterns become `current_title`/
     `headline` exclude leaves in hardConstraints linked to `hard_exclude` criteria;
     penalties only for what the schema cannot express.
  7. Replace the Canada example with the NYC senior-IC example (radius 50 km or NY/NJ/CT
     region set + management excludes + current_title families + relocation route).
  8. Append "## Retrieval boundary amendment (v8)" self-check. Agent prompt gets a matching
     **v4** amendment.
- `packages/application/src/strategy-generation.ts`: add `generatedLocationRuleIsBounded`
  beside `generatedAntiPatternsAreCovered` → warning `strategy_location_rule_uncovered`
  surfaced in the workspace (no new hard rejection, per AGENTS.md).
- Sort: `buildStrategyCrustdataSearchRequest` (`strategy-crustdata-compiler.ts:769`) emits
  `[{metadata.updated_at desc},{crustdata_person_id asc}]`; `sourcingCrustSearchTransport
RequestSchema.sorts` becomes a closed union; migration updates
  `private.sourcing_request_v1_is_valid` (`20260908180000_activate_sourcing_run_requests.sql:426`).
  Historical runs keep their frozen request.
- **Pool-size probe (Member action)**: `packages/application/src/strategy-pool-probe.ts`
  modelled on `strategy-indexed-preflight.ts`; closed request parser
  `packages/integrations/src/crust/pool-probe.ts` via `createCrustBoundedSearch` (template:
  `crust/candidate-import-lookup.ts`), `limit: 1`, keeps only `total_count`. Fence: reuse
  `app.sourcing_provider_attempts` with `work_kind='strategy_probe'`, `request_cardinality
1`, `max_credits_milli 30`; new `app.strategy_pool_probes` (strategy_version_id, route_id,
  filter_hash, request_hash, total_count, credits_used_milli, observed_at, expires_at 24h)
  - `private.admit_strategy_pool_probe` / `private.settle_strategy_pool_probe`. Internal
    route `apps/workflows/src/app/api/internal/strategy-pool-probe/route.ts`, web action
    `apps/web/src/features/roles/strategy/strategy-pool-probe-actions.ts`, "Estimate pool
    size" on `strategy-execution-panel.tsx` and the run panel (warn above 50,000 / below 50).
    Gate `A4_STRATEGY_POOL_PROBE_ENABLED=1` + Crust key. Policy constants in
    `packages/contracts/src/strategy-pool-probe.ts`.
- Tests: pgTAP `66_strategy_generation_prompt_v8.test.sql` (hashes, sentences, v6/v7
  unchanged), `65_strategy_pool_probe.test.sql`; application tests for the probe and the
  location warning; recall test extension in
  `packages/integrations/test/strategy/strategy-generation-recall.test.ts` (a synthetic
  NYC-IC cohort must exclude founders/CTOs and non-NYC profiles).
- Docs: AGENTS.md A4/A5 paragraphs (probe, sort), `canary-and-activation.md`.

**PR-1b (A5-17 Evidence that exists)** — no new paid calls.

- Projection V2 + snapshot schema v2: `packages/contracts/src/sourcing.ts` adds
  `sourcingProfessionalSearchProjectionV2` (V1 + `metadata.updated_at`, `profile_ranking`,
  `basic_profile.normalized_title`; employment sub-fields already arrive inside the
  requested groups), `sourcingEmploymentEvidenceV2Schema` (+ `seniorityLevel`,
  `functionCategory`, `yearsAtCompanyRaw`, `companyStatus`, `companyHeadcountRange`,
  `employmentType`, `isDefault`, `location`, `endDate` already present), snapshot v2 with
  `profileUpdatedAt`, `profileRanking`, `normalizedTitle`; readers accept `1 | 2`.
  Normalizer `sourcing-search-normalizer.ts` reads the new keys through the alias manifest.
  SQL: `private.sourcing_request_v2_is_valid`, record validator v2, ingestion writes
  `profile_schema_version` from the snapshot; new cost-policy row with
  `profile_schema_version=2`. Fixtures/harness updated (`packages/testkit/src/sourcing-
fixtures.ts`, `apps/workflows/testkit/sourcing-harness.ts`).
- Derived tenure fields in the evaluation input (`buildSourcingEvaluationInput`):
  `basic_profile.derived_current_tenure_months`, `derived_company_tenure_months`
  (month arithmetic on partial dates; shared helper with Phase 2 signals).
- Criteria evaluability, phase 1 (no Strategy schema change): deterministic classifier
  `packages/domain/src/strategy-criterion-evidence.ts` →
  `{ evidenceKinds, resolvableOnSearch }`, pinned per run in
  `app.strategy_criterion_evidence_profiles` at `private.request_sourcing_run` time. Fixture:
  the 15 String AI criteria (expect 4 resolvable on search, 11 prose).
- Scorer prompt **v3** (`a5080000-…-0003`): location criteria use `location.*`; seniority/
  tenure/size/IC criteria use `seniority_level`, `normalized_title`, dates,
  `years_at_company_raw`, headcount, `company_status`, derived tenure; criteria flagged
  `resolvableOnThisScope: false` must be `unknown` citing the unavailable field;
  founder/management penalties judged from titles and headcount.
- Scoring policy **v2** in `evaluateSourcingAssessment` (`sourcing-scoring.ts` ~803): a
  positive criterion that is not resolvable on this scope must be `unknown`, adds to
  `unresolvableWeight`, leaves the denominator; `evidenceCoverage = known / (denominator +
unresolvable)`; coverage floors Tier 1 ≥ 0.50, Tier 2 ≥ 0.35 else Tier 3 with
  `needsEnrichedEvidence`; denominator 0 → manual review. SQL mirror
  (`private.sourcing_candidate_evaluation_v2_validation`, versioned check replacing
  `candidate_evaluations_scoring_v1_check`, columns `needs_enriched_evidence`,
  `unresolvable_weight`, `criterion_evaluations.resolvable_on_scope`). Fixtures
  `unresolvable_excluded_from_denominator`, `coverage_floor_caps_tier` in testkit; tests in
  `packages/domain/test/sourcing-scoring.test.ts` and pgTAP `79_candidate_scoring_policy_v2`.
- Contract doc §C5 in `docs/plans/a5-crustdata-sourcing/implementation-contract.md`
  revised (see Phase 4 sentence); `provider-findings.md` gets a dated 2026-09-11 addendum
  from the live `/account/endpoints` read (do not edit the 09-07 observation).

**Phase 1 acceptance**: regenerate the String AI Strategy under v8 (expect hardConstraints
with NYC boundary + management excludes, `current_title` routes), probe shows a pool in the
low thousands, re-request a 100-row run; expect a majority of US IC engineers, Tier 1/2 > 0,
median coverage ≥ 0.35, founders penalised.

### Phase 2 — receptivity signals (A5-18)

- Domain `packages/domain/src/candidate-signals.ts` (BigInt/integer, basis points):
  `computeCandidateSignals({snapshot, employerFacts, companyEvents, retrievalFlags,
asOfDateUtc, roleTarget})` and `scoreCandidateReceptivity(signals, policy)`. Signals:
  `current_role_tenure_months`, `company_tenure_months` (merge consecutive same-company
  roles, gap ≤ 3 months), `post_cliff_window` (12–18), `fully_vested` (≥ 46), `pre_cliff`
  (< 12, negative), `recently_started` (< 6, negative), `between_jobs`, `recently_left`
  (≤ 90 d), `employer_status_deleted`, `title_stagnation_months` (≥ 36), `management_drift`,
  `founder_of_shutdown_company` (positive: returning to IC), `big_company_fully_vested`,
  `profile_updated_within_30d`, `open_to_work_retrieved`, and employer-fact signals from
  Phase 3 (`employer_acquired`, `employer_headcount_decline_6m`, `stale_funding` ≥ 24 mo,
  `employer_next_round_trigger`, `employer_layoff_event`). Unknown inputs → `unknown`,
  never absent; `signalCoverage` reported.
- Policy: `app.candidate_signal_policies` (immutable, one active; seed
  `candidate-signals-2026-09-xx-v1`: baseline 25; between_jobs +35, employer_status_deleted
  +25, layoff +20, open_to_work +20, acquired +15, headcount_decline +15,
  founder_of_shutdown +15, next_round_trigger +12, post_cliff +10, fully_vested +10,
  stale_funding +8, title_stagnation +8, profile_updated +5, big_company_vested +5,
  recently_left +5, pre_cliff −10, recently_started −25, management_drift −5; clamp 0–100).
  Mirror in `packages/contracts/src/candidate-signals.ts` with a pgTAP checksum equality.
- Persistence: `app.candidate_signal_evaluations` (unique `(sourcing_run_result_id,
signal_policy_id)`, immutable, RLS default-deny); worker computes in domain and settles via
  `private.settle_candidate_signal_evaluations(jsonb)`; input read
  `private.load_candidate_signal_inputs` chunked at 50. Worker step
  `compute-candidate-signals-{chunk}` in `execute-sourcing-run.ts` after surfacing.
- Ranking: `private.load_sourcing_run_results_page(..., p_sort 'fit'|'receptivity'|
'quadrant')`; quadrant groups Strong-fit/likely-to-move first; row JSON gains `signals`.
- UI (read-only half of Phase 5): chips, quadrant badge, sort links, run summary with pool
  size (`sourcing_search_receipts.total_count`) and median coverage. Components under
  `apps/web/src/features/roles/sourcing-results/` (`sourcing-receptivity-chips.tsx`,
  `sourcing-quadrant-badge.tsx`, `sourcing-results-summary.tsx`, `sourcing-results-sort.tsx`);
  copy in `apps/web/messages/en.json` `Product.Role.sourcing.surface.receptivity.*`,
  `quadrant.*`, `summary.*`, `sort.*`.
- Open-to-work / recently-changed-jobs retrieval probe (filter-only fields): one extra Search
  per flag with `crustdata_person_id in [accepted ids]` + flag filter, `fields:
[crustdata_person_id]`, fenced as `work_kind='signal_probe'`; ≤ 0.03 × matches. Gate
  `A5_SIGNAL_PROBE_ENABLED`; requires a free canary that `crustdata_person_id in` and the
  flag filters are accepted.
- Tests: `packages/domain/test/candidate-signals.test.ts` (cliff/vesting boundaries at
  11/12/18/19/45/46, precision handling, no floats, policy checksum), pgTAP
  `77_candidate_signals.test.sql`, web view/panel tests.

### Phase 3 — employer facts, layoff feed, richer sourcing (A5-19, A5-20)

**A5-19 Employer facts with cache.**

- Tables: `app.employer_facts` (keyed by Crust `provider_company_id`; headcount growth bp,
  funding rounds ≤ 20, last round, acquisition status, hiring trend, news titles only; never
  `employee_reviews`), `app.employer_fact_requests` (per run/generation/company, states
  incl. `skipped_cached`), `app.company_events` (layoff/shutdown/acquisition/hiring_freeze/
  rto; source layoffs_fyi/warn/member_csv; `source_record_hash` unique). Not
  `app.company_profile_facts` (that is client-company keyed).
- Endpoint `'company'` added to `sourcing_provider_attempts`, `sourcing_endpoint_call_gates`,
  `crust_token_rate_gate`, `private.lock_sourcing_endpoint_permit`,
  `private.admit_crust_token_rate` (15 rpm enrich / 30 rpm search).
- Two-tier lookup: primary `/company/search` with `crustdata_company_id in [...]` (~0.03 ×
  employers ≈ 3–4 credits); secondary Company Enrich v2 only for top-K employers missing
  funding/acquisition, capped 15/run (30 credits). 30-day cache in
  `private.list_sourcing_run_employers`. Adapter `packages/integrations/src/crust/company-
facts.ts`; use case `packages/application/src/employer-facts.ts`; worker steps
  `resolve-employer-facts-{chunk}` (≤ 15/step, sleep outside sensitive step) before signals.
  Gate `A5_EMPLOYER_FACTS_ENABLED`. Canary first: which fields Company Search returns.
- Layoff feed: phase A protected CSV import `private.import_company_events` + small
  Settings page (`apps/web/src/features/settings/company-events/`), layoffs.fyi attribution
  stored; phase B weekly `ingest-company-events-v1` cron with bounded fetch.
- Signals recomputed under a new policy version; run summary shows "employer facts loaded
  for N of M employers".

**A5-20 Filters V3 + compiler v3 + prompt v9 (vocabulary half).**

- Domain `packages/domain/src/strategy.ts`: `strategyFiltersSchemaVersionV3`, superset
  vocabulary normalizer (`normalizeLeafWithVocabulary`), new fields: seniority/function
  sets (current/past/any; compile to `or` of `=`), `current_company_status`, integer bounds
  (`past_company_headcount`, `years_of_experience`, `current_company_tenure_years`),
  `recency_months` leaves (`past_role_ended_within` → past.end_date ≥, `profile_updated_
within` → metadata.updated_at ≥), booleans (`recently_changed_jobs`, `open_to_work` →
  open_to_cards in [CAREER_INTEREST], `no_current_employment` → is_null), text
  `education_field_of_study` (all_words only). Conflict rule `strategy_filter_conflict`.
  Lossless `upgradeStrategyFiltersV2ToV3` through the existing compatibility review
  (`strategy-compatibility.ts`, zero warnings).
- Contracts: mapping manifest V3 (`crust-person-search-2025-11-01.strategy-filters-v3`),
  capability matrix V3 (`observed_not_entitled` for filter-only fields), wire schema
  variants (enum, person number, recency date, signal boolean, null check), golden vectors
  V3 (incl. "NYC senior IC", "recently left", "open to work", full coverage) and rejected
  vectors.
- Application: compiler `strategy-crustdata-compiler-v3`, `currentStrategyExecutionContract
→ (3, v3)`, capability context, generation/agent/expansion/feedback accept V3; OpenAI
  schemas V3 with hash-pinned prompt rows.
- Migration: `private.strategy_contract_pair_is_supported`, V3 leaf/filters validators,
  `strategy_versions` checks accept 3, `request_sourcing_run` / `sourcing_run_jobs_contract_
check` / `current_strategy_capability_context` / `strategy_prompt_mapping_contract_id`
  updated. pgTAP `80_strategy_filters_v3` and `81_strategy_filters_v3_prompts` (63 was
  already taken by the sending-day runtime suite).
- Prompt **v9** (targets V3): drops the "no seniority enums / years of experience" ban,
  names the V3 leaves and when to use them.
- Canary first: seniority/function vocabulary via free autocomplete; `metadata.updated_at`
  value format and the `is_null` current-employment path via `explain: true`.

### Phase 4 — two-stage fit scoring with Person Enrich (A5-21)

- Stage 1 = policy v2 scoring on search scope (Phase 1). Selection
  `private.select_sourcing_enrichment_candidates(run, K)` re-checks suppression, orders by
  quadrant then `score_bp × (5000 + receptivity_bp/2)`; K from `app.sourcing_enrichment_
policies` (default 60, 1,000 milli-credits/profile, ≤ 2 attempts).
- `app.sourcing_enrichment_work_items`; attempts on endpoint `'profile'` (gate exists,
  15 rpm), `work_kind='enrichment'`. Adapter `packages/integrations/src/crust/person-
enrich.ts` (one URL per call, explicit fields: summary, descriptions, skills, honors,
  profile_ranking; `redacted`/`not_found` terminal). Normalizer produces snapshot v2 with
  `evidence_scope='profile_enrich'`. Worker `enrich-sourcing-top-k-v1` (event
  `provena/sourcing-run.enrich.requested.v1` on the A5 lane; chunks of 15 with sleeps;
  recovery marks stale `calling` as unknown, never re-dispatches).
- Immutable-evaluation model: `candidate_evaluations` + `sourcing_evaluation_work_items`
  gain `evidence_stage`; unique keys become `(result, evidence_stage)`; split the composite
  FK pinning the snapshot; `sourcing_run_results.accepted_evaluation_id`; counts and
  completion revisions use the accepted evaluation (+ `enriched_count`); separate Stage-2
  scoring ceiling on `sourcing_run_jobs`.
- Optional GitHub enrichment (same Person Enrich call, `dev_platform_profiles` field, +1
  credit): requested only for Stage-2 candidates whose enriched LinkedIn profile is still
  thin (no summary and no role description longer than a sentence) and only when the Role
  Brain marks the role as engineering. Stored in the `profile_enrich` snapshot as
  `basic_profile.dev_platform` evidence: primary languages, total/max repo stars, repo
  count, recent push date, and the top repos' language/topics/description text (bounded,
  no usernames or handles reach the model). Scorer prompt v3 may cite it for skills and
  hands-on criteria; a missing GitHub profile is `unknown`, never negative. Policy pins
  `github_enrich_maximum_per_run` (default 30) and a separate reservation; gate
  `A5_GITHUB_ENRICH_ENABLED`. Canary first: which `dev_platform_profiles` sub-fields
  return and whether any carry identifying text.
- Manual "Enrich this candidate": `private.request_candidate_enrichment` (server-priced,
  one replacement, suppression re-check) + dialog/action in sourcing-results.
- Contract §C5 sentence "Do not optimize tiers by dropping unavailable criteria or
  enriching the whole batch." → Stage 1 scores everything on search scope with
  unresolvable criteria excluded (never silently dropped); Stage 2 enriches at most K
  policy-pinned Stage-1-ranked results; neither stage enriches the whole batch.
- Parallel commercial path: ask Crustdata to enable descriptions/summary/skills on Search.
  If granted, the gated projection suffix is appended automatically via discovery
  (`crust-capabilities.ts`) and Stage 2 finds nothing to enrich; record in
  `provider-findings.md`.

### Phase 5 — routes, ranked retrieval, company-first sourcing (A5-22 … A5-24)

**A5-22 Named routes with per-route sort, budget and probe.**

- `StrategyFiltersV3.routes` (1–4; `childId` of an `any` root, `intent`, `sort` ∈
  provider_id | recently_changed_jobs | profile_updated | role_started | company_tenure,
  `share` % summing to 100, each ≥ 10). Compiler emits `compiledRoutes` each =
  `and(child, …hardConstraints)` + sort wire. Default sort `profile_updated`.
- `sourcingRunPolicyV2` (`indexedSearchRequests: 4`, route limit ≥ 25); envelope schema
  `sourcingRunRoutesEnvelopeSchema` (Σ limit = batch; exclusions stored once and spliced
  per route before dispatch, hashed per attempt).
- Migration: `app.sourcing_run_routes` (immutable, `probe_total_count`); `route_ordinal` on
  `sourcing_provider_attempts`, `sourcing_search_receipts`, `sourcing_search_profile_
references` (rank unique per route; `(run, person)` unique = cross-route dedupe with
  reason `duplicate_across_routes`), replacement authorizations; reserve/mark/settle/load/
  ingest functions take `p_route_ordinal`; reconcile treats a refused route beside a
  succeeded one as `partially_completed`.
- Worker: route loop around the existing admission cycles; surfacing once after the last
  route; recovery per (run, generation, route). Web: per-route table on the run panel and
  route rendering on the strategy panel.
- Generation refinement loop: split `generate-and-persist-strategy` into
  `generate-strategy-candidate-{i}` → `probe-strategy-candidate-pools-{i}` (Phase 1 probe,
  per route) → regenerate at most twice with `poolEvidence` (counts + target range 50–50,000)
  in `ExactStrategyGenerationInput`; each model call its own `ai_runs` row within a 3×
  budget; gate `A4_STRATEGY_POOL_PROBE_ENABLED`. Prompt v9 routes half: 2–4 routes with
  intents and the pool-feedback instruction.

**A5-23 Ranked (semantic hybrid) route.** Route `kind: "ranked"` with a grounded `query`
(must-haves + title), request `{filters: and(child, hard), search: {query, mode: hybrid},
mode: exact, limit ≤ 100, no sorts}`; `fit` retained as `retrieval_fit` on receipt rows and
profile references (retrieval evidence, not profile evidence), shown on the panel and passed
to the scorer as `retrieval.fit`. Canary `--ranked` preview first; gate
`A5_RANKED_ROUTE_ENABLED`.

**A5-24 Company-first two-hop route.** Route `kind: "company_cohort"` with a provider-
neutral company query (name/domain set from Company Brain competitors, `headcount_growth_
percent` bound + window, `acquisition_status`, `last_fundraise_before_months`,
`headcount_total`, industry; `companyLimit ≤ 50`). Worker step `resolve-company-cohort-r{n}`
runs one fenced `/company/search` (endpoint `company_search`, ≤ 1.5 credits), freezes
`app.sourcing_run_route_cohorts`, then builds the person request with
`current.company_id in [...]` (or `past.company_id in` + `past_role_ended_within` for
"recently laid off at competitors"). Provider IDs never enter Strategy content. Reservation
formula becomes `batch × 30 + Σ companyLimit × 30`. Canary with `company/identify` +
`company/search limit 5` first.

### Continuous sourcing (after Phase 5, optional)

Crustdata discovery watch per approved Strategy route (0.5 credits/new person, 24 h cadence)
feeding a "fresh matches" inbox; entity watches on target companies for job changes. Design
only once routes exist; not part of this epic's acceptance.

## Parallel execution guide (for sub-agents)

Tickets are grouped into three lanes that touch disjoint code. Agents may work
concurrently within the rules below. Each PR must be independently green (`pnpm check`,
plus `pnpm check:foundation` when it adds migrations or workers, plus `pnpm test:e2e` when
it changes web UI) and must not depend on an unmerged sibling except where a dependency is
listed.

### Lanes and ownership

| Lane         | Tickets in order                                                                                                            | Code owned (do not edit from another lane)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Strategy** | PR-1a → A5-20 Filters v3 → A5-22 Routes → A5-23 Ranked route, A5-24 Company route (these two are independent of each other) | `packages/domain/src/strategy*.ts`, `packages/contracts/src/strategy*.ts`, `packages/application/src/strategy-*.ts`, `packages/integrations/src/strategy/**`, `packages/integrations/src/crust/pool-probe.ts`, `apps/workflows/src/inngest/generate-strategy*.ts`, `apps/workflows/src/app/api/internal/strategy-*/`, `apps/web/src/features/roles/strategy/**`, strategy prompt rows (`a4000000-…`), `supabase/tests/6x_strategy_*`                                                                                                                                                                                                                                        |
| **Scoring**  | PR-1b → A5-18 signals wiring → A5-21 Person Enrich (+ optional GitHub)                                                      | `packages/domain/src/sourcing-scoring.ts`, `packages/domain/src/candidate-signals.ts`, `packages/domain/src/strategy-criterion-evidence.ts`, `packages/contracts/src/sourcing*.ts`, `packages/contracts/src/candidate-signals.ts`, `packages/application/src/sourcing-*.ts`, `packages/integrations/src/sourcing/**`, `packages/integrations/src/crust/professional-search*.ts`, `packages/integrations/src/crust/person-enrich.ts`, `apps/workflows/src/inngest/evaluate-sourcing-result.ts`, `apps/workflows/src/inngest/enrich-sourcing-top-k.ts`, `apps/web/src/features/roles/sourcing-results/**`, scorer prompt rows (`a5080000-…`), `supabase/tests/7x_candidate_*` |
| **Data**     | A5-19 employer facts + layoff feed → signal policy v2 (employer signals) → GitHub enrichment canary                         | `packages/application/src/employer-facts.ts`, `packages/integrations/src/crust/company-facts.ts`, `apps/workflows/src/inngest/ingest-company-events.ts`, `apps/web/src/features/settings/company-events/**`, `app.employer_facts`, `app.employer_fact_requests`, `app.company_events`, `supabase/tests/78_employer_facts*`                                                                                                                                                                                                                                                                                                                                                  |

Shared files that more than one lane must touch (edit in small, rebased commits; the lane
listed first merges first):

- `apps/workflows/src/inngest/execute-sourcing-run.ts` — Scoring (signals step), Data
  (employer-facts step), Strategy (route loop). Add steps as separate named functions so
  the diffs do not overlap.
- `private.sourcing_request_*_is_valid` — Strategy (sorts, 1a) then Scoring (fields, 1b).
- `app.sourcing_provider_attempts` / `sourcing_endpoint_call_gates` / `crust_token_rate_gate`
  endpoint checks — Data adds `'company'`, Strategy adds `work_kind='strategy_probe'`,
  Scoring adds `work_kind='enrichment'`; each in its own migration.
- `app.sourcing_run_jobs` reservation columns — Scoring (stage-2 ceiling), Data (employer
  facts ceiling), Strategy (company-cohort ceiling).
- `apps/web/messages/en.json` — every lane adds keys under its own namespace only.
- `AGENTS.md` product boundary and `docs/plans/a5-crustdata-sourcing/*` — update in the PR
  that changes the behaviour described.

### Dependency graph (an arrow means "must be merged first")

```
PR-1a ──► A5-20 ──► A5-22 ──► A5-23
                        └───► A5-24
PR-1b ──► A5-18 ──► A5-21
A5-19 ──► A5-18 (employer-fact signals only; date-based signals do not wait)
PR-1a ──► A5-22 (per-route probe reuses the probe from 1a)
PR-1b ──► A5-21 (known-evidence denominator and evidence_stage keys)
A5-18 ──► A5-21 (top-K selection ranks by quadrant)
```

Everything not connected by an arrow may proceed concurrently. In particular PR-1a, PR-1b,
A5-19 and the domain half of A5-18 (pure TypeScript, fixtures only) can all start on day
one; A5-20 can start as soon as PR-1a's prompt v8 text is final, since v9 is derived from
it.

### Hard sequencing rules

1. **Prompt rows are a chain.** A new `app.ai_prompt_versions` row is seeded by loading the
   previous row by id and hash. Only one open PR per capability
   (`strategy_generation`, `strategy_agent_response`, `candidate_scoring`) at a time.
2. **Migrations are timestamp-ordered.** Before creating a migration, take the next
   timestamp from the shared sequence in this document's "Migration ledger" and record
   it there in the same PR; rebase if a lower timestamp merges later. Never renumber a
   merged migration.
3. **Policy rows are immutable.** A change to weights, thresholds or cost pins is a new
   versioned row, never an update. Lanes must not activate each other's rows.
4. **One evaluation per result stays true until A5-21.** Do not add `evidence_stage` or
   relax `candidate_evaluations_result_key` in any earlier ticket.
5. **Gates are per capability and default off.** Each new paid path gets its own exact-`1`
   gate (`A4_STRATEGY_POOL_PROBE_ENABLED`, `A5_SIGNAL_PROBE_ENABLED`,
   `A5_EMPLOYER_FACTS_ENABLED`, `A5_GITHUB_ENRICH_ENABLED`, `A5_RANKED_ROUTE_ENABLED`) and a
   preview-mode canary before enablement. No ticket enables a gate in a shared environment.
6. **Local database is shared per checkout.** Parallel agents must use separate git
   worktrees with their own Supabase project ports, or serialize `pnpm check:foundation`,
   `pnpm test:integration` and `pnpm db:reset`. Stop only processes you started.
7. **Acceptance runs against String AI are sequential.** Only one agent re-generates the
   Strategy or re-requests a run at a time; record the run id and outcome in the
   acceptance log below.

### Migration ledger (append in the PR that claims the timestamp)

| Timestamp                                                                                                                                                                                                                                                         | Ticket                            | Objects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20260911120000_seed_strategy_retrieval_boundary_prompts.sql`, `20260911120100_strategy_pool_probe_and_retrieval_sort.sql`                                                                                                                                        | PR-1a                             | prompt v8 + agent v4 rows and V2 mapping; `sorts` union in `sourcing_request_v1_is_valid`, `strategy_pool_probes`, `strategy_probe` attempts, probe basis/admit/settle, location-coverage read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20260911150000_sourcing_profile_evidence_v2.sql`, `20260911151000_candidate_scoring_policy_v2.sql`                                                                                                                                                               | PR-1b                             | `sourcing_request_v2_is_valid`, snapshot record v2, Run pin/projection patches; `strategy_criterion_evidence_profiles`, classifier and tenure mirrors, scoring policy v2 columns/check, cost policy v3, scorer prompt v3                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20260911140000_employer_facts_and_company_events.sql`                                                                                                                                                                                                            | A5-19                             | `employer_facts`, `employer_fact_requests`, `company_events`, `'company'` endpoint and `employer_facts` work kind, Run employer-facts ceiling, register/admit/settle, `list_sourcing_run_employers`, summary read, `import_company_events`, `ingest_company_events`, `load_company_events`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `20260911161000_employer_facts_live_shape_and_company_proof.sql` (renumbered from `20260911141000` after PR-1b and A5-20 merged)                                                                                                                                  | A5-19 live verification (PRO-175) | `job_openings_growth_3m_bp`/`12m_bp` replace the unreported six-month column; enrich observation and settlement keys; `employer_facts_admission_proof(_is_valid)`; admission reads `employerFactsAdmissionV1`; probe settlement carries and clears the company proof                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20260911160000_strategy_filters_v3_contract.sql`, `20260911160100_seed_strategy_filters_v3_prompts.sql`                                                                                                                                                          | A5-20                             | contract pair `(3, v3)`, V3 leaf/filters/criteria validators and route conflict rule, V3 checksum/render, V3 capability target, V1/V2 → V3 compatibility review, V3-only Run/activation/import/probe/preflight/expansion/feedback request, prompt mapping v9/v5, generation v9, agent v5, expansion v3 and feedback-review v3 prompts, cost-policy V3 schema hashes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20260911170000_candidate_evidence_classifier_v2.sql`, `20260911171000_sourcing_signal_probes.sql`, `20260911172000_candidate_receptivity_signals.sql`                                                                                                            | A5-18                             | classifier v2 (`relocation` kind, pin trigger, v2 validation), scorer prompt v4 + cost policy v4; `sourcing_signal_probes`, `signal_probe` attempts, probe register/admit/settle; `candidate_signal_policies`, `candidate_signal_evaluations`, signal input read/settle, `load_sourcing_run_results_page(p_sort)`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `20260912160000_candidate_evaluation_stages.sql`, `20260912161000_sourcing_top_k_enrichment.sql`, `20260912162000_seed_candidate_scoring_prompt_v5.sql` (renumbered from `20260912130000`–`132000` after A5-23 merged)                                            | A5-21                             | `evidence_stage` on evaluation work and evaluations, `(result, evidence_stage)` keys, split result FKs, `sourcing_run_results.accepted_evaluation_id`, stage-2 scoring ceiling, `enriched_count`; `sourcing_enrichment_policies`, `sourcing_enrichment_work_items`, `sourcing_enrichment_authorizations`, `enrichment` attempts, selection/register/admit/settle/skip/recover, `request_candidate_enrichment`, results-page enrichment projection; scorer prompt v5 + cost policy v5                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20260912120000_strategy_filters_v3_routes.sql`, `20260912120100_sourcing_run_routes.sql`, `20260912120200_strategy_generation_refinement.sql`, `20260912120300_seed_strategy_route_prompts.sql` (renumbered from `20260912100000`–`100300` after PRO-178 merged) | A5-22                             | Filters V3 `routes` validation and rendering; `sourcing_run_routes`, `route_ordinal` on attempts, receipts, references and replacement authorizations, `duplicate_across_routes`, route-aware reserve/mark/settle/load/ingest overloads with route-0 wrappers, `finish_sourcing_run_route_retrieval`, `load_sourcing_run_route_plan`, `load_sourcing_run_routes`, per-route authorize/surface/reconcile/recover/retry and pool-probe route ids; `strategy_generation_candidates` and candidate pool probes; generation v10, agent v6, expansion v4 and feedback-review v4 prompts                                                                                                                                                                                                                                                                                                                           |
| `20260912140000_strategy_filters_v3_ranked_routes.sql`, `20260912140100_sourcing_ranked_routes.sql`, `20260912140200_seed_strategy_ranked_route_prompts.sql`                                                                                                      | A5-23                             | `strategy_ranked_route_query_is_valid`, kind-aware `strategy_filter_routes_v3_are_valid` and route rendering; `sourcing_ranked_request_is_valid`, `sourcing_ranked_request_profile_schema_version`, ranked `sourcing_run_route_request_is_valid`, capped `allocate_sourcing_route_limits(integer, integer[], integer[])`, `sourcing_run_routes.kind`/`query` and nullable `sort`, immutable `retrieval_fit` on `sourcing_search_receipt_rows` and `sourcing_search_profile_references`, settlement/ingest/derive/freeze/`load_sourcing_run_routes` patches, `sourcing_evaluation_retrieval_json`, scorer loader, V2 manifest and results-page patches; generation v11 and agent v7 prompts and prompt mapping v9–v11/v5–v7                                                                                                                                                                                  |
| `20260912170000_strategy_company_cohort_routes.sql`, `20260912170100_sourcing_run_route_cohorts.sql`, `20260912170200_seed_strategy_company_cohort_prompts.sql`                                                                                                   | A5-24                             | Filters V3 `company_cohort` route validation and rendering; `sourcing_run_routes` cohort columns, `sourcing_run_jobs.company_cohort_maximum_milli_credits`, `company_cohort` attempts on the existing `company` endpoint (no separate `company_search` endpoint), `sourcing_run_route_cohorts`, Company Search compile/validate and person-condition helpers, `admit_company_cohort_call`, `settle_company_cohort_call`, `refuse_company_cohort_route`, cohort-aware derive/freeze/request/reserve/finish/reconcile, route plan and route read; generation v12 and agent v8 prompts and prompt mapping v9–v12/v5–v8                                                                                                                                                                                                                                                                                         |
| `20260912110000_regenerate_strategy_under_newer_prompt.sql`                                                                                                                                                                                                       | PRO-178                           | `strategy_version_generation_prompt_id`, `strategy_regeneration_reason`, `strategy_version_regeneration_reason`; `request_strategy_generation` current-Strategy refusal and `load_role_strategy_workspace` eligibility/`regenerationReason` patches                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `20260912121000_sourcing_run_hard_exclusion_check.sql`                                                                                                                                                                                                            | PRO-181                           | `load_sourcing_run_hard_exclusions` web read: an import Run reports its pinned Strategy hard exclusions as not checked; scoring keeps weighted criteria at Strategy ordinals (no schema change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `20260912122000_keep_crust_account_proof_current.sql`                                                                                                                                                                                                             | PRO-180                           | forty-five-minute bound in `crust_account_observation_valid`, `sourcing_search_admission_proof`, `sourcing_profile_admission_proof`, `enrichment_admission_proof` and `employer_facts_admission_proof_is_valid`; refresh-ahead and in-flight proof retention in `reserve_crust_capability_probe`; `sourcing_run_capability_is_current` read by route-aware `reserve_sourcing_search_attempt` and `mark_sourcing_search_attempt_calling`                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `20260912173000_candidate_scoring_input_too_large.sql`, `20260912173100_sourcing_results_route_pools.sql`, `20260912173200_candidate_signal_policy_v2.sql`, `20260912173300_candidate_evidence_classifier_v3.sql`                                                 | PRO-185                           | `input_too_large` attempt outcome and settlement vocabulary, worker-only `fail_sourcing_candidate_evaluation_input_too_large`; `load_sourcing_run_results_page` summary `routePools` and `aggregatePoolSize` replacing `poolSize`; signal policy `candidate-signals-2026-09-12-v2` (retires v1, `profile_updated_within_30d` weight 0); classifier `strategy-criterion-evidence-v3`, its SQL mirror, check constraint and v3 Run pin                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `20260912174000_strategy_route_pools_and_preflight_progress.sql`                                                                                                                                                                                                  | PRO-184                           | immutable `strategy_generation_route_pools` and worker `record_strategy_generation_route_pools`; `strategy_version_generation_route_pools` and the `generationRoutePools` patch to `load_role_strategy_workspace`; `strategy_indexed_preflight_wait_ms` and `remainingCount`/`retryAfterMs` patches to `admit_strategy_indexed_preflight`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20260912200000_strategy_proposal_compact_prompts_and_invocation_policy.sql`                                                                                                                                                                                      | PRO-195                           | Inactive compact expansion v6 and feedback-review v6 prompts (unchanged blocks as null, closed Filters edit vocabulary) chained from v5; immutable `sourcing_strategy_ai_invocation_policies` rows (150 s deadline, 16,000 output tokens, 240 s claim lease, 64 milli-USD ceiling); `sourcing_strategy_ai_cost_policy` row branch; claim metadata limits and short-lease refusal patches                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `20260912180000_seed_strategy_search_resolvable_prompts.sql`                                                                                                                                                                                                      | PRO-186                           | Inactive generation v13 and agent v9 (Search-resolvable criteria, stable cohort bounds) and expansion and feedback-review v5 (company-first route schema) chained from v12, v8 and v4; mapping contract and purpose cost policy patches (no table change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `20260913120000_employer_facts_recovery_and_signal_settlement.sql`                                                                                                                                                                                                | PRO-205                           | worker-only `recover_sourcing_employer_facts` (expired calls to unknown, thirty-minute `employer_facts_stalled` close, idle Runs returned for re-admission); `load_candidate_signal_inputs` refuses as `employer_facts_pending` while a requested fact is pending or calling (no table change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `20260913140000_candidate_scoring_failure_sub_codes.sql`, `20260913140100_candidate_evidence_classifier_v4.sql` (renumbered from `20260913110000`–`110100` after PRO-205 merged)                                                                                  | PRO-204                           | Attempt `failure_sub_code`, `provider_retry_count` and `retried_failure_sub_code` with closed mirrors `sourcing_scoring_failure_sub_code_is_valid` and `sourcing_scoring_retryable_failure_sub_code_is_valid`; 11-argument `settle_sourcing_candidate_evaluation` and `settle_sourcing_candidate_evaluation_a508` (the 8-argument signatures delegate); v1 evaluation validation accepts unknown on any supplied field with a null or exact value and a terminal followed by closing quotes; results summary `stage2ScoredCount` and `enrichedProfileCount` replace `enrichedCount`; enrichment row `stage2FailureSubCode`; classifier `strategy-criterion-evidence-v4`, `strategy_criterion_prose_text_v4`, check constraint and v4 Run pin                                                                                                                                                                |
| `20260913150000_sourcing_cohort_person_pool_allocation.sql`, `20260913150100_strategy_generation_refusal_causes.sql`, `20260913150200_seed_strategy_generation_v14_prompts.sql`                                                                                   | PRO-203                           | `sourcing_run_jobs.company_cohort_probe_maximum_milli_credits` pin; Run-route subject on `strategy_pool_probes`; immutable `sourcing_run_route_allocations`; worker `admit_company_cohort_person_probe` and `allocate_sourcing_run_routes`; allocation-aware reserve, finish, settle, reconcile and route read; immutable `strategy_generation_attempt_refusals` and `strategy_generation_refinement_advances`; sub-code `fail_strategy_generation` overload and `fail_strategy_generation_after_refusals`; refused first candidates and retry advances; `regeneration_refused` route pool state; workspace `refusals`; inactive generation v14 and agent v10 chained from v13 and v9                                                                                                                                                                                                                       |
| `20260913160000_strategy_confirmation_provenance_ignores_ordinal.sql`                                                                                                                                                                                             | PRO-207                           | Criteria compared without `ordinal` in `strategy_direct_grounding_json`, `strategy_agent_grounding_json` and the source-row inserts of `edit_strategy`, `confirm_strategy_change_proposal`, `confirm_strategy_expansion` and `accept_strategy_feedback_review` (no table change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `20260913180000_sourcing_run_route_policy_v2.sql`, `20260913180100_strategy_generation_ai_run_cost.sql`, `20260913180200_seed_strategy_generation_v15_prompts.sql`                                                                                                | PRO-210                           | Immutable `sourcing_run_route_policies` (V1 retired at 25 rows, V2 active at 10 rows with the cohort-only count and past-role recently-left template) and `sourcing_run_jobs.sourcing_run_route_policy_id` pin; 4-argument `allocate_sourcing_route_limits`, 8-argument `derive_sourcing_run_routes_from_filters` and `derive_sourcing_run_routes_with_minimum`; 10-row route request and route check floors; probe ceiling up to 240; `strategy_pool_probes.sourcing_probe_scope` and scoped unique key; 6-argument `admit_company_cohort_person_probe` (5-argument form delegates as `narrowed`); allocation `minimum_limit`, `cohort_pool_total`, `cohort_pool_probe_id` and `empty_pool_cause`; `company_cohort_past_role_filter` and `company_cohort_person_template` at cohort settlement; `ai_runs_strategy_generation_cost` trigger; inactive generation v15 and agent v11 chained from v14 and v10 |
| `20260913190000_candidate_scoring_rerun_fixes.sql`, `20260913190100_sourcing_results_stage_coverage.sql`                                                                                                                                                          | PRO-211                           | Sub-code mirrors add `provider_output_token_limit`, `provider_deadline_exceeded` and retryable `provider_connection_lost`; `sourcing_scoring_cost_policies` Stage-2 limit columns and check; internal `sourcing_scoring_stage_limits`; stage-aware evaluation input, both claims, permit lease, settlement bound, Stage-2 registration and enrichment quote; `request_sourcing_run` pins `stage_2_scoring_maximum_milli_usd` from the policy; inactive cost policy v6; automatic enrichment request, registration, reopen and reconciliation accept `partially_completed`; internal `sourcing_run_stage_median_evidence_coverage`, results summary `stage1MedianEvidenceCoverage` and `stage2MedianEvidenceCoverage` and route pool `release`                                                                                                                                                               |
| `20260913200000_strategy_input_invalid_failure_cause.sql`                                                                                                                                                                                                         | PRO-216                           | `strategy_input_invalid` added to the non-retryable lists of `fail_strategy_generation` (9-argument) and `fail_strategy_agent_turn` (no table change)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `20260914010000_stage_2_scoring_reservation.sql`                                                                                                                                                                                                                  | PRO-217                           | `sourcing_evaluation_attempts_reservation_check` accepts the two reviewed reservations (176,000 and 224,000 micro-USD) with `milli = ceil(micro / 1000)`; insert trigger `sourcing_evaluation_attempts_stage_reservation` (`guard_sourcing_evaluation_attempt_reservation`) requires the work item's amount and its stage's reservation under the pinned policy; `prepare_sourcing_evaluation_work` reserves and authorizes the stage amount; Stage-2 registration and the enrichment quote read `sourcing_scoring_stage_limits`; internal `correct_pending_stage_2_scoring_reservations` repairs never-claimed Stage-2 work registered with 176                                                                                                                                                                                                                                                            |

### Acceptance log

| Date       | Ticket merged                                                         | String AI run id | Tier 1/2 count                   | Median coverage                   | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------- | --------------------------------------------------------------------- | ---------------- | -------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-09-10 | baseline                                                              | `e8ead61d-…`     | 0 / 0                            | 0.08                              | 76/99 founders/execs, 10/99 US                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 2026-09-12 | PRO-176 (Phase 1: A5-16, A5-17, A5-20, PRO-178)                       | `6ea798f1-…`     | not scored (0 evaluations)       | not measured                      | Retrieval met its targets: Strategy `e24420ff-…` (prompt v9, Filters V3) returned 100/100 US and NY/NJ/CT, 95/100 IC engineering titles, 2/100 founder/exec; pool 81,145 (above the 50,000 warning). Scoring blocked: every work item fails because the scoring input mapper rejects the Strategy's `hard_exclude` criterion; 0/10 criteria resolvable on Search under classifier v1; no location criterion (the boundary is in Filters). Relocation classifier fix (A5-18 classifier v2, scorer v4) pending. Local-only repair renumbered 2 leftover testkit prompt rows. 3.03 credits. [Note](a5-crustdata-sourcing/evidence/pro-176/phase-1-string-ai-acceptance.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 2026-09-12 | PRO-182 (Phase 2: A5-18, A5-22, A5-23, PRO-180, PRO-181)              | `bd517813-…`     | 0 / 0 (98 Tier 3)                | 0.0000                            | Strategy `eb767fee-…` (prompt v11) has 3 routes: ranked New York (56,643, above 50,000), New Jersey (17,935) and Connecticut relocation (5,586). It returned 99/99 US, 85/99 IC engineering and 1/99 VP, with 0 founders, 0 C-level and 0 cross-route duplicates; `retrieval_fit` 39/39 strong. Classifier v2 with scorer v4: 1/13 criteria resolvable on Search (location: 35 matched, 63 unknown, 0 missed), so coverage caps every result at Tier 3 until Person Enrich. Receptivity scored 99/99 (median 30, 12 at or above 50); quadrants 0 strong fit, 12 weaker likely to move, 86 weaker less likely, 1 unscored. The three sorts order the first page differently. No `account_stale`, no stranded `rate_wait`. Defects: refinement accepts a partly probed candidate, the scorer refuses inputs near the byte bound, the summary shows one route's pool, preflight checks one value a minute, and `profile_updated_within_30d` is met for all. 3.06 credits. [Note](a5-crustdata-sourcing/evidence/pro-182/phase-2-string-ai-acceptance.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 2026-09-13 | PRO-183 (end state: A5-19, A5-21, A5-24, PRO-184–PRO-187)             | `cef495c8-…`     | Stage 2: 7 / 22 (Stage 1: 0 / 0) | Stage 2: 0.6786 (Stage 1: 0.2143) | Strategy `1f96b6ce-…` (generation v13, after one product Retry of a `strategy_sources_invalid` refusal) has 3 routes, all probed: ranked (56,647), filtered relocation (6,018) and a recently-left company cohort (51,528 upper bound). It has 9 hard title exclusions covering founder, C-level, VP, Head of, Manager and Director. Only 2/13 criteria resolve on Search under classifier v3. Scorer v5 with cost policy v5; employer facts and Person Enrich on, GitHub and signal probe off. The cohort resolved 6 companies but its person Search returned 0, so the Run returned 68/100: 68/68 US (34 in a New York metro city), 65/68 IC engineering, 0 founder or exec, 0 cross-route duplicates. Top-60 Person Enrich loaded 60/60; Stage 2 scored 49 (11 failed: 8 invalid evidence, 1 invalid schema, 2 provider unavailable), and all 10 prose criteria resolve there. Employer facts: Search tier 69/69 employers, Enrich 8/15 (7 left pending). Receptivity 68/68 (median 43); quadrants 8 strong likely, 21 strong less likely, 12 weaker likely, 27 weaker less likely; `recently_left` 2, `between_jobs` 0. The three sorts differ; all route pools are summarised; preflight finished 4 values in one action; no `account_stale`, stranded `rate_wait`, false cooldown or `input_too_large`. Structured precision proxy@20: 18/20. Defects: empty company cohort loses its share, employer facts stop on a cumulative wait budget, Stage-2 evidence refusals lose their sub-code with no retry, generation refusals lose their cause and the refinement, title criterion unresolvable, summary `enrichedCount` counts Stage-2 scores. 80.44 credits (0.09 probes, 2.10 Search, 0.18 cohort, 18.07 employer facts, 60.00 Person Enrich); OpenAI about 4.85 USD. [Note](a5-crustdata-sourcing/evidence/pro-183/end-state-string-ai-acceptance.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 2026-09-13 | PRO-206 (end-state re-run: PRO-203, PRO-204, PRO-205)                 | `c3bcbc3d-…`     | Stage 2: 3 / 27 (Stage 1: 0 / 0) | Stage 2: 0.5667 (Stage 1: 0.3000) | Strategy `042711ac-…` (generation v14, no product Retry; one refinement attempt refused and kept `strategy_grounding_invalid`) has 4 routes, all in range: ranked (49,293), filtered (152), filtered relocation (4,817) and a recently-left company cohort (49,293 upper bound) whose template is one region and one title phrase. 9 hard title exclusions; 3/15 criteria resolve on Search under classifier v4. Recovery closed Run 8's 7 stranded employer-fact requests as `employer_facts_stalled` without spend. The cohort resolved 6 companies but its person-pool probe counted 0, so its 25 rows were reallocated (36/35/29) and the Run returned 100/100 with 99 results: 99/99 US (76 in a New York metro city), 98/99 IC engineering, 0 founder or exec, 0 cross-route duplicates. Employer facts settled before signals: Search 85/85 employers, Enrich 15/15. One Stage-1 `provider_connection_lost` left the Run `partially_completed` until the product Retry missing let top-60 Person Enrich start (60/60 loaded). Stage 2 scored 53 (7 failed: 3 `provider_incomplete` at the 4,000-token cap and 1 timeout without sub-codes, 2 evidence and 1 schema with sub-codes; retries 0). Receptivity 99/99 (median 37); quadrants 7 strong likely, 23 strong less likely, 11 weaker likely, 58 weaker less likely; `recently_left` 20 (none from the cohort), `between_jobs` 0. Summary reports `enrichedProfileCount` 60 and `stage2ScoredCount` 53; sorts differ; no `account_stale`, stranded `rate_wait` or false cooldown. Structured precision proxy@20: 19/20. Expectations: the empty cohort route, recently-left cohort people and sub-coded Stage-2 failures fail; employer facts, Tier 1/2, Search-resolvable criteria and credits pass; the 0.7 coverage stretch is missed because 16 criteria include prose that enriched profiles rarely state. Defects: cohort still empty (cause unsplit), a Stage-1 connection loss blocks enrichment, output-cap and timeout failures lack sub-codes, coverage is structural, 4 routes × 25 ignores shares, v14/v10 missing from the local prompt allowlist, summary coverage mixes stages. 89.70 credits (0.18 probes, 0.18 cohort, 3.00 Search, 26.34 employer facts, 60.00 Person Enrich); OpenAI about 6.5 USD. [Note](a5-crustdata-sourcing/evidence/pro-206/end-state-string-ai-acceptance-rerun.md) |
| 2026-09-13 | PRO-215 (final end state: PRO-207, PRO-208, PRO-210–PRO-213, PRO-216) | `bb643acb-…`     | Stage 1: 0 / 0; Stage 2: not run | Stage 1: 0.2857; Stage 2: none    | Strategy `5b4ebae4-…` (generation v15, after one product Retry of a job dead-lettered by the 50,000-character input bound that PRO-216 fixed) has 4 routes, all in range: ranked (17,583), filtered (25,514), filtered relocation (17,319) and a recently-left company cohort. 2 hard title exclusions; 13 criteria, 3 resolvable on Search under classifier v4. Route policy v2 planned 35/25/20/20 at the shares. The cohort resolved 6 companies and was released as `template_excludes_cohort` (narrowed 0, cohort-only 248); its rows went to routes 0–2 (44/31/25). 95 results, 0 cross-route duplicates. Employer facts settled before signals (Search 68 + 15 cached, Enrich 8 + 7 cached). Stage 1 scored 95/95 with no failure. Automatic top-60 Person Enrich started without a Member action (60 loaded). Stage 2 never claimed: cost policy v6's 224 milli-USD Stage-2 reservation violates `sourcing_evaluation_attempts_reservation_check` (176 only), so 60 items stay pending and Run 10 stays `evaluating`. Expectations: shares, cohort cause, facts before signals, Search-resolvable criteria and credits pass; unattended completion and Tier 1/2 fail; Stage-2 failure causes not measurable; coverage partial. 81.49 credits (0.24 probes, 0.21 cohort, 3.00 Search, 18.04 employer facts, 60.00 Person Enrich); OpenAI about 3.23 USD. [Note](a5-crustdata-sourcing/evidence/pro-215/final-string-ai-acceptance.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Cost per 100-candidate run at the end state

| Item                                                  | Credits                    | OpenAI                      |
| ----------------------------------------------------- | -------------------------- | --------------------------- |
| Search (2–4 routes, Σ 100)                            | 3                          | –                           |
| Pool probes (≤ 4 per generation iteration)            | ≤ 0.36                     | –                           |
| Open-to-work / recently-changed probes                | ~1–3                       | –                           |
| Employer facts (Company Search + ≤ 15 enrich)         | ~4 + ≤ 30                  | –                           |
| Person Enrich top-60                                  | 60                         | –                           |
| Optional GitHub enrichment (thin profiles only, ≤ 30) | ≤ 30                       | –                           |
| Stage 1 scoring (100) + Stage 2 (60)                  | –                          | ~$7–8 actual, ~$28 reserved |
| **Total**                                             | **~70 (≤ 130 worst case)** | **~$8**                     |

## Key existing code to reuse

- Bounded paid Search template: `packages/integrations/src/crust/candidate-import-lookup.ts`
  (`createCrustBoundedSearch`), fenced attempt lifecycle in
  `packages/application/src/sourcing-search.ts` (`executeSourcingSearch`).
- Preflight/probe shape: `packages/application/src/strategy-indexed-preflight.ts` and
  `apps/workflows/src/app/api/internal/strategy-preflight/`.
- Prompt seeding pattern: `supabase/migrations/20260908094853_seed_strategy_filters_v2_prompts.sql`;
  local activation `scripts/local/ai-prompts.ts`.
- Compatibility upgrade path: `packages/application/src/strategy-compatibility.ts`
  (V1→V2 branch) and `CompatibilityDialog` in
  `apps/web/src/features/roles/strategy/strategy-execution-panel.tsx`.
- Immutable policy rows: `app.sourcing_scoring_cost_policies` +
  `private.protect_sourcing_scoring_cost_policy` trigger pattern.
- Fixed-point helpers and evidence-field regexes: `packages/domain/src/sourcing-scoring.ts`
  (`roundedRatio`, `fixedDecimal`, allowed field-id prefixes: keep new fields under
  `basic_profile.*` / `employment.(current|past).N.*` so grounding checks need no change).
- Snapshot evidence scope enum already includes `profile_enrich`
  (`20260830224500_add_review_evidence_and_company_facts.sql`).

## Risks and guardrails

- PII: model input keeps passing through `private.sourcing_professional_evidence` and
  `buildSourcingEvaluationInput`; new fields are professional; employer facts are
  company-level; reviews/news bodies never stored; enrich responses pass the contact guard.
- Every paid call is reserve → calling → settle with terminal unknowns and one Member-
  authorised replacement; caches are keyed on provider company id / content checksum.
- Suppression re-checked at surfacing, signal computation input, enrich admission, Stage-2
  registration.
- Unverified provider behaviours need free/bounded canaries before enabling each gate:
  `crustdata_person_id in` + flag filters; Company Search returned fields; `metadata.
updated_at` format; `is_null` current-employment path; seniority/function vocabulary;
  ranked `fit` presence; whether the workflows key sees the same entitlements as the MCP
  account.
- Existing approved V2 strategies become `repair_required` at A5-20 until upgraded (zero-
  warning proposal). Immutable evaluations cannot be rescored in place: re-request the run
  or use the one-lifetime replacement per result.
- Regression to add early: normalizer rejecting a whole valid Search response
  (run 1: 100/100 `invalid_professional_profile`, uniform shape evidence).

## Verification

Per PR: `pnpm check`; `pnpm check:foundation` for migrations/workers; `pnpm test:e2e` for
web changes; canaries in preview mode with pinned checksums before any gate is enabled.
Epic acceptance on the String AI role (local, gated keys):

1. After PR-1a/1b: regenerate Strategy, probe pool, run 100 → Tier 1/2 > 0, ≥ 60% US IC
   engineers, median coverage ≥ 0.35, founders penalised, location resolved.
2. After Phase 2: every result has a receptivity score; chips visible; quadrant sort works;
   between-jobs/recently-left detected from dates in the synthetic harness.
3. After Phases 3–4: employer facts loaded for ≥ 80% of employers; top-60 enriched; Stage-2
   coverage ≥ 0.7; prose criteria resolve; total run cost ≤ 100 credits.
4. After Phase 5: routes execute with per-route receipts, dedupe counts, probe counts; a
   "recently left competitor" route returns people with `between_jobs`/`recently_left`.
   Hand-label 50 String AI profiles as a golden set and track precision@20 across phases.
