# Autonomous sourcing personas

For each target company a cycle plans, the persona agent writes a plain search
description: titles, locations, an experience range and a minimum tenure. Each
persona is saved as an immutable version before any search could run, and the
Role page shows it in words. The cycle, its target list and its caps are in
[autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md). The tables are in
[autonomous-sourcing.md](autonomous-sourcing.md).

## Flow

1. `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts` starts with the
   `check-persona-prompt` step. `private.check_autonomous_sourcing_persona_prompt`
   writes nothing. With no active `autonomous_sourcing_persona` prompt the job
   skips every lookup, claim and model call and runs `finalize-cycle` with the stop
   reason `persona_prompt_unavailable`. A cycle that ended already is returned.
2. The `build-target-list-<round>` steps run as before. A switch, Role or cap stop
   there ends the persona stage too. A provider stop or a spent lookup budget does
   not, because the identified companies can still get a persona.
3. Up to six `write-personas-<round>` steps run `runAutonomousSourcingPersonaStep`
   in `packages/application/src/autonomous-sourcing-persona.ts`. A step yields when
   less than 45 seconds of its 200 second budget remain. Six rounds that all yield
   end the stage with `persona_budget_exhausted`. A persona stop replaces a provider
   stop from the lookups.
4. `finalize-cycle` ends the cycle. The step never finalizes.

## Components

| Layer         | File                                                                                                                                                  |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain        | `packages/domain/src/autonomous-sourcing/persona.ts`                                                                                                  |
| Contract      | `packages/contracts/src/autonomous-sourcing-persona.ts`                                                                                               |
| Application   | `packages/application/src/autonomous-sourcing-persona.ts`                                                                                             |
| Adapter       | `packages/database/src/autonomous-sourcing-persona-repository.ts`, web and worker separately                                                          |
| Agent adapter | `packages/integrations/src/autonomous-sourcing/openai-persona-agent.ts`, with an unavailable twin                                                     |
| Fake          | `packages/testkit/src/autonomous-sourcing-fakes.ts`                                                                                                   |
| Migration     | `supabase/migrations/20261119224220_autonomous_sourcing_personas.sql`, `supabase/migrations/20261122023718_autonomous_sourcing_approval_learning.sql` |
| Workflow      | `apps/workflows/src/inngest/run-autonomous-sourcing-cycle.ts`                                                                                         |
| Web loader    | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-searches-data.ts`                                                                      |
| Web list      | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-persona-list.tsx`                                                           |

## The persona

The agent returns only what a model decides. Code adds the rest.

| Part              | Agent output                              | Stored persona                              |
| ----------------- | ----------------------------------------- | ------------------------------------------- |
| `employment`      | `current`, `former`, `either` or null     | Null becomes `current`.                     |
| `titles`          | 1 to 8 distinct, at most 100 characters   | The same.                                   |
| `locations`       | 0 to 5, empty means any place             | The same.                                   |
| `experienceYears` | `min` 0 to 50, `max` null or at least min | The same. A null `max` reads as open-ended. |
| `minTenureMonths` | 0 to 120 or null                          | Null becomes 12.                            |
| `education`       | A line or null                            | The same.                                   |
| `rationale`       | One line, at most 300 characters          | The same.                                   |
| `company`         | Not asked for                             | `targetCompanyId` and `providerCompanyId`.  |
| `sourceGroup`     | Not asked for                             | From the target row.                        |

`autonomousSourcingPersonaAgentOutputSchema` is strict and rejects a calendar year
in a title, location or education. `autonomousSourcingPersonaAgentJsonSchema` is
the same shape written by hand for OpenAI strict mode, and the prompt row stores
it byte for byte. `completeAutonomousSourcingPersona` applies the defaults and
takes the company and source group from the target, so neither depends on the
prompt. `private.autonomous_sourcing_persona_json_is_valid` holds the exact key set
and the limits as a table check, so a persona that is not this shape cannot be
stored. It does not judge text.

The draft is clamped to the seniority band of the Role Brain version the cycle
pinned before it is stored. The rule is in
`packages/domain/src/autonomous-sourcing/seniority.ts`. `experienceYears` becomes
its overlap with the band's years, or the band's years when there is none, and a
null `max` takes `yearsMax`, so a banded persona always has a finite years
maximum. A version with no band clamps nothing. The stored shape, its check and
the prompt are unchanged.

