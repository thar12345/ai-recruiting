# A5 account acceptance and activation packet

**Release status: blocked; hosted activation has not occurred.** A5-15 source is reviewable independently of the remaining actual-account acceptance. The [dated free observation](account-acceptance.md) proves Search and Profile endpoint grants for the workflows-selected credential. It does not prove account isolation, paid Search semantics, scoring usefulness, URL lookup cost bounds, or hosted Inngest allowance. Only two free metadata requests have been performed; paid Search, import, model and outreach calls remain zero.

## Reviewed bounded canaries

Run from the reviewed, clean `codex/a5-15-account-acceptance` checkout using Node 24.19.0 and pnpm 11.24.0. These commands have been executed in preview mode and read no credential or network. The scorer preview reads the checked M8 prompt source; the other previews construct literal request shapes.

```sh
node --conditions=react-server --import tsx scripts/providers/a5-search-canary.ts --preview
node --conditions=react-server --import tsx scripts/providers/a5-scoring-canary.ts --preview
node --conditions=react-server --import tsx scripts/providers/a5-import-canary.ts --preview
```

| Case                        | Maximum provider operations                       | Bound and expected assessment                                                                                                                                                                                                                              | Exact preview checksum                                             |
| --------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Search semantics            | Two free metadata GETs; one `/person/search` POST | `limit: 5`, 150 milli-Crust credits; no continuation or replacement. Inspect same-current-employment size/tenure/title correlation, OR titles, headline negation and Toronto 50 km radius.                                                                 | `c568d139e685fa559edb7368df5a06da670c09274f8afb7dc11c17b5efdf9107` |
| Synthetic sparse scoring    | One OpenAI Responses request                      | `gpt-5.6-terra`; at most 64,000 input and 4,000 output tokens; 176 milli-USD. Fixed Platform Engineer headline; missing summary, skills and descriptions stay unknown. Expected score 50, coverage 0.5; schema/grounding and operator assessment required. | `09ff3ddc232d257046f6e5532dd3d0825d5fcfe614395b23abd9ce259988724e` |
| Name/company import example | Two free metadata GETs; one Search POST           | `limit: 2`, 60 milli-Crust credits. The default synthetic identity can prove a bounded transport response but cannot prove actual ambiguity.                                                                                                               | `ce514c6f209b5840f1557966c5353b9905bdf4136bba24419eb3815eb0959808` |
| URL import                  | **Zero calls**                                    | Blocked until a provider-enforced maximum total-match/cost contract or a documented free preview exists. A limit of 25 input URLs is not a bound on total matches.                                                                                         | No execution command                                               |

Full redacted request shapes are committed in [Search preview](evidence/a5-15/search-preview.json), [scoring preview](evidence/a5-15/scoring-preview.json) and [import preview](evidence/a5-15/import-preview.json). Search validates the reviewed production transport contract and calls the production adapter; compiler behavior is covered separately by golden tests. Its request is: current title is Software Engineer OR Platform Engineer, company headcount is at most 500, the same current employment began on or before 2024-09-10, headline excludes Intern, and location is within 50 km of Toronto. Missing coordinates produce unverified radius evidence. Empty or sparse results cannot pass usefulness merely because HTTP succeeded. The normal 100–500 product request sizes remain covered by documented Search bounds and synthetic production-adapter tests, without a live 300-person purchase.