A title is judged only by an explicit marker, as a whole word, and read as a
range of levels, `readTitleSeniorityRange`. A title with no marker is kept, and
only a title whose whole range lies outside the band's levels is dropped. The
first marker that matches decides the range:

- executive: VP, chief, a C-suite title. Director: director, so "Senior Director"
  and "Associate Director" are directors.
- "Head of" spans manager to executive. A head of a function is its top role, and
  the title cannot say whether that is a manager or an executive, so any band that
  reaches the span keeps it.
- manager: only a title that names people management, such as "Engineering
  Manager", "Manager, Software Engineering", "Data Science Manager", "QA Manager",
  "Team Manager" or "People Manager". Any other "X Manager", such as "Product
  Marketing Manager" or "Partnerships Manager", has no marker of its own, so
  "Senior Product Marketing Manager" is senior.
- lead (staff and principal too), senior, mid, junior (associate too). "Lead
  Development Representative" and "Lead Generation" name a sales job and are not
  lead; "Member of Technical Staff" has no marker.

`readTitleSeniorityLevel` is the lower end of the range.

A draft left with no title is `output_invalid`. That outcome therefore means
either that the answer did not match the persona shape or that no title was
inside the band, and the searches page says both. A Member can check the band.

## Age and gender

Text is refused in code, not left to the prompt. One function,
`autonomousSourcingPersonaTextMentionsProtectedAttribute`, calls
`textMentionsProtectedAttribute`. It covers age, generation and gender only and
leans to refusing.

- A Role Brain item that mentions one is dropped from the input before the agent
  is called.
- `autonomousSourcingPersonaProtectedAttributeFindings` checks every title,
  location, the education and the rationale. A finding completes the attempt as
  `protected_attribute` with no persona, so nothing is saved.

## Claim and plan

`private.claim_autonomous_sourcing_persona_stage` uses the cycle's job run lease
of 660 seconds. It answers `stale` unless the cycle is `planning`, `busy` while a
lease is live, and otherwise settles what a lapsed lease left in flight. The first
claim plans once and sets `personas_planned_at`.

- Targets are `queued`, not removed, not covered by an active Role exclusion, and
  either not `mentioned` or pinned to the cycle's Role Brain version, so a confirmed company a
  Member added or a build recommended is planned and one still pending or not found is not. They keep the order of
  `private.autonomous_sourcing_target_order`, the order the Companies page shows:
  pinned companies first by when they were pinned, then the mentioned group, then queue-first companies, then by group
  (`mentioned`, `member`, `recommended`, `market`), smoothed approval, inside the market group the fresh openness
  score, place in the group and id, with removed and excluded companies last. The first
  `companies_per_cycle` of the pinned policy are planned, so a removed or excluded
  company is never planned and uses no slot. An exclusion made later settles the
  company's `pending` persona as `not_reached`; see
  [autonomous-sourcing-exclusions.md](autonomous-sourcing-exclusions.md).
- Before the plan, `private.apply_autonomous_sourcing_company_approval` drops
  every `queued`, unpinned company that has at least `company_drop_min_decisions`
  current, non-sample decisions of which fewer than
  `company_drop_max_approval_percent` percent are approvals. The company becomes
  `dropped` with the reason `low_approval`, its lock version moves, and one
  `autonomous_sourcing.target_dropped` audit row holds ids and counts. It first puts
  back to `queued` every `dropped` company with that reason that is now pinned or no
  longer below the bar, with an `autonomous_sourcing.target_requeued` audit row. A
  company is never put back and dropped in one call. The rule reads the policy
  version the cycle pinned, and the claim holds the cycle's lock, which every pin,
  removal and restore of the Role takes first: a pin made first exempts the
  company, and a pin made after finds it dropped and is told `state_conflict` when
  its page predates the drop. The counts come from
  `private.autonomous_sourcing_company_approval_stats` and are described in
  [autonomous-sourcing.md](autonomous-sourcing.md).
- Before the plan, `private.apply_autonomous_sourcing_company_stage` compares each
  `queued` company with the client's size and funding. A company above the client
  becomes `dropped` with `above_client`, `above_client_growth_unknown` or
  `above_client_by_funding`. A company with no recorded size stays held as
  `stage_unknown` and gets no persona. A pin skips the rule, and a company the rule
  dropped is put back when it is pinned or no longer above. See
  [autonomous-sourcing-company-stage.md](autonomous-sourcing-company-stage.md).
- A company whose newest persona version was written against the cycle's Role
  Brain version is `ready` with `persona_reused` and makes no call, unless its
  rejects cluster. Any other company is `pending`.
- Version 2 of the persona prompt is the active row from
  `20261123132103_activate_autonomous_sourcing_feedback_prompts.sql`, which retires
  version 1, so the rewrite and the second begin door's feedback are on in every
  environment that has applied it.
- Rejects cluster when the active `autonomous_sourcing_persona` prompt is version 2
  or later and the newest version is the agent's own (`origin = 'agent'`, so a
  Member's version is never rewritten). `private.autonomous_sourcing_persona_reject_clusters`
  counts the current, non-sample rejects of the results found with that version. A
  `wrong_level`, `wrong_background`, `job_hopper` or `location` pick is a cluster
  when there are at least `persona_rewrite_min_rejects` rejects and at least
  `persona_rewrite_share_percent` percent carry it. Every reject is in the total,
  with or without a pick. The company is `pending` with its codes in
  `rewrite_reason_codes`, and the agent writes a new `agent` version beside the old
  one, which stays.
- The claim returns the `pending` companies with their attempt counts.

## Attempt fence

An attempt is persisted before the call and settled after it.

1. The worker calls `private.begin_autonomous_sourcing_persona_v3`, which wraps
   `private.begin_autonomous_sourcing_persona_v2`, which wraps
   `private.begin_autonomous_sourcing_persona`. The third door is in
   `supabase/migrations/20261127053514_pro_671_persona_band.sql`. The first checks
   the claim and lease
   (`stale`), that the company is `pending` with an attempt left
   (`already_settled`), the switch (`not_enabled`), the Role (`role_inactive`), the
   active prompt (`prompt_unavailable`) and both caps (`cycle_cap_reached`,
   `monthly_cap_reached`). It writes one `processing` AI run under the key
   `autonomous-sourcing-persona:<cyclePersonaId>:<attempt>` and moves the company
   to `drafting`.
2. It returns the stored prompt, model, schema and effort and an input reloaded
   from the pinned version: the Role title, the company name and domain, and at
   most 20 items of `seniority`, `location_rule`, `target_background` and
   `must_have`, each cut at 1,000 characters. Salary, selling points,
   anti-patterns, nice-to-haves and other companies are never read. The input
   travels as quoted JSON under `untrustedRequest`. The company's provider id and
   source group come back apart from it. The second door adds `feedback`: the
   company's newest persona (titles, locations, experience, tenure, employment and
   education, not the rationale), the clusters the plan recorded with their counts,
   and the lines of the learnings version the cycle pinned, as in
   [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md). It never
   returns a reviewer's note. The feedback is empty while the active prompt is
   version 1, and the AI run manifest then keeps its first keys. Otherwise the
   manifest also records `learningsVersionId`, `previousPersonaVersionId` and
   `rejectClusterCodes`. The application adds, for each cluster, the persona fields
   its reason points at from `packages/domain/src/autonomous-sourcing/reason-clusters.ts`,
   drops any learnings line that names a protected category, and withholds the
   previous persona when a text in it names age or gender. The first door is
   unchanged. The third door adds `seniorityBand` apart from the input, so the
   model never reads it: the `seniority_band_json` of the Role Brain version the
   cycle pinned, null when that version has none or when the attempt is not
   admitted. The application clamps the answer with it before the complete door.
3. One model call runs outside any transaction with a 30 second deadline.
4. `private.complete_autonomous_sourcing_persona` settles the run. It is not
   fenced by the claim, because the call was paid.

| Outcome               | Run                                     | Company                                                                |
| --------------------- | --------------------------------------- | ---------------------------------------------------------------------- |
| `succeeded`           | `succeeded`, output kept                | `ready`, the next immutable version, written against the cycle's Brain |
| `output_invalid`      | `failed`, `persona_output_invalid`      | `pending`, or `skipped` after the second attempt                       |
| `protected_attribute` | `failed`, `persona_protected_attribute` | `pending`, or `skipped` after the second attempt                       |
| `provider_failed`     | `failed` with the provider code         | `pending`, or `skipped` after the second attempt                       |
| `agent_unavailable`   | `failed` with the code, charged nothing | `pending`, and the stage stops                                         |