Provider shapes follow the [Crust Search reference](https://docs.crustdata.com/person-docs/search/reference) and [autocomplete reference](https://docs.crustdata.com/api-reference/person-apis/get-autocomplete-suggestions-for-person-search-fields). Model reservations use the reviewed [Terra](https://developers.openai.com/api/docs/models/gpt-5.6-terra) and [mini](https://developers.openai.com/api/docs/models/gpt-5-mini) standard input/output rates; reserved ceilings are arithmetic bounds, not measured spend.

The execution form requires the reviewed bounded packet, applicable task authorization, clean pinned source and proven account isolation. Authorization already provided remains valid. **Account isolation is not established:** aggregate token-wide RPM is unreported and other consumers have not been excluded. Do not supply the isolation assertion until that prerequisite is supported. The command is:

```sh
node --conditions=react-server --import tsx scripts/providers/a5-search-canary.ts \
  --execute --source-sha <reviewed-40-character-head> \
  --request-checksum c568d139e685fa559edb7368df5a06da670c09274f8afb7dc11c17b5efdf9107 \
  --isolated-account-confirmed
```

Use the corresponding script and checksum for the reviewed synthetic scoring case within its applicable authorization. For an actual name/company ambiguity case, first supply the operator's approved identity to `a5-import-canary.ts --full-name <name> --company <company> --preview`, review the resulting checksum, and then use the same arguments before the execution flags. Keep that identity in the restricted operator environment; do not put it in Git, shell history, CI, tickets or this packet. Each changed identity is another separately priced request. A synthetic not-found response does not close ambiguity acceptance.

The credential loader uses only the named workflows key. Explicit process configuration, including an empty value, wins over file fallback. Fallback accepts an owned regular 0600 single-link file, checks identity while reading, rejects executable/interpolated syntax and ambiguous precedence, and never prints the key. The Search/import canaries repeat production free discovery and refuse missing/zero endpoint RPM, unknown or insufficient balance, positive discovery billing, and provider cooldown. A known token-wide rate adds spacing. The actual account's aggregate rate was unreported; execution therefore requires an isolated account with no other consumers. This harness does not take the production PostgreSQL call gate.

Before configuration or HTTP, execution requires exact clean tracked source and creates an exclusive durable journal entry under `<git-common-dir>/provena-a5-canaries/`. Worktrees share this journal. Separate clones and other machines do not: the operator must ensure no parallel executions elsewhere. Do not delete a journal to retry an uncertain call. It retains possible-dispatch evidence even if configuration subsequently fails. A source mismatch, untracked runtime helper, changed request checksum or retained attempt refuses execution. The execution SHA must equal the clean checkout's actual HEAD. An implementation SHA recorded by a later evidence-only commit must be executed from a clean checkout of that implementation commit; passing it from the later branch head is correctly refused. There is no HTTP retry, pagination or replacement. Every executed canary exits nonzero pending operator assessment; exit status alone is not a product acceptance verdict.

Search and import profile responses remain in memory for redacted aggregate checks; no product database/Storage write occurs. The scorer uses only synthetic evidence, so no actual retrieved Person data reaches OpenAI in this packet. All model requests use strict Structured Outputs, no tools, `store: false`, zero SDK retry and a 30-second deadline. Journals retain only source/request hashes, aggregate outcomes and measured-or-unknown usage. Keep them in restricted operator storage until spend reconciliation and incident retention requirements are met. Do not treat `store: false` as proof of account-level zero retention.

Actual billing must equal returned profile count × 30 milli-credits and remain within the request ceiling. Missing or unexpected billing blocks acceptance. Actual model tokens/cost are reported separately from reserved maximums. No larger pilot is authorized here: 300 profiles would add an estimated 9 Crust credits and a separately approved 52.80 USD initial scoring reservation, plus any explicitly authorized replacements.

## Remaining evidence required to close A5-15

1. Evidence of account isolation while aggregate token-wide RPM is unknown, followed by bounded actual Search and synthetic scoring executions once their respective source/account prerequisites hold. Preserve exact execution SHA, request checksum, model/prompt/cost-policy identities, measured usage and semantic assessment. Missing isolation must not be presented as missing user authorization.
2. A bounded actual name/company ambiguity case, with distinct not-found, multiple-match, withheld-field and provider-failure outcomes. Member selection must reuse the original stored receipt; provider-free database/browser evidence proves this source behavior separately.
3. Provider evidence for a URL endpoint total-result/cost ceiling. The existing `url_lookup_release_blocked` behavior remains intentional and visible.
4. An operator-reviewed sparse professional cohort. Descriptions/summary/skills were not granted on the observed Search account. Ranking reasons must cite available evidence; the limited-evidence group stays visible and missing fields must not trigger automatic expansion. Evaluating actual profiles with OpenAI requires a separate reviewed data/spend packet; this synthetic canary grants none.
5. The target Inngest environment's actual allowance for the checked 34-function registry, including derived failure handlers, plus its deployment/registration acceptance. Local registry tests do not prove hosted plan capacity.

## A5-17 evidence-scope follow-ups

A5-17 activated nothing. Scorer prompt `a5080000-0000-4000-8000-000000000003` and cost policy `openai-gpt-5.6-terra-2026-09-11-v3` (scoring policy 2, snapshot schema 2) are seeded inactive; until they are activated, new Runs keep the V1 projection and scoring policy 1. The Search preview above deliberately remains the reviewed V1 request and checksum.

**Live verification, 2026-09-11 (user-approved, bounded).** The `--case projection_v2_*` Search canaries and `--case scorer_v3_*` scoring canaries ran with the workflows-selected credentials from clean commits, each behind the shared journal. Crustdata spend was 0.18 credits (balance 327.37 before the first paid call and 327.19 after the last, above the 200-credit reserve). Redacted reports are in [evidence/a5-17](evidence/a5-17/).

- Search accepted the compiler's exact V2 request, including `metadata.updated_at`, `profile_ranking`, `basic_profile.normalized_title` and the recency-first sort. The golden-vector synthetic Strategy matched no profile; two broad reviewed title groups each returned three rows with zero quarantines and three valid snapshot-v2 records.
- Every per-employment V2 fact was returned with the expected type (`seniority_level`, `function_category`, `years_at_company_raw`, `company_status`, `company_headcount_range`, `employment_type`, `is_default`, `company_headcount_latest`, `company_type`, employment `location` as an object); blank strings normalize to absent. `profile_ranking` was not returned on Search.
- `basic_profile.normalized_title` is an object (`confident`, `department`, `matched_title`, `similarity`, `sub_department`), so the first normalizer recorded it as `unsupported`. It now reads `matched_title`; the second live run returned it present on all three rows.
- The OpenAI scorer adapter accepted only evaluation input schema 1, so every policy-2 call would have been refused before dispatch; it now accepts exactly schema 1 or 2. The first `prompt_v3_*` attempts stay journaled with zero dispatch. The canary journal also refused case ids containing digits; that is fixed.
- Prompt v3 on the synthetic senior engineer passed policy v2: prose criteria stayed `unknown`, location, seniority and tenure were cited, score 100, Tier 1, coverage 0.6364. On the thin profile it passed policy v2 with prose `unknown`, but returned the NYC criterion `unknown` rather than citing location. That criterion includes a willingness-to-relocate clause, which is prose; the classifier currently files "relocate" under location.

Remaining before and after activating the v3 pair:

1. Decide whether a relocation clause should classify as prose (a new classifier version on both sides) before String AI acceptance relies on location resolution.
2. Activate through the reviewed prompt lifecycle: retire policy `openai-gpt-5.6-terra-2026-09-10-v2` and prompt `a5080000-0000-4000-8000-000000000002`, activate the v3 pair in the same transaction, and verify `private.sourcing_scoring_policy_is_ready('openai-gpt-5.6-terra-2026-09-11-v3',2,1,…)`. Search admission proof still covers only the V1 base projection.
3. Run the plan's Phase 1 String AI acceptance only after A5-16 and A5-17 are both merged, sequentially and with its own authorization: regenerate the Strategy, re-request a 100-row Run and record the Run ID, Tier 1/2 count and median coverage in the plan's acceptance log. Expected: Tier 1/2 above zero, median coverage of at least 0.35, founders penalised and location resolved.

## A5-18 classifier v2 (resolves A5-17 follow-up 1)

Migration `20260911170000` answers item 1 above without filing the clause as prose, which would have made every such location criterion unresolvable. Classifier `strategy-criterion-evidence-v2` files a relocation or remote clause as a separate `relocation` evidence kind beside `location`, so the NYC criterion pins `["location","relocation"]` and stays resolvable on Search. A positive relocation criterion is matched when the location is inside the boundary and otherwise `unknown`, never `missed`; code and `private.sourcing_candidate_evaluation_v2_validation` refuse a `missed` finding. New Runs pin v2; earlier Runs keep v1.

Scorer prompt `a5080000-0000-4000-8000-000000000004` (template `1acb6335e7f703f0a8bcb057b6765b79651aaa04265f719ad62fae8d7e242658`, v3 plus the relocation amendment, unchanged schema `182cb9ac09fa17d416cc932b1264390c72b4110d18f3c9ca97115986162952b7`) and cost policy `openai-gpt-5.6-terra-2026-09-11-v4` are seeded inactive. Activate the v4 pair instead of the v3 pair for Runs requested after this migration: under the v3 prompt the model can still return `missed` for an out-of-boundary relocation criterion, which settles as `invalid_evidence`.

The `--case scorer_v4_nyc_engineer` and `--case scorer_v4_remote_engineer` scoring canaries rebuild prompt v4 from the migration and score the synthetic New York engineer (expected `matched` from location) and the same engineer at a synthetic Austin location (expected `unknown`). Preview checksums: `2c657ccb48d4868e46d87c4909863638cecd9816cface7eccbe37c68eeb4935d` and `d5ddd6fbf2a6e783dd24d831556549658ddda88831d76dfeeb868d1245d1ea9d`. **Executed 2026-09-12 (user-approved OpenAI verification)** from clean commit `77b1d8422f9ff55e397bdb82371e1ef87f5db5f7`: both cases passed policy v2 with structured fields cited and prose criteria `unknown`. The New York engineer's relocation criterion was `matched` from location (score 100.0000, Tier 1, coverage 0.6364); the Austin engineer's was `unknown` rather than `missed` (score 57.1429, Tier 2, coverage 0.3636). Usage was 3,721/712 and 3,717/768 input/output tokens (16 and 17 milli-USD, within the 176 milli-USD bound). Redacted reports: [scoring-v4-nyc-engineer.json](evidence/a5-18/scoring-v4-nyc-engineer.json) and [scoring-v4-remote-engineer.json](evidence/a5-18/scoring-v4-remote-engineer.json). No prompt or policy was activated.

## A5-16 retrieval boundary follow-ups (require approval)

A5-16 (PRO-166) ships source and local synthetic evidence only: migrations `20260911120000` (inactive generation prompt v8 `a4000000-0000-4000-8000-00000000000d`, template `5f4c7dd800529921a01b2558709985cbd99578305923294d9c9dfa9c56cddfab`; inactive agent prompt v4 `a4000000-0000-4000-8000-00000000000e`, template `c0bf56949b7b675a893b39da16efbb231df12987a946c02f5eb18039b687bd66`; both keep the reviewed Filters V2 schema hashes) and `20260911120100` (recency-first sort validator, `app.strategy_pool_probes`, probe admission/settlement and the location-coverage read). No provider request, prompt activation, gate change or String AI regeneration occurred. Each item below needs its own task approval under this packet's rules:

1. **Live pool-probe canary.** Before setting `A4_STRATEGY_POOL_PROBE_ENABLED=1` anywhere, run one bounded probe for a reviewed synthetic Strategy with fresh account proof. Confirm that Search accepts `fields: ["crustdata_person_id"]` with `limit: 1`, returns `total_count`, bills at most 30 milli-credits, and reports the same total on a repeated request. A missing total must remain a failed probe, never a zero pool.
2. **Recency sort canary.** Confirm, with a bounded `limit` request or free `explain` evidence, that `sorts: [{"field":"metadata.updated_at","order":"desc"},{"field":"crustdata_person_id","order":"asc"}]` is accepted and orders as documented. Until then the new order is an unverified provider behaviour; historical frozen Run requests keep the identity-only order.
3. **String AI Phase 1 acceptance.** Locally activate v8/v4 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-00000000000d a4000000-0000-4000-8000-00000000000e --confirm-reviewed-local`, regenerate the String AI Strategy, expect hard constraints with the New York boundary and management exclusions plus `current_title` routes, estimate its pool (expect low thousands), then request one 100-row Run. Record the Run id and outcome in the plan's acceptance log. Acceptance runs against String AI are sequential across tickets.
4. **Hosted activation.** Release both migrations in order, keep the probe gate off until item 1 passes, and activate prompts only through the reviewed prompt lifecycle release mechanism.

## A5-20 Filters V3 follow-ups (require approval)

A5-20 (PRO-170) ships source and local synthetic evidence only. Migration `20260911160100` seeds four inactive prompts, each from its exact reviewed predecessor:

| Prompt             | Id                                     | Template sha256                                                    | Schema hash                                                        |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v9      | `a4000000-0000-4000-8000-00000000000f` | `cb95d465ee5474c9222d6786c784d2528a274386e0e7f13e3251d4a4e4ca412c` | `31fba21a84af1d3b9ad27d299908ceeba62b4a804a3c253628b96f820ece223e` |
| Agent v5           | `a4000000-0000-4000-8000-000000000010` | `da8b34cab806eb2d1ad58a0c0be19aaf1d8c2b8e4763b9d67fc046b6cb99e60b` | `3882bac939217d9593ee169845a33976c766e0cb9090178a48aabfd3b77814ab` |
| Expansion v3       | `a5120000-0000-4000-8000-000000000003` | `e091db0a2f5150d9d39788c07fda668fc30425bacc1ba9abf3abc75c12d16e38` | `d93d97c5c2a209dc6ec14a23e3f732aa8630c5411d42df5669ab973a2958b582` |
| Feedback review v3 | `a5130000-0000-4000-8000-000000000003` | `cf2b7ef9d6ca687674441ba3aaa1409400a7f600c3151b04567c06242e3aeaff` | `666a96b5a5760df873232702b5afdda76d7de2e0406dc26cc4b76a8618b612e9` |

**OpenAI generation canary (2026-09-11, synthetic NYC senior IC, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v9-canary.ts --execute` rebuilds the pinned v9 bytes and V3 schema, runs `createOpenAIStrategyGenerator` inside `runStrategyGeneration` with an in-memory store, and writes closed-token evidence to [`evidence/a5-20/strategy-generation-prompt-canary-run-*.json`](evidence/a5-20/); v8 runs beside it only as a non-gating reference because it is merged. Runs 1–16 exposed the Criteria/hard-constraint partition, the 20-entry `hardConstraints` limit, the 40-leaf document limit, the two-leaf `same_employment` minimum and uncorrelated current-job leaves; each is now covered by the v9 amendment pinned above. Runs 17, 18 and 19 of the final v9 passed schema, grounding and semantic checks consecutively (person-location boundary on every route, `current_title` anchor, founder, executive and management hard exclusions) with 10,273–10,275 input and 4,965–6,236 output tokens. v8 failed validation in those same runs; its reliability is a merged-prompt follow-up outside A5-20.

Generation and agent schema hashes use the `output_schema_json::text` rendering; expansion and feedback-review hashes use `private.strategy_sha256(private.strategy_canonical_json(...))`, which the purpose cost policy now accepts beside the V2 hashes. No prompt activation or gate change occurred.

**Live Crust verification (2026-09-11, `node --conditions=react-server --import tsx scripts/providers/a5-filters-v3-canary.ts`).** Three bounded, journaled packets ran against the workflows-selected account under the epic's live-verification authorization, spending 0.57 reported credits in total; the balance was read before the first billed request and after the last, and every request is in the shared spend log. Evidence is limited to closed tokens, counts, supported filter-field names and provider validation prose: [account shapes](evidence/a5-20/filters-v3-account-shapes.json), [vocabulary follow-up](evidence/a5-20/filters-v3-vocabulary-follow-up.json) and [mapping recheck](evidence/a5-20/filters-v3-mapping-recheck.json).

| Question                                                         | Account evidence                                                                                                                                                                                                                                                                                                                   | Change made                                                                   |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Seniority vocabulary                                             | Autocomplete returned CXO, Director, Entry Level, Entry Level Manager, Experienced Manager, In Training, Owner / Partner, Senior, Strategic and Vice President; a bare `Manager` query returned only the two manager levels and `seniority_level = "Manager"` matched nobody                                                       | Removed `Manager` from the V3 vocabulary, SQL validator, prompts and schemas  |
| Function vocabulary                                              | Twelve labels observed: Arts and Design, Consulting, Customer Success and Support, Engineering, Finance, Human Resources, Legal, Marketing, Operations, Product Management, Research, Sales; exact queries for the other fifteen published categories returned no suggestion and `function_category = "Accounting"` matched nobody | Restricted the V3 function vocabulary to the twelve observed labels           |
| Company status and open to work                                  | `active`, `deleted` and `CAREER_INTEREST` observed                                                                                                                                                                                                                                                                                 | None                                                                          |
| `metadata.updated_at =>` ISO date                                | Accepted; returned values are ISO date-times                                                                                                                                                                                                                                                                                       | None                                                                          |
| Past-role end recency                                            | `experience.employment_details.past.end_date` refused as an unsupported filter field; `experience.employment_details.end_date =>` accepted                                                                                                                                                                                         | `past_role_ended_within` compiles to `experience.employment_details.end_date` |
| Other V3 leaves                                                  | `is_null` current title, `open_to_cards in ["CAREER_INTEREST"]`, `recently_changed_jobs = true`, seniority/function/status `=`, headcount/tenure/years `=>` and field of study `(.)` each accepted with `explain: true, limit: 1`                                                                                                  | None                                                                          |
| `explain: true` cost                                             | Returns one row and bills 0.03 credits, like `limit: 1`; an empty result billed zero                                                                                                                                                                                                                                               | Documented; it is not a free preview                                          |
| A5-16 sort `[metadata.updated_at desc, crustdata_person_id asc]` | Accepted; a three-row sample came back non-increasing by `updated_at`                                                                                                                                                                                                                                                              | None                                                                          |
| Pool-probe adapter                                               | The closed `limit: 1` request returned bounded totals for the compiled NYC senior IC and full V3 coverage vectors at 0.03 credits each                                                                                                                                                                                             | The probe wire schema accepts V3 filters                                      |

Each remaining item needs its own task approval under this packet's rules:

1. **Filters V3 account canary.** Done; see the verification above. The credential-free `pnpm exec tsx scripts/providers/a5-crustdata-probe.ts --strategy-filters-v3-canary-plan` preview remains the operator plan for rechecking vocabulary after a provider taxonomy change.
2. **String AI Filters V3 acceptance.** After item 1 passes, locally activate v9/v5 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-00000000000f a4000000-0000-4000-8000-000000000010 --confirm-reviewed-local`, run the compatibility review for the existing V2 Strategy, regenerate the String AI Strategy, estimate its pool and request one 100-row Run. Record the Run id and outcome in the plan's acceptance log. Acceptance runs against String AI are sequential across tickets.
3. **Expansion and feedback-review activation.** Activate expansion v3 and feedback review v3 only through the reviewed prompt lifecycle release mechanism, after confirming the purpose cost policy returns the V3 schema hash for each.
4. **Hosted activation.** Release `20260911160000` and `20260911160100` in order and keep every A4/A5 gate unchanged until items 1 to 3 pass.

## A5-22 named retrieval routes (require approval)

A5-22 (PRO-172) adds named routes inside Filters V3, per-route Run execution, generation refinement against route pool counts and route-aware prompts. Migrations `20260912120000` to `20260912120300` ship source and local synthetic evidence only.

**Live Crust verification (2026-09-12, `node --conditions=react-server --import tsx scripts/providers/a5-routes-canary.ts`).** Three bounded, journaled packets spent 0.48 reported credits (balance 326.65 before the first billed request, 326.17 after the last); every request is in the shared spend log. Evidence holds closed tokens, counts, ordering flags and provider validation prose only: [account shapes](evidence/a5-22/routes-account-shapes.json), [sort-field inventory](evidence/a5-22/routes-sort-field-inventory.json) and [sort recheck](evidence/a5-22/routes-sort-recheck.json).

| Question                                 | Account evidence                                                                                                                                                  | Change made                                                                                                               |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Route pool probe                         | The closed `limit: 1` probe returned bounded totals for three route filters of one Strategy at 0.03 credits each                                                  | None                                                                                                                      |
| `recently_changed_jobs desc` order       | Accepted; a three-row sample returned                                                                                                                             | None                                                                                                                      |
| Current-employment start date and tenure | `experience.employment_details.current.start_date` and `.current.years_at_company_raw` refused as unsupported sort fields (free 400 listing the supported fields) | Role-started and company-tenure orders use `experience.employment_details.start_date` and `.years_at_company_raw` instead |
| Employment start date and tenure orders  | Both accepted; descending start date orders by each profile's latest employment start across every employment, and descending tenure orders by years at company   | Recorded: the role-started order is "most recent employment start", not current role only                                 |

**OpenAI generation canary (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v10-canary.ts --execute` makes at most two `gpt-5.6-terra` calls: an initial generation and a regeneration from synthetic `poolEvidence`. It writes closed-token evidence to [`evidence/a5-22/strategy-generation-v10-canary-run-*.json`](evidence/a5-22/). Runs 1 to 5 exposed a hard-leaf partition failure and duplicate leaf ids across routes; the prompt now requires ids unique across the document and asks regeneration to keep route ids and intents without weakening a hard constraint. Runs 6, 7 and 8 of the final wording passed both cases consecutively at about 11.4k input and 4.8k to 6.3k output tokens per call. Every final-streak output used two routes and the `profile_updated` order, and run 8's regeneration changed the hard-constraint count, so sort diversity and hard-constraint preservation under regeneration remain unmeasured.

| Prompt             | Id                                     | Template sha256                                                    | Schema hash                                                        |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v10     | `a4000000-0000-4000-8000-000000000011` | `db8354936467624534056b9d72ebcb2233f0475709967f2f8d29a07f62b52f7c` | `32e30b6380424cef4a6c0bfec82156a11bd808804c621ab774cfb8312756baa0` |
| Agent v6           | `a4000000-0000-4000-8000-000000000012` | `5b06f7237b7c55d7e2bc7adfdd1bd01b01a1906e8b9ea365fa7e775356fedc2b` | `6484c42f19c8bcd1c56cd0e8db934ae63e28bc62edc8f66f575ed333436db1ce` |
| Expansion v4       | `a5120000-0000-4000-8000-000000000004` | `5e6c6a1f36ee427f9cd3d33820a69a89dc6149eb29c41cceb540d800f8110994` | `60dc7364cd43d53e7a69f664ce1375a7ef289ad7efc6946f4ed49c2afed5f0f5` |
| Feedback review v4 | `a5130000-0000-4000-8000-000000000004` | `54b87e0b25cd01afc1cd3c2c5412ce5e364020c4373fc9d404a04c100d69de20` | `fefecd96d74a3f1ed112bb36fec08320059614267a576f7a1d022700852a53d8` |

Each remaining item needs its own task approval:

1. **String AI routes acceptance.** Locally activate generation v10 and agent v6 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-000000000011 a4000000-0000-4000-8000-000000000012 --confirm-reviewed-local`, regenerate the String AI Strategy with the pool-probe gate on, confirm each route's estimate, request one 100-row Run and record per-route returned, ingested and cross-route duplicate counts in the plan's acceptance log.
2. **Expansion and feedback-review activation.** Activate expansion v4 and feedback review v4 only through the reviewed prompt lifecycle release mechanism.
3. **Hosted activation.** Release `20260912120000` to `20260912120300` in order; the web runtime requires `20260912120100` and the worker `20260912120300`. Keep every A4/A5 gate unchanged until items 1 and 2 pass.

## A5-23 ranked routes (require approval)

A5-23 (PRO-173) lets a Filters V3 route rank its exact filter pool by relevance to a grounded query instead of sorting it, keeps the provider's `fit` tier as retrieval context and adds ranked-route generation and agent prompts. Migrations `20260912140000` to `20260912140200` ship source and local synthetic evidence only; `A5_RANKED_ROUTE_ENABLED` stays unset.

**Live Crust verification (2026-09-12, `node --conditions=react-server --import tsx scripts/providers/a5-search-canary.ts --ranked`).** Two bounded, journaled packets spent 0.21 reported credits (balance 318.02 before the first request, 317.81 after the last); every request is in the shared spend log. Evidence holds closed tokens, counts and provider validation prose only: [first shape packet](evidence/a5-23/ranked-route-shape.json) and [aliased projection packet](evidence/a5-23/ranked-route-shape-aliased.json).

| Question                         | Account evidence                                                                                                                                            | Change made                                                     |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Endpoint and tier field          | `/person/search` enabled at 30 rpm and lists `fit` as an enabled ranked field                                                                               | Ranked requests share the existing Search permits               |
| Field spellings in semantic mode | The canary's `professional_network.profile_picture_permalink` spelling was refused (free 400); the adapter's `basic_profile.*` wire spellings were accepted | None: the adapter already sends the accepted spellings          |
| Hybrid Search in exact mode      | Accepted; `total_count` 14,070 with relation `eq`, the same total as a filter-only request for that route filter                                            | A ranked route pins the same route pool probe as a filtered one |
| Tier field                       | `fit` returned (`strong` on the top three rows) only when requested                                                                                         | The ranked projection adds `fit`, retained as `retrieval_fit`   |
| Exclusions                       | `post_processing` exclusions accepted beside the query                                                                                                      | None: exclusions are spliced as for filtered routes             |
| Sorts                            | Refused beside semantic Search (free 400)                                                                                                                   | A ranked request carries no sorts                               |
| Billing                          | 30 milli-credits per returned row                                                                                                                           | None                                                            |

The 100-result relevance window is the provider's documented bound; no request above three rows was made, so the cap is enforced in source rather than observed.

**OpenAI generation canary (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v11-canary.ts --execute` makes at most two `gpt-5.6-terra` calls on a synthetic NYC senior-IC Brain that permits relocation: an initial generation and a regeneration from synthetic `poolEvidence` that carries the measured hard constraints. It writes closed-token evidence to [`evidence/a5-23/strategy-generation-v11-canary-run-*.json`](evidence/a5-23/). Runs 1 to 4 used earlier drafts and failed: regeneration changed the hard constraints or dropped the ranked route, the relocation route was missing and a hard leaf was left unlinked. The pool evidence now carries the exact hard constraints and each route's kind, and the prompt requires both unchanged, a relocation route whose intent names relocation and explicit linking. Runs 5, 6 and 7 of the final template passed both cases consecutively at about 12.6k to 13.0k input and 5.2k to 8.4k output tokens per call. Every final-streak output had one ranked route, a relocation route, complete founder, executive and management exclusion families, nine hard constraints kept byte-for-byte across regeneration, every hard leaf linked, and filtered routes with distinct orders.

| Prompt         | Id                                     | Template sha256                                                    | Schema hash                                                        |
| -------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v11 | `a4000000-0000-4000-8000-000000000013` | `ddade1d9bb3b1bc30fb402e944c20e35ada791b99fb7b3b2dcfbdffb276643d8` | `46d2f6dc41851cbe2bbcff773253e9c90602a7302bac75fdfc1371fcadf1bf95` |
| Agent v7       | `a4000000-0000-4000-8000-000000000014` | `4e73ce28a3fe032effea0049f8b2e2ba5e754f58b2520ad5aee81cc77728ef54` | `68d29dd32ce3b00e8b5884058aa76bb37c593950e4bbcc0fcfe47edb7e6bee6f` |

Expansion v4 and feedback review v4 cannot express a ranked route, so a Strategy expansion or feedback proposal over a ranked base must not be confirmed until those prompts gain ranked-route schemas.

Each remaining item needs its own task approval:

1. **String AI ranked-route acceptance.** Locally activate generation v11 and agent v7 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-000000000013 a4000000-0000-4000-8000-000000000014 --confirm-reviewed-local`, set `A5_RANKED_ROUTE_ENABLED=1` in the local workflows process only, regenerate the String AI Strategy, request one 100-row Run and record per-route returned counts and fit tiers in the plan's acceptance log.
2. **Hosted activation.** Release `20260912140000` to `20260912140200` in order; the web runtime requires `20260912140100` and the worker `20260912140200`. Keep `A5_RANKED_ROUTE_ENABLED` unset until item 1 passes.

## PRO-184 route pool refinement and preflight pacing

PRO-184 fixes two Phase 2 defects. Pool refinement now counts every route of a candidate, and the persisted version records each route's pool as measured or unmeasured. The indexed-value preflight now waits out a cooldown inside one Member action. Migration `20260912174000` ships the route pool table and the admission progress fields. No prompt, gate or hosted setting changed.

**Live Crust verification (2026-09-12, `node --conditions=react-server --import tsx scripts/providers/a5-strategy-pacing-canary.ts`).** Four bounded, journaled packets spent 0.18 reported credits: two runs of three back-to-back `limit: 1` route probes through the reviewed probe adapter. The free balance went from 314.18 before the first probe to 314.00 after the last. Seven autocomplete calls were free. Every request is in the shared spend log. Evidence holds counts, closed tokens and numeric rate headers only: [route probes](evidence/pro-184/route-probes.json), [region autocomplete](evidence/pro-184/region-autocomplete.json), [route probes recheck](evidence/pro-184/route-probes-recheck.json) and [region autocomplete recheck](evidence/pro-184/region-autocomplete-recheck.json).

| Question                              | Account evidence                                                                                                                                                                                       | Change made                                                                                                                                                                              |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Search pacing for back-to-back probes | Three probes sent with no gap all answered 200, with `x-ratelimit-limit` 30, `x-ratelimit-remaining` 29, 28 and 27, `x-ratelimit-reset` 60 or 59 and no `Retry-After`. Totals: 24,629, 6,147 and 1,808 | The probe adapter reports the reset as a cooldown only when the window is spent (remaining 0), unreported or refused (429). On the recheck the same probes reported no cooldown          |
| Autocomplete pacing                   | Every answer carried `x-ratelimit-limit` 300, remaining 299 and reset 60, with no `Retry-After`. A call made inside that reported reset still answered 200 (remaining 298)                             | The same rule in the autocomplete adapter. Before it, the application waited out two 60 s resets and finished three region values in one action (122 s). After it, the action took 3.0 s |
| What the wait budget must accommodate | Only a spent window or a 429 holds the shared permit, plus the reviewed 2 s Search and 1,334 ms autocomplete spacing                                                                                   | Refinement waits up to five backed-off waits and 130 s per route, and uses a reported cooldown as the next wait. Preflight waits up to 150 s per action                                  |

PRO-187 moved every other sourcing Crust adapter to the same rule; see [PRO-187 Crust rate-window cooldown](#pro-187-crust-rate-window-cooldown). The Outreach-lane contact enrichment adapter still reads every reset as a cooldown.

Each remaining item needs its own task approval:

1. **String AI regeneration check.** With `A4_STRATEGY_POOL_PROBE_ENABLED=1` in the local workflows process only, regenerate the String AI Strategy. Confirm that every route is counted, that a route above 50,000 triggers regeneration, and that the Filters block shows each route's pool. Then check the three region values in one action.
2. **Hosted activation.** Release `20260912174000`. The web and worker runtimes both require it: the workspace read returns `generationRoutePools`, and completion records route pools.

## PRO-187 Crust rate-window cooldown

Crust sends `x-ratelimit-reset` on every Search and autocomplete answer while requests remain, and it answers calls made inside that reset. PRO-184 stopped the pool probe and autocomplete adapters from reading it as a cooldown. PRO-187 applies the same rule to every other sourcing Crust adapter through one shared parser, `readCrustReceiptMetadata` and `crustEnforcedCooldownMs` in `packages/integrations/src/crust/metadata.ts`. The reset is a cooldown only when `x-ratelimit-remaining` is 0, missing or malformed, or the answer is a 429.

The rule covers professional Search on indexed, ranked and company-cohort routes, candidate import lookup, the signal and pool probes, and Person Enrich (Stage 2, manual and the GitHub follow-up). It also covers employer-facts Company Search and Company Enrich, cohort Company Search, autocomplete and capability discovery. Settlement still persists whatever cooldown the adapter reports into the shared token and endpoint gates, so the SQL pacing functions needed no migration. Real 429s, paid-call fences, idempotency and `rate_wait` backoff are unchanged. No gate, prompt or hosted setting changed.

**Live Crust verification (2026-09-12, `node --conditions=react-server --import tsx scripts/providers/a5-rate-window-canary.ts`).** One bounded, journaled packet sent two identical `limit: 1` Searches back to back through the reviewed professional Search adapter. It spent 0.06 reported credits: the free balance went from 314.00 before the first Search to 313.94 after the second. Every request is in the shared spend log. Evidence holds numeric rate headers, closed outcome tokens and counts only: [Search rate window](evidence/pro-187/search-rate-window.json).

| Question                                   | Account evidence                                                                                                                                                                        | Change made                                                                                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Back-to-back professional Search           | Both Searches answered 200 with no gap: `x-ratelimit-limit` 30, `x-ratelimit-remaining` 29 then 28, `x-ratelimit-reset` 60 then 59, no `Retry-After`, 30 milli-credits and one row each | The Search adapter reported no cooldown for either answer, so the second admission waits only for the reviewed 2 s Search spacing                          |
| Account endpoints and capability discovery | `/account/endpoints` and `/account/credits` answered 200 with no rate headers, before and after                                                                                         | Discovery applies the same rule; with no reset reported it never waits between its two reads                                                               |
| Headers not observed live                  | A spent window and a 429 were not provoked, to stay inside the spend cap                                                                                                                | Adapter and admission tests cover a spent window, a missing remaining count and a 429 for every adapter; each still holds the gates for the reported reset |

**Follow-up for the Outreach lane.** `packages/integrations/src/outreach/crust/index.ts` (contact enrichment) and `packages/integrations/src/outreach/crust/account.ts` still read the reset with the raw `readCrustMetadata`. Contact enrichment reports every reset as `retryAfterMs`, and `private.release_enrichment_permit` holds `app.enrichment_call_gate` and `app.crust_token_rate_gate` for it, while the legacy account adapter waits for it before its credits read. Those adapters belong to the Outreach lane and are unchanged. Their owner should move them onto `crustEnforcedCooldownMs`.

## A5-24 company-first routes (require approval)

A5-24 (PRO-174) adds `company_cohort` routes to Filters V3 and resolves each route's company cohort before its person Search. Migrations `20260912170000` to `20260912170200` ship source, local synthetic evidence and synthetic OpenAI canary evidence only; `A5_COMPANY_COHORT_ROUTE_ENABLED` stays unset everywhere.

**Why the existing `company` endpoint.** A cohort Company Search requests the employer-facts Search projection, so the Search tier of the probe-recorded `employerFactsAdmissionV1` proof already covers every response field it reads, and the `company` endpoint permit and shared token gate already pace Company Search at 30 requests a minute. A separate `company_search` endpoint would duplicate that permit without a different grant or rate; attempts are distinguished by work kind `company_cohort` and route ordinal instead.

**Live Crust verification (2026-09-12, `node --conditions=react-server --import tsx scripts/providers/a5-company-cohort-canary.ts`).** Six bounded, journaled packets spent 0.39 reported credits (balance 317.81 before the first billed request, 317.42 after the last); every request is in the shared spend log. Evidence holds HTTP statuses, reported milli-credits, totals, row counts, JSON kinds and match counts only: [company cohort account shapes](evidence/a5-24/company-cohort-account-shapes.json). The three cohort inputs were public company domains; returned company identifiers were passed between cases on the operator console only.

| Question                       | Account evidence                                                                                                                                                                                                                                                           | Change made                                                                                                                                                                                                                           |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Company Search filter columns  | An unknown column is refused as "Unsupported columns in conditions" with no supported list and no billing; twelve candidate columns were accepted beside an impossible identity (zero rows, unbilled)                                                                      | The compiler uses `basic_info.name`, `basic_info.primary_domain`, `taxonomy.professional_network_industry`, `headcount.total`, `headcount.growth_percent.{3m,6m,12m}`, `revenue.acquisition_status` and `funding.last_fundraise_date` |
| Anchor group, bounds and order | An or-group of name and domain anchors with a headcount bound returned 3 of 11 companies for 0.09 credits; an industry anchor with headcount, 6-month growth and fundraise bounds returned 2 of 72 for 0.06; `headcount.total desc, crustdata_company_id asc` was accepted | None                                                                                                                                                                                                                                  |
| Acquisition vocabulary         | Company autocomplete for `revenue.acquisition_status` returned no suggestions                                                                                                                                                                                              | The vocabulary stays the `acquired` token A5-19 observed                                                                                                                                                                              |
| Current cohort person path     | `experience.employment_details.current.company_id in [three ids]` beside a title filter: total 1,590; three of three sampled people were currently at a cohort company                                                                                                     | None                                                                                                                                                                                                                                  |
| Recently-left person path      | `experience.employment_details.past.company_id in [three ids]` with `experience.employment_details.end_date` on or after a date twelve months earlier: total 759; three of three sampled people had a past cohort employment                                               | Recorded: the end date is the all-employment path (the account refuses `past.end_date`), so it is not correlated to the cohort employment                                                                                             |

**OpenAI generation canary (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v12-canary.ts --execute` makes at most two `gpt-5.6-terra` calls on A5-23's synthetic NYC senior-IC Role Brain beside a synthetic Company Brain that names fictional competitor and talent-source companies: an initial generation and a regeneration from synthetic `poolEvidence` that carries the measured hard constraints and each route's kind. It writes closed-token evidence to [`evidence/a5-24/strategy-generation-v12-canary-run-*.json`](evidence/a5-24/); company names never leave the analysis. Run 1 used an earlier draft that allowed but did not require the route, and both of its cases proposed no company cohort route. The final template requires exactly one recently-left company cohort route when a Company Brain item names such companies. Runs 2, 3 and 4 of the final template passed both cases consecutively at about 13.7k to 14.2k input and 5.6k to 8.1k output tokens per call. Every final-streak output had four routes with a ranked route, a relocation route, distinct filtered orders and complete founder, executive and management exclusion families, plus exactly one `recently_left` company cohort route anchored on a company name written in the Company Brain, with no provider identifier and a company limit of 1; every regeneration kept the cohort route and every hard constraint byte for byte. Each regeneration dropped the initial cohort's acquisition bound, so cohort bounds are not yet held stable across pool feedback.

| Prompt         | Id                                     | Template sha256                                                    | Schema hash                                                        |
| -------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v12 | `a4000000-0000-4000-8000-000000000015` | `3e523fb92365cc5555dcda5b2a758fb2922171f346a40d31611dd8d7f747238a` | `bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc` |
| Agent v8       | `a4000000-0000-4000-8000-000000000016` | `9b787b94d00d4542f6f912d1b54b2f51cb26232572103c70a6ed2d230e20c5f0` | `422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9` |

Agent v8 has no live canary; its rebuild, schema and grounding refusal are covered by source tests. Expansion v4 and feedback review v4 cannot express a company cohort route, so a Strategy expansion or feedback proposal over a base with one must not be confirmed until those prompts gain company-first schemas.

Each remaining item needs its own task approval:

1. **String AI cohort acceptance.** Locally activate generation v12 and agent v8 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-000000000015 a4000000-0000-4000-8000-000000000016 --confirm-reviewed-local`, set `A5_COMPANY_COHORT_ROUTE_ENABLED=1` with the Crust key after the shared probe has recorded a fresh `employerFactsAdmissionV1`, approve a Strategy with one cohort route, request one 100-row Run and record the cohort outcome, company count, the route's provider total and returned, ingested and cross-route duplicate counts in the plan's acceptance log.
2. **Pool estimate.** A route estimate still counts a cohort route's person template, an upper bound before the cohort narrows it. PRO-184 settles this for generation refinement: a too-broad cohort count never asks for a regeneration, a too-narrow one still does, and the Filters block labels the count as an upper bound.
3. **Hosted activation.** Release `20260912170000` to `20260912170200` in order; the web runtime requires `20260912170100` and the worker `20260912170200`. Keep every A4/A5 gate and prompt unchanged until item 1 passes.

## PRO-186 Search-resolvable criteria, stable cohort bounds and company-first proposals (require approval)

PRO-186 seeds four inactive prompt rows in migration `20260912180000`. Generation v13 and agent v9 are chained from v12 and v8 with their unchanged company-first provider schemas and form their own reviewed activation set. Expansion v5 and feedback review v5 are chained from v4 with the company-first route schema, so an after-state can keep ranked and `company_cohort` routes. No prompt or gate was activated, no Crust request was made and nothing was persisted.

| Prompt             | Id                                     | Template sha256                                                    | Schema hash                                                        |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v13     | `a4000000-0000-4000-8000-000000000017` | `6ac42eba097dcaf9bf9d64f727a421ed8172037c381e21d74b51eacf505e96e1` | `bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc` |
| Agent v9           | `a4000000-0000-4000-8000-000000000018` | `46d13babde426039cf8d20d61127fead7ed5fff1a58ae50e73bedae4e79db127` | `422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9` |
| Expansion v5       | `a5120000-0000-4000-8000-000000000005` | `06c0cc6f2702527897143837ba7ed9534e7c86bdfba9e1d0ca6b2c24c3210d8f` | `388707b44c82190d9171c5560208425ab0fbff5b430d491e36ada9bacf377637` |
| Feedback review v5 | `a5130000-0000-4000-8000-000000000005` | `8f83d97ad138e597ede9204084ff37ec94e29521753c6859a7c740ea4b166d31` | `8c441e9197f965a20b8b6b3a282719210cf2f9e686bb87ff20206faa9ea9c83b` |

**Why.** The [PRO-185 audit](evidence/pro-185/criteria-resolvability-audit.md) found that the Strategy prompt wrote 12 of 13 String AI criteria as prose. v13 writes each structured fact a Brain item states as its own criterion in the audit's phrasings, keeps prose criteria separate and caps the block at 12 items. Every A5-24 regeneration also dropped the cohort route's acquisition bound, because pool evidence carried no company query. Regeneration pool evidence now carries each cohort route's `companyCohort`, and v13 returns it exactly unless that route is too narrow. v13 also sets a cohort bound only when a Brain item states it for every company the route targets.

**Pool feedback after PRO-184.** A cohort route's count is its person template before the Run narrows it, so it is only an upper bound. PRO-184's refinement never regenerates for a too-broad cohort count and does regenerate for a too-narrow one. v13 matches that: a `too_broad` or `within_range` band never changes a cohort route, and a `too_narrow` band allows exactly one named change (broaden the child filters, raise `leftWithinMonths` toward 24, raise `companyLimit` or remove one bound).

**OpenAI generation canary (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v13-canary.ts --execute` makes at most two `gpt-5.6-terra` calls on A5-24's synthetic NYC senior-IC Role Brain and fictional competitor Company Brain: an initial generation and a regeneration whose pool evidence marks the first non-cohort route and the cohort route too broad and carries the measured hard constraints, route kinds and cohort. Beyond every v12 check, a case passes only with at least three weighted criteria resolvable on Search under classifier `strategy-criterion-evidence-v3`, including a location, a seniority and a title criterion, and a regeneration must keep every hard constraint and the cohort route's employment, recency and company query exactly. Evidence is in [`evidence/pro-186/`](evidence/pro-186/) as closed tokens, counts and usage; company names never leave the analysis.

| Runs  | Template sha256 (prefix) | Outcome                                                                                                                                                                                                                                                                               |
| ----- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–4   | `47bb0924`               | Runs 2 and 3 passed; runs 1 and 4 refused as `strategy_employment_correlation_required` and `strategy_route_invalid`                                                                                                                                                                  |
| 5     | `81e69ec6`               | Refused as `strategy_grounding_invalid`; the regeneration exceeded the 40-leaf limit                                                                                                                                                                                                  |
| 6     | `3ee5a193`               | Refused as `strategy_employment_correlation_required`                                                                                                                                                                                                                                 |
| 7–9   | `f42869bb`               | Runs 7 and 8 passed; run 9 refused as `strategy_employment_correlation_required`                                                                                                                                                                                                      |
| 10–12 | `5d850cfa`               | Run 12 passed; runs 10 and 11 omitted the ranked route                                                                                                                                                                                                                                |
| 13–24 | `6ac42eba` (final)       | Runs 13, 14, 16, 17, 19 and 21 to 24 passed, 21 to 24 consecutively; run 15's regeneration refused as `strategy_employment_correlation_required`, run 18's initial generation had no resolvable title criterion, and run 20's initial call ended in `provider_timeout` with no output |

Each draft change named a failure: a smaller criteria block and self-checks for route shares, the leaf limit and grounding checksums, an explicit same-employment rule with an example, and a self-check that the ranked, relocation and cohort routes the earlier amendments require are still present. On the final template, 9 of 12 runs passed, the last four consecutively. Passing cases had 4 to 6 of 9 to 11 weighted criteria resolvable on Search (location, relocation, seniority, tenure and title kinds), against 1 of 13 for the String AI Strategy. All ten passing regenerations kept every hard constraint byte for byte and the cohort route's employment, recency and company query exactly, with no bound set. Completed calls used about 14.8k to 15.3k input and 6.4k to 8.6k output tokens.

**OpenAI proposal canary (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-proposal-v5-canary.ts --execute` makes one expansion and one feedback-review call through the production adapters (`gpt-5-mini`, 4,000 output tokens, 30-second deadline) on a synthetic Strategy with a filtered, a ranked and a company cohort route, a location boundary and a management exclusion. A case passes when the output matches the pinned schema, domain validation accepts it (including the firm-constraint warning rule), its ranked query words and cohort companies are grounded, and no ranked or cohort route is dropped or re-kinded. On the final v5 templates (runs 3 to 6), expansion passed 1 of 4 (a grounded criteria change that kept every route kind), timed out twice at the 30-second deadline and returned an invalid output once. Feedback review passed 3 of 4: two no-change results and one Filters and Criteria change with an acknowledged `firm_constraint_changed` warning; the fourth timed out. `--diagnose` drives the same adapters through a transport that records only elapsed time, status and contract issue paths. Its two runs on earlier drafts measured 19.8 and 23.6 seconds for expansion and 26.0 and 33.7 seconds for feedback review. They also found an unsorted `hardConstraintFilterIds` list and a missing firm-constraint warning, which the final v5 sentences on sorted ids and warnings address.

**Release blocker: proposal latency.** The expansion and feedback-review adapters allow 30 seconds and 4,000 output tokens. The synthetic Strategy here is far smaller than a real one, yet successful calls took 20 to 34 seconds. A real Strategy's complete after-state is likely to time out or reach the output cap. Changing the deadline, output cap or purpose cost policy is its own reviewed change, and it must land before expansion or feedback review v5 is activated.

Each remaining item needs its own task approval:

1. **String AI v13 acceptance.** Locally activate generation v13 and agent v9 through `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-000000000017 a4000000-0000-4000-8000-000000000018 --confirm-reviewed-local`, regenerate the String AI Strategy with `A4_STRATEGY_POOL_PROBE_ENABLED=1` in the local workflows process only, classify its criteria under classifier v3, then request one Run and record the resolvable criterion count, Tier 1/2 counts and median coverage in the plan's acceptance log.
2. **Proposal latency.** Decide the expansion and feedback-review deadline and output cap, rerun `strategy-proposal-v5-canary.ts`, and only then activate expansion and feedback review v5 through a hash-verified migration-owner transaction. PRO-195 (below) settles this: activate the compact v6 prompts and their invocation policy instead of v5.
3. **Hosted activation.** Release `20260912180000` after `20260912174000`. It changes no runtime minimum revision.

## PRO-195 proposal deadline, output cap and compact v6 prompts (require approval)

Migration `20260912200000` seeds inactive expansion v6 and feedback review v6, chained from v5, and one immutable `app.sourcing_strategy_ai_invocation_policies` row per prompt. No prompt or gate was activated, no Crust request was made and nothing was persisted.

| Prompt             | Id                                     | Template sha256                                                    | Schema hash                                                        | Invocation policy                                      |
| ------------------ | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ | ------------------------------------------------------ |
| Expansion v6       | `a5120000-0000-4000-8000-000000000006` | `6689c3f51e2d651b48e117c26193bcd35ef70be1fae9caa3bd407f439a232bf2` | `e668855634aa22b7c9ecdbf663a239d4767c537589e188edcf44149e09907ffb` | `a5-strategy_expansion-gpt-5-mini-2026-09-12-v2`       |
| Feedback review v6 | `a5130000-0000-4000-8000-000000000006` | `50926aa952985c67eee4012339ee19ad0c2227bd7bcb418659e7ebc438224aaf` | `5a0666b23a5ca8cf58de04447aeef80c5367de394dcb2978a2fce796460ac31a` | `a5-strategy_feedback_review-gpt-5-mini-2026-09-12-v2` |

**Measurement (2026-09-12, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-proposal-latency-canary.ts` runs one capability at a time on a String AI-sized synthetic Strategy: a ranked, two filtered and one company cohort route, nine hard constraints (location and the management, founder and executive title families), twelve weighted and three hard-exclude criteria, 8.2 KB canonical, and a corpus of fifty feedback events for review. `--diagnose` drives the production adapter through a transport with a 240-second deadline, optionally a raised output cap or another reasoning effort, and records elapsed time, token usage and closed contract issue paths. `--execute` calls the production adapters with the limits the prompt's policy pins. Evidence is in [`evidence/pro-195/`](evidence/pro-195/) as closed tokens, timings and counts.

| Configuration                                                                           | Expansion: passed, wall p50 / max, output max | Feedback review: passed, wall p50 / max, output max |
| --------------------------------------------------------------------------------------- | --------------------------------------------- | --------------------------------------------------- |
| v5 complete after-state, low reasoning (diagnose runs 1–2)                              | 1 of 10, 36.3 s / 43.6 s, 4,138 tokens        | 2 of 6, 61.7 s / 70.9 s, 5,147 tokens               |
| v5, minimal reasoning (feedback-review run 2)                                           | not run                                       | 0 of 4, 44.5 s / 50.9 s, 4,399 tokens               |
| compact draft, medium reasoning (expansion run 9, feedback run 8)                       | 2 of 6, 36.6 s / 49.4 s, 5,127 tokens         | 6 of 6, 96.5 s / 107.9 s, 7,954 tokens              |
| final v6, production adapters (`execute-*-v6-run-2`)                                    | 4 of 5, 37.8 s / 44.6 s, 3,208 tokens         | 4 of 5, 43.6 s / 51.8 s, 4,529 tokens               |
| final v6, diagnose (`diagnose-expansion-v6-run-1`, `diagnose-feedback-review-v6-run-2`) | 5 of 6, 31.5 s / 36.6 s, 2,938 tokens         | 5 of 6, 47.2 s / 56.7 s, 5,297 tokens               |

Output tokens include reasoning tokens. Diagnose runs used a concurrency of two, as the workers do, and execute runs one call at a time.

**Findings.** Output size, not reasoning, set the latency. A complete after-state was 3,600 to 5,100 output tokens, of which reasoning was 256 to 1,408, at roughly 70 to 100 tokens a second. Minimal reasoning removed the reasoning tokens, but feedback review still took 44 to 51 seconds and its outputs got worse (empty reasons, wrong changed blocks). Medium reasoning doubled feedback-review latency without making expansion more valid. The invalid outputs were prompt problems rather than refusals. Removing the seniority leaf left a `same_employment` predicate with one leaf (every v5 expansion failure). The others were a repeated enum label, a criterion ordinal gap, an exclusion placed inside root, a positive employment leaf used as a hard constraint, a reused id, an unsorted `hardConstraintFilterIds` list, a missing `firm_constraint_changed` warning and a dropped cohort route.

**Final configuration.** v6 answers an unchanged Filters or Criteria block as null, which the adapter restores from the exact base before validation, and names the Filters edits that validate and each rule above. The adapters send the compact schema only for the exact v6 schema hash, with `gpt-5-mini`, low reasoning, strict Structured Outputs, `store: false`, no tools and no SDK retry. The policy pins a 150-second deadline, a 16,000-token output cap and a 240-second claim lease. Across eleven final-template calls per capability, expansion passed nine and feedback review nine. In the production-adapter runs, expansion samples 3 to 5 and feedback-review samples 1 to 3 passed consecutively. The slowest call took 56.7 seconds and the largest output was 5,297 tokens, which leaves 2.6 and 3.0 times headroom. A Strategy can reach 20 criteria and 40 filter leaves, about twice this base. Each residual failure settled as `invalid_output`: a one-leaf `same_employment` predicate from expansion, and a hard-leaf partition error from feedback review. Domain validation refuses both, and manual editing and the one Member-authorized replacement stay available.

The draft history is kept. Diagnose runs 3 and 4 of both capabilities were refused with HTTP 400 before any model work, because the draft harness sent an undefined schema. Expansion runs 5 to 10 and feedback-review runs 4 to 9 measured successive draft amendments. The `*-v6-run-1` files used the seeded v6 text before the sorted-id example and the root-child rule were added. The final text passed 4 of 5 in each production-adapter run.

**Deadline, lease and late results.** The 60-second settlement margin plus the 150-second deadline fits inside the 240-second lease, which stays below the claim function's 300-second bound and the Inngest serve route's 300-second `maxDuration`. A result inside its deadline settles under its own claim. A claim that expires (for example after a worker crash) is reclaimed, and its processing AI run fails closed as `provider_call_ambiguous`. A claim whose lease cannot outlive the pinned deadline plus a minute is refused as `configuration_unavailable` before the paid-call reservation. A worker that receives unreviewed limits settles `configuration_unavailable` without a call. Earlier prompts keep the v1 policy: 30 seconds, 4,000 tokens and a 40 milli-USD reservation. v6 reserves 64 milli-USD: 128,000 input tokens at $0.25 and 16,000 output tokens at $2 per million.

Each remaining item needs its own task approval:

1. **Release the migration before the worker.** Release `20260912200000` after `20260912180000`. The workflows runtime now requires it (`WORKER_MIN_SCHEMA_REVISION`) because claims carry the pinned deadline; the web runtime minimum is unchanged.
2. **Deploy the 240-second claim.** A worker built before PRO-195 claims for 120 seconds, which the v6 policy refuses. Never activate v6 before the new workflows deployable is live.
3. **Activate v6 as one set.** Activate expansion v6 and feedback review v6 through a hash-verified migration-owner transaction that retires any active expansion or feedback-review prompt. Confirm `private.sourcing_strategy_ai_cost_policy` returns schema version 2 with a 150,000 ms deadline, 16,000 output tokens, a 240-second lease and 64 milli-USD for each.
4. **Gates.** Set `A5_STRATEGY_EXPANSION_AI_ENABLED=1` and `A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED=1` only in the approved environment, with the workflows OpenAI key.
5. **Do not activate expansion or feedback review v5.** Their 30-second, 4,000-token policy cannot hold a String AI-sized after-state.

## PRO-203 company cohort person pools, route allocation and generation refusal causes (require approval)

PRO-203 adds migrations `20260913150000` (cohort person-pool probe and route allocation), `20260913150100` (generation refusal causes and refinement retries) and `20260913150200` (inactive generation v14 and agent v10). No prompt or gate was activated. The person-pool probe needs no new gate: `A5_COMPANY_COHORT_ROUTE_ENABLED=1` plus the Crust key selects it, and Runs requested before `20260913150000` pin no probe ceiling and keep their planned limits.

**Why.** The end-state String AI Run (PRO-183, Run 8) resolved a recently-left company cohort of six companies, but its person Search matched no one. The route's template ANDed a region, five title anchors, a job function, nine exclusions and a past company within twelve months, and nothing measured that narrowed request. Its 30-row share was lost and the Run returned 68 of 100. The first v13 generation was refused as `strategy_sources_invalid` with no stored sub-code. A pool-feedback regeneration was refused as `strategy_anti_pattern_coverage_invalid`, so the loop silently kept a ranked route above 50,000. A synthetic diagnostic on the v13 template reproduced the second refusal in 2 of 4 regenerations. Each refused output had exactly 12 criteria and no penalty criterion left for the one anti-pattern hard constraints cannot express. v13's 12-item cap and its rule against a criterion that repeats a hard constraint's exclusion let a regeneration drop that penalty. The validator's refusal is correct, so v14 changes the prompt instead: anti-pattern coverage outranks the cap, and regeneration pool evidence now carries the measured candidate's hard_exclude and penalty criteria (`coverageCriteria`).

**Live Crust verification (2026-09-13, `node --conditions=react-server --import tsx scripts/providers/a5-cohort-person-probe-canary.ts --execute --request-checksum 1f578366de6670febc6a897ec083dc28748d2f844789e2a77150a28e939f928b`).** One bounded packet spent 0.15 reported credits; the free balance went from 229.50 to 229.35. The packet resolved a three-company recently-left cohort through the production cohort compiler (0.09). It then sent two `limit: 1` probes (0.03 each) through the production pool-probe adapter, each built with `buildStrategyPoolProbeRequest` over a production-compiled `company_cohort` route template with the cohort condition appended as the last outer AND condition. That is the request `private.admit_company_cohort_person_probe` builds. Both requests passed the adapter's request schema, and both answers returned `total_count` with known usage. On the same cohort, a narrow template (region, a five-title set and a current Engineering function in one employment) counted 16 people. A broad template (region and one core title family) counted 54, about 3.4 times as many, which is why v14 keeps a cohort child to its location boundary and one core title family. Every request is in the shared spend log. Evidence holds counts and closed tokens only: [cohort person probe](evidence/pro-203/cohort-person-probe-canary-run-1.json). That run came from the uncommitted draft. The committed command additionally requires `--source-sha <HEAD>` and verifies the reviewed source, like the other A5 canaries, before it claims the journal or reads a credential.

| Prompt         | Id                                     | Template sha256                                                    | Schema hash                                                        |
| -------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v14 | `a4000000-0000-4000-8000-000000000019` | `4c29887d4fd1e5017eea78f78bb25a63e7f02ecd46b5895186b5e2e564f94a2a` | `bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc` |
| Agent v10      | `a4000000-0000-4000-8000-000000000020` | `677d3d3248982557f83bc757b9fb7036e977955fb544aeaae079ca6d31970a12` | `422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9` |

**OpenAI generation canary (2026-09-13, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v14-canary.ts --execute` makes three `gpt-5.6-terra` calls per run. The input is A5-24's synthetic NYC senior-IC Role Brain and fictional competitor Company Brain, plus a fourth anti-pattern that title filters cannot express. The calls are an initial generation, a pool-evidence regeneration whose evidence marks the ranked and cohort routes too broad and carries `coverageCriteria`, and a retry that also carries `previousRefusal: strategy_anti_pattern_coverage_invalid`. A case passes when:

- every v13 check passes and validation refuses nothing;
- every Role Brain anti-pattern is cited by a hard_exclude or penalty criterion;
- the regeneration and retry return every coverage criterion with its source keys;
- each `company_cohort` child holds only a location boundary and at most one current title family.

Evidence is in [`evidence/pro-203/`](evidence/pro-203/) as closed tokens, counts and usage. Runs 5, 6 and 7 passed all three cases consecutively, at 15.5k to 16.4k input and 5.6k to 7.1k output tokens per call; run 3 passed as well. Runs 1, 2 and 4 each had one or two cases refused with structural codes v13 also produces (`strategy_grounding_invalid`, `strategy_employment_correlation_required`), which production's refusal retry now absorbs. No run refused anti-pattern coverage, and the v14 amendment was not changed between runs.

**OpenAI agent canary (2026-09-13, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-agent-v10-canary.ts --execute` sends two Member messages through the production `createOpenAIStrategyAgent` and `runStrategyAgent` with an in-memory store. The synthetic Strategy has a filtered, a ranked and a broad `company_cohort` route, and four anti-patterns covered by hard_exclude and penalty criteria. One message asks the company-first route for deeper backend experience; the other asks to shorten the Criteria block. A case passes when the answer is schema-valid, the application accepts it, it adds no function, seniority or skill leaf to the cohort child, and it keeps every anti-pattern-grounding criterion. Runs 1 and 3 on the first draft were refused as `strategy_sources_invalid`: the model cited the cohort route's child id as a Strategy item. The final amendment adds one sentence that routes and groups are not citable items. Runs 4, 5 and 6 of the final template passed both cases consecutively (one proposal and five explanations).

**Follow-up (agent confirmation), fixed by PRO-207.** Confirming an agent proposal kept an item's sources only when its canonical JSON, including `ordinal`, was unchanged (`deriveStrategyHumanGroundingV1`). A proposal that removes positive criteria listed ahead of the hard_exclude and penalty criteria would therefore reattribute those criteria to the Member message, even though v10 keeps their ids, effects and source keys. No live run produced such a proposal. Revision `20260913160000` and `deriveStrategyHumanGroundingV1` now compare a criterion by its id and content without `ordinal`, for agent, direct-edit, expansion and feedback-review confirmation, so a criterion that only moved keeps its sources. Filter leaves carry no position, and stored versions were not rewritten.

## PRO-210 route policy V2, cohort cause, past-role cohort requests and profile-stated criteria (require approval)

PRO-210 adds migrations `20260913180000` (route policy V2, the cohort-only count and its cause, the past-role recently-left template), `20260913180100` (Strategy generation AI run cost) and `20260913180200` (inactive generation v15 and agent v11). Route policy V2 is the active policy row, so new Runs pin it. The cohort-only count needs no new gate: `A5_COMPANY_COHORT_ROUTE_ENABLED=1` plus the Crust key already selects the pool-probe adapter. No prompt or gate was activated.

**Why.** In the PRO-206 re-run (Run 9), a recently-left cohort resolved six companies and its narrowed person pool counted 0, so its share was released with no cause recorded. Separately, four routes at the 25-row minimum were each planned at 25 rows for shares of 35, 30, 15 and 20.

A route-count cap cannot fix the second defect: floor(100 / 25) is already the four-route maximum, and any share below 25 percent is pinned at 25 rows. A share is at least 10 percent and a batch at least 100 rows, so V2's 10-row minimum lets every valid share be planned by its share at every batch size. A ranked route's 100-row relevance window can still move a large batch off its shares, and both panels warn when it does.

**Recently-left cohort requests.** The account refused `experience.employment_details.past.end_date` in A5-20, so the end date stays on the untensed path. Crustdata's published person-search reference says a plain `and` group over one nested employment array matches a single employment. That would bind `experience.employment_details.company_id` and `end_date`, and optionally a title, to the cohort job.

V2 does not send that form. It keeps the verified `past.company_id` plus untensed `end_date` condition, which is not bound to the cohort employment. It rewrites every current-title include in the template (phrase, all words or set) to `experience.employment_details.past.title`; title exclusions keep their current-title fields. The PRO-213 counts below confirm that choice.

**Live Crust verification, run 1: blocked by the acceptance reserve (2026-09-13).** `node --conditions=react-server --import tsx scripts/providers/a5-recently-left-cohort-canary.ts --execute --source-sha 79e9500229a44522944f76c7cce2f186d2f5c15a --request-checksum 52600116615bbbd85c4fedb15e642e11e1e6652b769a1f42221b1071ee4da4f6` read the free balance first. It was 139.65 credits, below the then 200-credit acceptance reserve, so the canary stopped as `reserve_protected` before any Company Search or Person Search count and spent nothing ([report](evidence/pro-210/recently-left-cohort-canary-run-1.json)).

**Live Crust verification, PRO-213 (2026-09-13, bounded).** The epic brief then lowered the acceptance reserve to 95 credits. The canary now counts the exact requests a route policy V2 Run stores, under the new journal case `recently_left_cohort_live_shape`, with a 500 milli-credit ceiling. `node --conditions=react-server --import tsx scripts/providers/a5-recently-left-cohort-canary.ts --execute --source-sha 130cf9df2624efa3f636246c4381183d414bf1b3 --request-checksum 19ef5fc74b96ce430e12711b17c5efeb4cff44f32278c26fd1232b00d3210d95` spent 0.42 credits (balance 139.65 before, 139.23 after; [report](evidence/pro-213/recently-left-cohort-live-shape-run-1.json)). The six-domain synthetic web-data cohort resolved six companies for 0.18 credits. Ten `limit: 1` Person Search counts followed at 30 milli-credits each; the two zero totals were not billed.

| Count                             | Request                                                                                | Total |
| --------------------------------- | -------------------------------------------------------------------------------------- | ----: |
| `past_company_only`               | `past.company_id` in the cohort                                                        | 1,252 |
| `production_cohort_condition`     | V2 cohort-only count: `past.company_id` and untensed `end_date` on or after 2025-09-13 |   388 |
| `same_employment_condition`       | untensed `company_id` and `end_date` in one group                                      |   198 |
| `split_employment_groups`         | the same two leaves in two outer groups                                                |   198 |
| `same_employment_title_condition` | untensed company, end date and title in one group                                      |    11 |
| `run9_template_us`                | V1 narrowed request: US boundary, current-title phrase, title exclusions, cohort       |     9 |
| `compiled_v2_template_us`         | V2 narrowed request: the same template with the phrase on `past.title`                 |    20 |
| `compiled_v2_template_nyc`        | V2 narrowed request inside New York, New Jersey and Connecticut                        |     0 |
| `bound_title_template_us`         | US boundary, title exclusions, and company, end date and title in one untensed group   |     6 |
| `bound_title_template_nyc`        | the bound form inside New York, New Jersey and Connecticut                             |     0 |

What the counts show:

- **The V2 past-role request returns people.** In a US boundary it counts 20 against 9 for the Run 9 current-title request, with the current-title exclusions still applied.
- **The cohort cause is recorded correctly.** Inside the String AI boundary the V2 narrowed count is 0 while the cohort-only count is 388, which is at or above V2's 10-row minimum. `private.allocate_sourcing_run_routes` therefore records `template_excludes_cohort`: these cohort companies' people are outside that location, not missing from the cohort. `cohort_pool_below_minimum` needs a cohort-only count below 10.
- **The end date cannot be bound to the cohort employment through the published form.** The untensed company and end date count 198 in one group and 198 in two, so the group does not correlate them. The untensed `company_id` also matches fewer people than `past.company_id` with the same recency (198 against 388), so it is not a past-employment match to bind. The bound title form counts fewer people than V2 as well (6 against 20 in the US).

V2's cohort condition therefore stays, and no route policy or stored shape changes. Set `A5_COMPANY_COHORT_ROUTE_ENABLED` only with that limitation in mind: the recency bound can be met by any ended employment.

| Prompt         | Id                                     | Template sha256                                                    | Schema hash                                                        |
| -------------- | -------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Generation v15 | `a4000000-0000-4000-8000-000000000021` | `f123379f7ee42e37224a705e39dcc6a13e450ca350d07b3b5ce1fb4d31fc6159` | `bf59b7c3359aa7c0c81161e726aed4a9071294d0f6cdc5ea0d0cafa2fa6a0dfc` |
| Agent v11      | `a4000000-0000-4000-8000-000000000022` | `fe2b1ec1f95293596713056ba1512179617f2ac84b629b3cf00aef35b30a7264` | `422cbab95596a8f479458b6ff2f415ac582d0762040e8729456dec1e8678a7a9` |

**OpenAI generation canary (2026-09-13, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-generation-v15-canary.ts --execute` runs PRO-203's three v14 cases: an initial generation, a pool-evidence regeneration and a refusal retry. The input is PRO-203's synthetic input plus four structural must-haves the String AI re-run left unknown after enrichment: applied AI, web data collection, reliable asynchronous systems, and owning a product on a small team. A case passes when:

- every v14 check passes and validation refuses nothing;
- location, seniority and title criteria resolve on Search under classifier v4;
- every positive criterion names a fact a Search snapshot or enriched profile states;
- every Role Brain must-have is still cited.

The last two are canary heuristics; production scoring has no such gate. Evidence is in [`evidence/pro-210/`](evidence/pro-210/): closed tokens, counts, usage, and for a criterion read as quality-only, its classifier kinds and fixed diagnostic tokens, never its text.

The final template passed runs 31, 32 and 33 consecutively. Every case had 5 or 6 of 12 to 14 weighted criteria resolvable on Search under classifier v4, and every weighted criterion enrichable by the heuristic. Calls used 16.7k to 17.7k input and 6.3k to 7.2k output tokens.

The runs before that, all kept as evidence, came from five earlier drafts and one heuristic correction:

- Runs 1–7 (two drafts) kept a quality-only positive criterion and were refused for grounding a Filters group node or for an `all` group of current-employment leaves.
- Later drafts added, in order: the rule that stated facts never become Filters leaves and that grounding names only leaves and criteria; a final self-check of every positive criterion; examples for applied AI and asynchronous systems; and a grounding item-key check in that self-check.
- Runs 23–26 on the final template each kept one quality-only criterion under the original heuristic. Its closed diagnostic tokens showed no working-style word: an industry criterion and payments-domain criteria. The heuristic now counts a criterion with any structured classifier kind, or a payments, fintech or industry word, as stated, while ownership and collaboration stay quality-only.
- Runs 29 and 30 then failed once on structural refusals v14 also produces (`strategy_employment_correlation_required` for a nested current-title and seniority `all` group, and `strategy_hard_leaf_partition_invalid`), and once on a single prose-only criterion.

Production's refusal retry absorbs those structural refusals.

**OpenAI agent canary (2026-09-13, synthetic, no persistence).** `node --conditions=react-server --import tsx scripts/local/strategy-agent-v11-canary.ts --execute` sends PRO-203's two Member messages plus a third that asks for a criterion for people who thrive owning a product end to end on a small team. A case passes when every v10 check passes and no positive criterion is added or rewritten without naming a fact a profile states.

Run 1 used a draft whose "shorten Criteria" answer rewrote all five anti-pattern coverage criteria. The final amendment says it never rewrites an existing hard_exclude or penalty criterion. Runs 2, 3 and 4 of the final template then passed all three cases consecutively, at about 15k input and 1.1k to 2.0k output tokens per call. In each run the backend and small-team cases produced proposals that kept all five coverage criteria, and the shorten case produced a grounded explanation. Evidence is in [`evidence/pro-210/`](evidence/pro-210/).

**Activation.** Activate v15 and v11 together with `pnpm local:ai:prompts -- activate a4000000-0000-4000-8000-000000000021 a4000000-0000-4000-8000-000000000022 --confirm-reviewed-local`. Generation v14 and agent v10 are the reviewed set `a4000000-0000-4000-8000-000000000019 a4000000-0000-4000-8000-000000000020`, so neither needs a manual transaction.

## PRO-216 Strategy prompt template bound and input-invalid cause

The final String AI acceptance attempt (PRO-215) activated generation v15, whose template is 51,040 characters. The generation and agent input loaders refused any template over 50,000 characters, so every claim threw about 100 ms in, before OpenAI. The worker's catch hid that cause and never released the claim, so the job cycled six leases and dead-lettered as `automatic_retries_exhausted`. No tokens or credits were spent. PRO-210's canary called the OpenAI adapter directly and never ran the loader.

- **One bound.** `strategyPromptTemplateMaximumCodePoints` (64,000, the Candidate scorer's template bound) and `strategyPromptTemplateIsLoadable` in `packages/application/src/strategy-prompt-template.ts` are the one template rule for the generation, agent, expansion and feedback-review loaders: non-empty, trimmed, NFC and at most 64,000 code points. The expansion and feedback-review loaders previously had no bound. The seeded templates are all NFC and trimmed; the largest are generation v15 (51,040), agent v11 (16,937), expansion v6 (5,738) and feedback review v6 (5,518). The proposal request byte check (template, input and schema within 128,000 UTF-8 bytes) is unchanged and still applies after loading.
- **Seeded-row guard.** `supabase/tests/101_strategy_prompt_template_bound.test.sql` fails the Database workflow when any seeded `strategy_*` template breaks that rule, and `scripts/local/ai-prompts.test.ts` fails when its bound differs from the TypeScript constant.
- **Closed cause.** A claimed input the loader refuses is a closed `input_invalid` load outcome rather than a thrown error. Generation and agent jobs fail at once, non-retryably, with `strategy_input_invalid`, which revision `20260913200000` adds to `private.fail_strategy_generation` and `private.fail_strategy_agent_turn`. The Strategy panel shows the code. A refinement cycle fails the job through the attempt that is processing. An expansion or feedback-review claim settles as `input_invalid` without a provider call. Database and driver errors still throw and retry.
- **Activation check.** `pnpm local:ai:prompts` preview and activation load each selected template and refuse with `prompt_template_unloadable` when the loader rule rejects it, before any lifecycle change.

No prompt, policy or gate was activated and no provider was called.

## A5-19 employer facts and company events

### Live shape verification (2026-09-11, PRO-175)

`scripts/providers/a5-company-canary.ts` previews by default. `--execute`
requires the clean committed source SHA and the previewed request checksum,
journals Identify, Search and Enrich attempts under
`<git-common-dir>/provena-a5-canaries/`, runs a free account preflight that
requires the exact company endpoint grant and a balance above the 200-credit
acceptance reserve, and drives Search and Enrich through the production adapter
and `executeEmployerFactsCall` against an in-memory store. Raw bodies stay in
memory; the redacted result is [live shapes](evidence/a5-19/live-shapes.json).
Paid spend was 4.09 credits: one Company Search returning three companies (0.09)
and two Company Enrich calls (2 each), each reconciled from `x-credits-used`.
The account inventory, credits and Company Identify reads were free.

Proven on the workflows-selected account:

1. `/company/search` (30 rpm, 0.03 per result), `/company/enrich` (15 rpm, 2
   base; `social_posts` +5 and `technographics` +2 are premium and never
   requested) and `/company/identify` (30 rpm, free) are granted.
   `token_limit_rpm` is unreported. `/company/professional_network/search/live`
   is not granted, so company grants are per endpoint and independent of person
   Search.
2. Company Search accepts `crustdata_company_id in [...]` with the adapter's
   dot-path `fields` and `limit` equal to the ID count, answering `companies[]`,
   `next_cursor` (a string even when every ID returned; never followed) and
   `total_count`. Headcount growth `1m`/`3m`/`6m`/`12m` are percentages,
   `funding.last_round_type` is a snake token, and a company that was not
   acquired returns an empty acquisition status, which stays unobserved.
3. The inventory names Search response grants under `companies.` while listing
   the unprefixed request paths as disabled; all ten response fields the
   adapter reads are enabled.
4. Company Enrich takes section groups, not dot paths, and answers
   `[{matched_on, match_type, matches: [{confidence_score, company_data}]}]`.
   Funding rounds are `funding.milestones[]` (`round_type`, `funding_date`,
   `date`, `amount_usd`, `is_fund`), not `funding.funding_rounds`; hiring is
   `hiring.openings_count` and `hiring.openings_growth_percent.{mom,qoq,yoy}`
   with no six-month window; news items carry `article_title`,
   `article_publish_date` and `article_url`; acquisition status is `acquired`
   or null. Enrich headcount `growth_percent.{mom,six_months,yoy}` matched the
   provider's own weekly headcount series as percentages (`qoq` was zero).
5. The requested groups also return investor names, a funding contact email and
   phone, news URLs and publishers, and recent job titles. The adapter reads
   none of them and keeps only the ten most recent headlines. Employee reviews,
   people and social posts were neither requested nor returned. One Enrich body
   was about 140 KB, mostly headcount breakdowns.

Changed as a result: the Enrich request and projection, the openings growth
conversion (`fractionToBasisPoints`), `app.employer_facts` openings columns
`job_openings_growth_3m_bp` and `job_openings_growth_12m_bp` (revision
`20260911161000`), and admission. `private.admit_employer_fact_call` now
requires the tier's `employerFactsAdmissionV1` proof, which the shared
capability probe records from the same free inventory only when that endpoint
is granted at the fixed call spacing with every read field enabled. The person
Search proof no longer admits a company call.

### PRO-205 stall fix, recovery and signal settlement (2026-09-13)

The PRO-183 end-state Run stopped employer facts after 8 of 15 Company Enrich
calls: the loop counted every admission wait against one twelve-wait budget,
and 15 rpm spacing spends one wait per call. The loop now bounds consecutive
waits (eight, reset when a call settles) inside 96 iterations, 36 settled calls
and 1,200 seconds of sleep. A worker harness reproduces the stall with fifteen
Enrich calls under 15 rpm pacing and passes only with the new bound.
Revision `20260913120000` adds the worker-only
`private.recover_sourcing_employer_facts` scan behind the five-minute
`recover-sourcing-employer-facts-v1` cron. The cron re-enters ordinary fenced
admission for idle Runs, turns expired calls into terminal `unknown` and closes
requests with no progress for thirty minutes as `employer_facts_stalled`. The
revision also makes `private.load_candidate_signal_inputs` refuse as
`employer_facts_pending`. Signals are computed once, after every request is
loaded, skipped or terminally failed. No evaluation is recomputed, and the
automatic enrichment request still follows the signals. No gate changed.

Live pacing check: `scripts/providers/a5-employer-facts-pacing-canary.ts`
previews by default and needs the clean committed source SHA, the previewed
request checksum and two public company IDs, which a free Company Identify
supplied at 0 credits. On commit `4ebb3a820daf31e9d51c91c43eac791d585df307` it
sent two Company Enrich calls back to back through the production adapter and
use case. Both answered 200 within one second, with rate-window headers of limit
15, remaining 14 then 13 and reset 60 then 59. The adapter reported no cooldown
for either call, so the workflow's next admission waits only the fixed 4-second
spacing and the resolution does not defer. It cost 4.00 credits (2.00 each,
reconciled); the free balance went from 233.50 to 229.50. Redacted report:
[company-enrich-pacing.json](evidence/pro-205/company-enrich-pacing.json).

Release order: apply migration `20260913120000` before the workflows build,
because `WORKER_MIN_SCHEMA_REVISION` is now `20260913120000`.

### Remaining before `A5_EMPLOYER_FACTS_ENABLED` is set anywhere

1. Openings growth units. The observed openings growth values are non-integer
   magnitudes below 1 against integer openings counts of at most 100, which only
   fractions can produce, but the in-memory series cross-check could not run:
   the acquired company reported no hiring data and the verification budget
   allowed two Enrich calls. Confirm the unit with one Enrich for a hiring
   company before any signal (A5-18) reads `job_openings_growth_*_bp`.
2. Release migration `20260911161000` together with the workflows build, then
   confirm the scheduled probe records `employerFactsAdmissionV1` for both tiers
   on the target account before enabling. Without it every company call is
   refused as `capability_unavailable`.
3. During the first gated Run, confirm a fifteen-ID Search chunk bills exactly
   returned × 30 milli-credits and that no Enrich body exceeds the 4 MiB bound.
4. For the feed, choose an attributed layoffs.fyi CSV export address, confirm
   its content type, size under 2 MiB and header names, then set
   `A5_COMPANY_EVENTS_FEED_ENABLED` and `A5_COMPANY_EVENTS_FEED_URL` together.
   No feed has been called.

## A5-18 signal probe follow-ups

Migration `20260911171000` and `createCrustSignalProbe` add the open-to-work and
recently-changed-jobs retrieval probes behind workflows-only
`A5_SIGNAL_PROBE_ENABLED=1` plus the Crust key; the gate is off everywhere. A
probe is one Search with `crustdata_person_id in [...]` (at most 100 accepted
identities) beside `recently_changed_jobs = true` or
`professional_network.open_to_cards in ["CAREER_INTEREST"]`,
`fields: ["crustdata_person_id"]`, reserved at 30 milli-credits per identity.
A5-20's canary proved both flag conditions are accepted as filters; it did not
prove them beside an identity `in` list.

The bounded `signal_probe_in_filter` canary seeds at most five identities from
a five-row current-title Search (V1 projection, identities kept in memory
only), then runs one production-adapter probe per flag with those identities.
It reports only closed outcomes, counts, whether every returned identity was
requested, response field names and billed milli-credits against 30 per
match; maximum 450 milli-credits with a 200-credit balance reserve. Preview:

```sh
node --conditions=react-server --import tsx scripts/providers/a5-signal-probe-canary.ts --preview
```

Preview request checksum:
`e084aa6ab6748c0368848b88ac0ea29dfce12e71e8c48545061876718f4a044b`. Execution
needs a clean committed source SHA and
`--execute --source-sha <sha> --request-checksum <checksum> --live-verification-authorized`.

**Executed 2026-09-12 (user-approved, bounded; 0.45 Crustdata credits, balance
327.10 before the first paid call and 326.65 after the last).**

- `signal_probe_in_filter` (commit `77b1d8422f9ff55e397bdb82371e1ef87f5db5f7`):
  the five-row seed returned four identities (one quarantined row) for 150
  milli-credits; both probes with `crustdata_person_id in [4 ids]` beside each
  flag were accepted, matched none and billed zero. Report:
  [signal-probe-in-filter.json](evidence/a5-18/signal-probe-in-filter.json).
- `signal_probe_matching` (commit `4989193acf6042aa90b86a4b6a32c79b72baa414`,
  checksum `df43e98704f9f0b9f0dfe42e2b57349c6ed7c31a3100d30566fb524c1deeccfd`)
  seeds five identities that already satisfy `recently_changed_jobs` through a
  fixed raw body. The recently-changed probe returned all five, each profile
  carried only `crustdata_person_id`, and billing was exactly 150 milli-credits
  (30 per match); the open-to-work probe matched none and billed zero. Report:
  [signal-probe-matching.json](evidence/a5-18/signal-probe-matching.json).

Before `A5_SIGNAL_PROBE_ENABLED` is set anywhere:

1. Done: both flag conditions are accepted beside an identity `in` list of up
   to five, return identity-only profiles and bill 30 milli-credits per match
   with zero for no match.
2. Prove the `in` operator with a realistic chunk (up to 100 identities)
   without exceeding the ticket budget; the checked chunk size of 100 is
   unproven beyond five identities.
3. Confirm the probe does not share hidden per-request minimum charges with a
   zero-match response.

## A5-18 receptivity signals follow-ups

Migration `20260911172000` seeds signal policy `candidate-signals-2026-09-11-v1`
(checksum `1d4ead807284324b2383855d8f97b0934cdfd0535e9c69c9dd5f0461d2b4025b`)
active, because signals are deterministic and call no provider; there is no
signal gate. Signals read employer facts only when `A5_EMPLOYER_FACTS_ENABLED`
selected them for the Run and read retrieval flags only when
`A5_SIGNAL_PROBE_ENABLED` did; otherwise those flags stay `unknown` and coverage
falls accordingly. Evaluations are immutable per result and policy, so a Run
executed before a gate is enabled keeps its signals; changing weights,
thresholds or inputs needs a reviewed successor policy row.

1. Run the plan's Phase 2 String AI acceptance only after this ticket merges,
   sequentially and with its own authorization. Activate the scorer v4 pair
   (not v3) before requesting the Run, because new Runs pin classifier v2.
   Expect every eligible result to carry signals and a quadrant, chips and the
   Run summary to render, the Quadrant sort to place strong-fit likely movers
   first, and between-jobs or recently-left results to be detected from dates.
   Record the Run ID in the plan's acceptance log.
2. Enable employer facts and the signal probe only after their own canaries
   above pass; a Run executed with either gate off never gains those signals.

## PRO-185 profile-updated recency

A bounded canary on 2026-09-12 cost 0.18 credits: two three-row Searches
ordered by `metadata.updated_at` ascending and descending. Its redacted
evidence is in
[`evidence/pro-185/profile-updated-canary.md`](evidence/pro-185/profile-updated-canary.md).
It shows that Search `metadata.updated_at` is the provider's refresh time for
its cached record, not the person's own profile activity. The oldest values in
a broad software-engineer pool are a three-day batch about nineteen months old.
The newest share the observation day. Neither sits near an employment change.

- **Signals.** Migration `20260912173200` retires
  `candidate-signals-2026-09-11-v1` and activates
  `candidate-signals-2026-09-12-v2`
  (`72732dd96eee5c27c4fe0c98f2165969bcc185c6ecc9e4bcde6a0975572a8502`). The
  only change is a `profile_updated_within_30d` weight of 0. The flag is still
  computed and counts toward coverage, but no longer moves receptivity and is
  not shown as a met chip. Evaluations pinned to v1 keep their scores.
- **Retrieval (docs note only; no retrieval code changed).** The A5-16
  `metadata.updated_at desc` Run order and the A5-22 `profile_updated` route
  sort read most recently refreshed records first. That is a provider
  freshness order, not a candidate-activity order, and it should not be
  described as surfacing recently active people. The A5-20 recency leaf on
  `metadata.updated_at` likewise bounds record freshness.
  `basic_profile.last_updated` is documented as filterable only and was not
  verified as an activity field.

## PRO-185 scoring input bounds and classifier v3

- **Near-limit scorer canary (OpenAI, synthetic input).** Case
  `scorer_v5_input_bounds` (commit `a34a455f7000445c980ad8f304ebb3616bb7298e`,
  checksum `d9d22318e707bfcbf63b9850a341845adad651235e8b7178db95309d12578327`)
  sends inactive prompt v5 an enriched synthetic engineer with 7 current and 17
  past roles and long descriptions. The domain bound omitted 8 past roles and
  truncated 178 values, leaving 287 evidence fields and a 63,124-byte complete
  envelope. One call succeeded under scoring policy 2 with no validation error
  (Tier 1, score 96.9231, coverage 1.0000), 13,350 input and 1,661 output tokens,
  47 milli-USD against the 176 milli-USD bound. Report:
  [`evidence/pro-185/scorer-v5-input-bounds.json`](evidence/pro-185/scorer-v5-input-bounds.json).
  An earlier attempt under case id `scorer_v5_near_limit` stays journaled as
  `configuration_unavailable_keep_journal` with zero calls: the scorer module
  was loaded without the `react-server` condition and failed before dispatch.
- **Classifier v3.** New Runs pin `strategy-criterion-evidence-v3`; earlier
  Runs keep their pin. v3 only adds keywords, so scorer prompt v5 and cost
  policy v5 apply to Runs pinned by classifier v2 or v3. The audit and the
  phrasings a Strategy prompt must produce are in
  [`evidence/pro-185/criteria-resolvability-audit.md`](evidence/pro-185/criteria-resolvability-audit.md).
- **Remaining.** A gated String AI acceptance Run (orchestrator-owned) should
  confirm no scoring item fails as `input_too_large` or
  `configuration_unavailable`, that the results summary lists three route pools,
  and that no result carries the retired `profile_updated_within_30d` chip. A
  Strategy prompt row that emits the recommended phrasings is a follow-up.

## PRO-204 Stage-2 failure causes, retry and classifier v4

The diagnosis and title-criterion audit are in
[the PRO-204 evidence note](evidence/pro-204/stage-2-scoring-and-title-criterion.md).
Nothing here is gated: the corrected validation rules, the failure sub-codes, the one
in-attempt provider retry and classifier v4 take effect with revisions `20260913140000` and
`20260913140100`, and no prompt, policy or gate was activated.

- **No new activation.** Scorer prompt v5 and cost policy v5 read classifier v4 pins
  unchanged, because v4 adds no kind. Runs created before `20260913140100` keep their v3
  pins, and their scoring recomputes v3.
- **Retry bound.** At most one extra request per attempt, only after a definite, unbilled
  provider answer (HTTP 5xx or 409) or a connection that was never established, and only
  while another 30-second deadline fits the 90-second claim lease. The attempt's 176
  milli-USD reservation covers it, because the failed request reported no usage. Watch
  `provider_retry_count` and `retried_failure_sub_code` on `app.sourcing_evaluation_attempts`
  in the next acceptance run; a retry that fails again settles with the second cause.
- **Unattributed Run 8 failures.** Run 8's two `provider_unavailable` attempts predate the
  cause capture, so whether the retry would have covered them cannot be known. If later
  failures read `provider_connection_lost`, they stay unretried by design; consider a fresh
  connection per request rather than widening the retry.
- **Synthetic scorer canary (2026-09-13).** Case `scorer_v5_enriched_silent_summary` sends
  scorer prompt v5 an enriched profile whose present summary is silent on both prose criteria,
  with no role descriptions. One call succeeded (4,016 input and 822 output tokens, 18
  milli-USD, within the 176 milli-USD bound). The corrected evaluator accepted it with no
  validation code; both prose criteria stayed unknown citing prose fields, and coverage was
  0.5385. The first attempt of `scorer_v5_enriched_outside_boundary` stopped before any request
  because the command ran without `--conditions=react-server`, and the journal keeps that entry
  by design. The existing v5 cases were already retained from A5-21 and made no call.
- **Coverage.** Stage-2 median coverage stays below 0.7 for the String AI rubric because its
  prose criteria are rarely stated on enriched profiles. Closing that belongs to the Strategy
  (fewer or merged prose criteria, PRO-203) or to more evidence (`A5_GITHUB_ENRICH_ENABLED`),
  not to scoring.

## PRO-211 Stage-2 limits, lost-connection retry and summary per stage

Revisions `20260913190000` and `20260913190100` take effect on migration; only cost policy
v6 needs activation. The measurements are in
[the PRO-211 evidence note](evidence/pro-211/stage-2-limits-measurement.md).

- **Measurement (2026-09-13, OpenAI, synthetic).** Cases `scorer_v5_stage2_measure_15c_s1`
  to `_s3` and `scorer_v5_stage2_measure_16c_s1` to `_s3` sent scorer prompt v5 a String
  AI-sized enriched engineer (two current and five past roles with descriptions, a summary and
  24 skills; about 8,200 input tokens) with 15 or 16 criteria, through the production adapter
  with a measurement-only 16,000-token cap and 180-second deadline. All six were accepted by
  schema and grounding validation: 2,178 to 2,607 output tokens (133 to 516 reasoning), 13.2
  to 19.2 seconds, 43 to 48 milli-USD. Explanations were about 1.3 KB of 10.1 to 11.0 KB of
  visible output and cited evidence values 5.3 to 5.9 KB.
- **Decision.** Raise the Stage-2 limits instead of bounding explanations, which are too
  small a share of the output to keep a long enriched profile under the cap. Run 9 reached
  4,000 tokens in 24 to 27 seconds, so 8,000 tokens needs about 55 seconds; a 90-second
  deadline leaves room for reasoning variance. Cost policy v6 prices Stage 2 at 224 milli-USD
  per attempt and a Run's Stage-2 ceiling at 13,440 milli-USD. The 210-second claim lease holds
  two 90-second requests plus settlement inside the 300-second Inngest route duration.
- **Canary under the v6 Stage-2 limits (2026-09-13, OpenAI, synthetic).** Cases
  `scorer_v5_stage2_limits_16c_s1` to `_s3` and `scorer_v5_stage2_limits_15c_s1` sent the same
  String AI-sized request through the production adapter unmodified, with the reviewed 8,000
  tokens and 90 seconds, from clean commit `b1862c9ebdd26b139d1aa996030181f8c328844b`. All four
  consecutive attempts completed and were accepted by schema and grounding validation, with no
  failure cause: 2,215 to 2,794 output tokens (168 to 516 reasoning), 16.6 to 22.0 seconds, 43
  to 50 milli-USD, none near the cap or deadline. Redacted reports: `limits-*.json` in the
  evidence directory.
- **Retry bound.** A lost connection is retried only when the failed outcome has no usage and
  no response id, once per attempt and only while another deadline of the attempt's stage fits
  the lease. `provider_output_token_limit` and `provider_deadline_exceeded` are never retried.
- **Activation order.**
  1. Deploy the workflows and web builds with `20260913190000` and `20260913190100`. A worker
     built earlier accepts only 4,000 tokens and 30 seconds, so it would refuse v6 Stage-2
     work as unavailable.
  2. Between Runs, in one migration-owner transaction, retire
     `openai-gpt-5.6-terra-2026-09-12-v5` and activate `openai-gpt-5.6-terra-2026-09-13-v6`
     (scorer prompt v5 stays active), then verify
     `private.sourcing_scoring_policy_is_ready('openai-gpt-5.6-terra-2026-09-13-v6',2,1,100,17600)`.
     A Run pinned to v5 cannot register Stage-2 work after v5 is retired.
  3. In the next String AI acceptance run, check `provider_retry_count` for
     `provider_connection_lost`, that no Stage-2 attempt ends with `provider_output_token_limit`
     or `provider_deadline_exceeded`, and that a partially completed Run starts enrichment
     without a Member action.
- **Rollback.** Retire v6 and reactivate v5; Stage-2 work already pinned to v6 then reads
  `configuration_unavailable` and the Run stays open for Retry missing or Close with failures.
- **Partial completion.** A result whose Stage-1 attempt failed is never enriched
  automatically. After Retry missing scores it, a Member can still request Enrich this
  candidate once the Run completes.
- **Released routes.** The results summary reads PRO-210's persisted cohort-only count and
  closed cause from the route allocation, so a released cohort shows `cohort_pool_below_minimum`
  or `template_excludes_cohort` in words. A route released before that count settled keeps a
  null cause; nothing here needs activation.

## A5-21 Person Enrich and GitHub follow-ups

### Live shape verification (2026-09-12, PRO-171)

Bounded, user-approved canaries through `scripts/providers/a5-person-enrich-canary.ts`
used the workflows-selected key and spent 5.12 Crustdata credits (balance 326.14 to
321.02), each call logged in the shared spend log. Redacted shape evidence is in
`evidence/a5-21/person-enrich-account.json`, `person-enrich-profile.json` and
`person-enrich-dev-platform.json`.

- `/person/enrich` is enabled at 15 rpm with a 1-credit base; `dev_platform_profiles`
  adds 1 credit, so a GitHub follow-up costs 2 and the policy's 2,000 milli-credit
  reservation holds. Contact and social-post fields are premium and are never
  requested.
- The profile projection (`crustdata_person_id`, `basic_profile`, the profile URL,
  `experience`, `education`, `skills`, `honors`, `profile_ranking`, `metadata`)
  returned one `matched` entry with one confidence-1 match per call. Summary, role
  descriptions and skills came back; honors were empty; `profile_ranking` and
  `metadata` were not returned; `certifications` is disabled on this account and
  is stored as `not_entitled`. No contact key appeared, and all three responses
  normalized to valid profile-enrich snapshots whose identity matched the request.
- Dotted `dev_platform_profiles` sub-fields are honoured. The inventory also lists
  identifying GitHub sub-fields (email, name, bio, URLs, handles, organisation
  logins, repository names); none are requested, and repository descriptions are
  redacted before storage. The provider always adds `basic_profile` and
  `social_handles`, which the normalizers never copy.

Synthetic OpenAI canaries passed scorer prompt v5 (template sha256
`004f0e089f0d8ff89e1f0aed2d0f9c90f2c3dc595cff99b0adbb5b648b675685`) under policy v2
on an enriched engineer (prose criteria matched from summary, description and
skills), a thin profile with GitHub evidence (a hands-on criterion matched from
`basic_profile.dev_platform`) and a thin profile without it (unknown, nothing missed).
Evidence: `evidence/a5-21/scorer-v5-*.json`.

### Remaining before `A5_PERSON_ENRICH_ENABLED` or `A5_GITHUB_ENRICH_ENABLED` is set anywhere

1. Operator review of the v5 canary outcomes, including the thin-with-GitHub case
   that also matched a distributed-systems criterion from repository topics; then
   activate scorer prompt v5 with cost policy v5 (not v4) for Runs pinned by
   classifier v2.
2. Observe `not_found`, `redacted`, several matches and confidence below 1 on the
   account. The adapter treats several or uncertain matches as terminal
   `provider_identity_ambiguous`.
3. Establish whether a GitHub call bills when no GitHub profile exists; the
   reservation assumes 2,000 milli-credits either way.
4. Confirm the shared capability probe records `sourcingProfileAdmissionV1` for the
   target account; Person Enrich admission requires it.
5. Run one gated local two-stage acceptance (orchestrator-owned) and check top-60
   enrichment, Stage-2 median coverage of at least 0.7, prose criteria resolving and a
   total Run cost of at most 100 credits.

Rollback: unset both gates. Pending enrichment then ends `skipped_disabled` without a
provider call and the Run completes; stored snapshots, evaluations and the accepted
pointer remain.

## Activation order and rollback

The environment owner performs these steps only after the missing evidence is accepted. No command here was run against hosted state.

1. Release compatible database migrations through `20260909180000`, schema/readers 18, and both deployables. Preserve the runtime floor `20260907221500`. Run M14 canonical LinkedIn collision preflight before migration; never merge Persons to force it through. M15 preserves earlier immutable prompts and adds inactive expansion/feedback version 2 with compact strict output schemas sharing the reviewed Filters V2 grammar. Their schema hashes are `0f0ac62a7b22279619cf24c6aa0c29e50bbcb3510cb355351591ac43be2e6dec` and `b63fc1624ca4374b9e9b12b136b736b0ad356aa144173981679fdc8089aceedd`. Raw Zod JSON Schema is retained as a logical contract; the actual OpenAI wire schema avoids unsupported `oneOf`/string-length keywords and is validated again against the full domain contract after the response. New private autocomplete tables are included in default-deny access and backup recovery.
2. Verify protected runtime readiness and the target Inngest registry/plan. Keep all A5 capability gates off while registering the existing A5 dispatcher, Search/import/evaluator/proposal workers and bounded recovery. The internal preflight is an authenticated route, not a 35th Inngest function.
3. Refresh the selected account proof through the existing shared discovery lease and persisted token gate. Read only grant, age, rate, balance-known and billing-stop metadata. A dated canary report is not a live admission proof. Resolve any billing stop with the provider; recovery never clears it automatically.
4. Review and activate the exact prompt rows through the existing prompt lifecycle release mechanism, under migration-owner authority: scoring `a5080000-0000-4000-8000-000000000001`; expansion `a5120000-0000-4000-8000-000000000002`; feedback `a5130000-0000-4000-8000-000000000002`. Compare template/schema hashes and model identities to the checked rows, retire a superseded active prompt within the same reviewed transaction, and retain all history. The local A4-only `local:ai:prompts` allowlist does not activate these A5 rows. Do not edit template/model/schema in place or activate the earlier incomplete expansion/feedback V1 schemas.
5. Set workflows-only exact-`1` gates in the environment's protected release: `A5_CANDIDATE_SCORING_AI_ENABLED`, `A5_STRATEGY_EXPANSION_AI_ENABLED`, `A5_STRATEGY_FEEDBACK_REVIEW_AI_ENABLED`, then `A5_SOURCING_SEARCH_ENABLED`, with the corresponding workflows-only OpenAI/Crust credentials. No gate selects a provider without its key. To keep a gate off, leave it unset or blank: `0` and every other non-`1` value fail workflows configuration validation, so the Inngest route answers 503 until the value is corrected. Deploy using the existing environment release process, then enable dispatch and observe recovery before allowing a Member to request new work.
6. In the UI, approve the exact Strategy, activate the prepared Role, explicitly check categorical indexed values when needed, inspect the account/readiness operands and the separate Search/scoring reservations, and authorize one bounded Run. Import confirmation is separate. No step publishes campaign members or sends outreach.

Stop new intent through the protected web release/maintenance path and pause `dispatch-a5-sourcing-outbox-v1` if publication must stop. Stop new paid admission by disabling the specific workflows capability gates and releasing workflows; already in-flight requests may still settle. Retire the active exact prompt to close fresh database AI admission, and pause the corresponding worker when operationally required. Clearing only a gate does not erase queued intent or cancel a request already dispatched. Use the visible server-priced **Retry missing**, **Close with failures**, **Cancel**, or **Authorize one replacement proposal** actions against the exact current Run/proposal; do not edit budget, attempt, approval or claim rows to mimic them. Expansion allows one replacement, generation 2, retaining the original 40 milli-USD mini reservation (or the pinned 304 milli-USD Terra reservation). Candidate scoring uses its separate 176 milli-USD policy.

Receipt recovery runs through `recover-a5-sourcing-v1`, its stored intent and exact generation/delivery fences. A committed Search receipt resumes ingestion, not another Search. An import's lost final row acknowledgement reloads durable totals and stored selected evidence. Unknown potentially dispatched attempts retain liability; a transport retry cannot grant a paid replacement. Prompt rollback retires current prompt rows and releases reviewed successor/previous-compatible source; retired immutable rows are not silently resurrected.

Autocomplete is at most five calls per explicit Member action, one 5-second HTTP deadline each, 45 RPM endpoint pacing plus the shared token gate, no per-keystroke request and no Strategy rewrite. Exact case-sensitive suggestions have a 24-hour vocabulary cache; each use separately requires fresh account proof and no billing stop. Account observation time is provenance, so routine discovery does not starve a large Strategy. Durable attempt rows retain delayed billing/cooldown even after cache replacement. On credential/account replacement, quiesce preflight and invalidate `app.strategy_indexed_value_checks.expires_at` under the reviewed operator change before enabling it again; retain `strategy_indexed_value_attempts`. The REST metadata lacks a stable account identity, so automatic cross-account cache attribution is not claimed.

## Operational checks and alerts

These are operator runbook checks and proposed alert thresholds, not deployed dashboards or alarms. Use restricted migration-owner read access; export aggregates only. Existing protected Run/import/proposal reads remain the product interface.

| Signal                    | Investigate / stop condition                                                                        | Implemented recovery                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Unknown provider attempts | Any unknown/expired potentially dispatched attempt; any billing ceiling violation                   | Preserve attempt/effect/receipt; reconcile exact work; Member-priced replacement only if eligible              |
| Admission budgets         | Any `scoring_policy_unavailable`, `retry_exhausted`, unavailable prompt or global billing stop      | Check exact active policy/prompt and account proof; never zero liability or clear a stop automatically         |
| Rate waits / pending age  | Sustained waits beyond the provider cooldown, or active work older than 10 minutes without progress | Check shared token and endpoint gates, dispatcher backlog and bounded recovery; no direct HTTP replay          |
| Partial Runs              | `partially_completed`, failed scoring or missing delivery                                           | Review retained results, then explicit Retry missing / Close with failures / Cancel                            |
| Spend by purpose          | Actual vs reserved Search milli-credits and separate AI milli-USD; unknown count nonzero            | Retain unknown reservations; inspect source rates and immutable prompt/model; disable only affected capability |
| Evidence quality          | Limited-evidence cohorts, low coverage, invalid schema/grounding or new refusal patterns            | Manual review and a versioned policy/field-grant decision; no inferred candidate facts or automatic broadening |

Example aggregate diagnostics (never select profiles, literals, raw errors, request IDs or claim tokens):

```sql
select work_kind, endpoint, state, count(*) as attempts,
       sum(max_credits_milli) as reserved_milli_credits,
       count(*) filter (where credits_used_milli is null) as usage_unknown
from app.sourcing_provider_attempts group by work_kind, endpoint, state;

select capability, status, count(*) as runs,
       sum((input_manifest_json->>'a5ReservedCostMilliUsd')::bigint) as reserved_milli_usd,
       sum((input_manifest_json->>'a5ActualCostMilliUsd')::bigint) as measured_milli_usd,
       count(*) filter (where input_manifest_json->>'a5ActualCostMilliUsd' is null) as usage_unknown
from app.ai_runs where capability in ('strategy_expansion','strategy_feedback_review')
group by capability, status;

select status, count(*) as runs, max(clock_timestamp()-created_at) as oldest_age
from app.sourcing_runs where status in ('queued','running','evaluating','partially_completed')
group by status;

select count(*) filter (where settled_at is null) as autocomplete_unsettled,
       count(*) filter (where (observation_json->>'creditsUsedMilli')::bigint>0) as unexpectedly_billed
from app.strategy_indexed_value_attempts;
```

See the permanent [sourcing operations guidance](../../OPERATIONS_RUNBOOKS.md#candidate-scoring-and-batch-recovery-safe-state-triage), [integration ownership](../../INNGEST_AND_INTEGRATION_CONTRACTS.md#adapter-ownership) and [environment contract](../../ENVIRONMENTS_SECRETS_AND_DEPLOYMENT.md) for release and access boundaries.

## A6 and Engineer B handoff

A5 owns bounded professional retrieval, global identity convergence, immutable snapshots/evaluations, Run lifecycle/results, CSV/name-company imports, thin-Run proposals and exact recent-feedback review. A6 must implement the full candidate review/decision experience on canonical Candidacies, including durable decisions and the existing suppression/readiness rules. A5's read-only candidate view is not that complete workflow. Engineer B retains publication, campaign membership, contact enrichment, export and sending ownership. A5 creates no contact email, campaign enrollment, Publish control, provider sending activation or outreach. Existing B workers consume canonical publication intent only. No cross-lane worker or outbox ownership was widened by A15.