The agent is unavailable when it is not configured, the key is refused, the
project is not allowed or the credit is gone. The stage then ends with
`persona_agent_unavailable`. A repeat of a settled run is `replayed` and is not
charged again. A throw from the complete door propagates, so the run stays open
until the next claim interrupts it.

## Cost and caps

The charge for an attempt is the calculated cost, or a reserve of 50,000
micro-dollars (`private.autonomous_sourcing_persona_reserve_micro_usd`) when the
cost is unpriced or unknown. It is added to the company and to
`autonomous_sourcing_cycles.cost_micro_usd`, so it counts against the monthly
total. Before an attempt the begin door adds the reserve of every drafting attempt
and one more to the cycle cost and to the month's spend. The price is the shared
price table, see [ai-platform.md](ai-platform.md#cost-and-usage-accounting).

## Recovery and ending

`private.interrupt_autonomous_sourcing_personas` runs from the persona claim, the
cycle claim after a lapsed lease, and the fail and dead-letter doors. It fails
each drafting run as `workflow_interrupted`, charges the reserve, and returns the
company to `pending` or, after its second attempt, `skipped` as `interrupted`.

`private.finalize_autonomous_sourcing_cycle` refuses while an attempt is in
flight. It records each `pending` company as `not_reached`, sets
`companies_planned` to the number of `ready` companies, and adds the persona
counts to the job run summary and the completion audit row.
`private.autonomous_sourcing_personas_settled` is true once personas are planned
and none is `pending` or `drafting`.

## Searches page

`/beta/autonomous-sourcing/[roleId]/searches` reads
`private.load_autonomous_sourcing_searches` for the Role's latest cycle, at most
200 companies. The page is read-only and lists companies as persona written,
being written, skipped with the reason, and not reached. A persona reads as
sentences with its version, who wrote it and, when reused, the cycle that wrote it.
An empty page says whether no cycle has run, the step is not available, or no
company was planned. A note says so while the prompt is inactive.

## Authority

No application login holds a table privilege. The loader is granted to
`provena_web` only. The gate, claim, begin and complete doors are granted to
`provena_worker` only. The shape check, reserve, interrupt and settled helpers have
no grant. Events, step outputs and logs carry ids, counts and codes. A persona is
reloaded from PostgreSQL and never carried by a step.

## Known gaps

- The screen covers age, generation and gender only, and a location such as
  "Old Street" is refused. A bound followed by a unit the screen excludes, such
  as "under 30 people", is not caught.
- A persona is reused across prompt versions, because reuse compares only the
  Role Brain version and the rewrite rule.
- A rewrite that fails twice skips the company for the cycle with the existing
  reasons and reuses nothing; the next cycle reads the same cluster and tries again.
- No pick says whether a person was too senior or too junior, so `wrong_level` has
  no direction and the agent reads it from the previous persona and the learnings.
- An interrupted attempt is charged the reserve, not its cost.
- The band's years are applied as given, so a draft of "10+" under a band of 3 to
  10 becomes 10 to 10.
- `output_invalid` does not say whether the answer was malformed or the band left
  no title: the complete door takes no error code for it and stores
  `persona_output_invalid` either way, and a closed set in SQL decides the skip
  reason. Telling them apart needs a new code in SQL.
- A persona with a finite years maximum no longer matches a profile with no
  dated experience, which a draft of 0 to open let through, so the search
  matcher rejects such a profile for every banded persona.
- A title is read by its markers alone. "Staff" in a function name such as
  "Staff Accountant" reads as lead, and a title with no marker is kept at any level.
- The clamp runs when a persona is written. A reused persona is not clamped again,
  and a cycle that pinned a Role Brain version with no band clamps nothing.
- No Member can edit a persona in this mode. `origin` allows `human_edit`, and no door of this mode
  writes one. A Role persona in the `role_personas` mode can be edited, see
  [autonomous-sourcing-role-personas.md](autonomous-sourcing-role-personas.md).
- A company removed while its persona attempt is in flight still finishes that
  attempt, at most the persona reserve of two attempts, and is never searched.
- A search is planned from each ready persona by the search stage, see
  [autonomous-sourcing-searches.md](autonomous-sourcing-searches.md).
