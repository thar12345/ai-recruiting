# Autonomous sourcing exclusions

Each Role keeps a list of companies the engine never searches: the Role's own
Company and any company a Member excludes. A company that matches an active
exclusion is never looked up, planned, searched or judged, and its undecided
candidates leave the review queue. The rule is read where money is first spent. It
is never stored on a target company row.

## Flow

1. A Member switches the engine on. `private.set_autonomous_sourcing` writes the
   Role's own Company as the `client_self` exclusion in the same transaction. No
   provider is called.
2. A Member excludes a listed company from its row menu, or types a name and an
   optional website in the Exclusions section. `private.add_autonomous_sourcing_exclusion`
   stores the exclusion.
3. In the Role's open cycle the add door settles what has not been paid for. A
   company's `pending` persona becomes `not_reached`. Its `planned` search becomes
   `not_sent` with `company_excluded` and no cost.
4. Each later cycle reads the exclusions at its own spend points, below. A company
   an exclusion covers is listed last, marked Excluded with its reason.
5. A Member stops excluding a company with `private.lift_autonomous_sourcing_exclusion`.
   The company is planned again by the next cycle, not the one running.

## Components

| Layer       | File                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------ |
| Domain      | `packages/domain/src/autonomous-sourcing/exclusion.ts`                                           |
| Vectors     | `packages/domain/src/autonomous-sourcing/exclusion-match.vectors.json`                           |
| Application | `packages/application/src/autonomous-sourcing-exclusion.ts`                                      |
| Adapter     | `packages/database/src/autonomous-sourcing-exclusion-repository.ts`                              |
| Web loader  | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-companies-data.ts`                |
| Web actions | `apps/web/src/features/autonomous-sourcing/autonomous-sourcing-exclusion-actions.ts`             |
| Web section | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-exclusion-section.tsx` |
| Web dialog  | `apps/web/src/features/autonomous-sourcing/components/autonomous-sourcing-exclude-dialog.tsx`    |

## Data

`app.autonomous_sourcing_exclusions` holds company text and links only, no personal
data. It is reached only through doors, has row-level security with the
`backup_select` policy, and is `exported` in
`infrastructure/backups/production-classification.json`.

| Column                                 | Meaning                                                                               |
| -------------------------------------- | ------------------------------------------------------------------------------------- |
| `kind`                                 | `client_self`, `client_affiliate`, `member_added` or `role_brain_anti_pattern`.       |
| `origin`                               | `system`, `agent` or `member`.                                                        |
| `display_name`, `name_key`             | The name as written, and its key. A check keeps the key equal to the name's key.      |
| `domain`                               | The excluded host, or null. It covers the host and its subdomains.                    |
| `provider`, `provider_company_id`      | Copied from a listed row; both set or both null.                                      |
| `target_company_id`                    | The listed row the exclusion was made from. A composite key keeps it inside the Role. |
| `note`                                 | The Member's reason, trimmed, up to 500 characters.                                   |
| `lifted_at`, `lifted_by_member_id`     | Set together when a Member stops excluding. The row stays as history.                 |
| `created_by_member_id`, `lock_version` | The Member who excluded it, and the version a lift compares.                          |

Constraints that carry the design:

- `kind` pairs with `origin`: `client_self` is `system`, `member_added` is `member`
  and `client_affiliate` is `agent`. A row names a Member exactly when its origin is
  `member`.
- `autonomous_sourcing_exclusions_client_self_key` allows one `client_self` row per
  Role, and a check never lets it be lifted.
- `autonomous_sourcing_exclusions_active_name_key` and
  `autonomous_sourcing_exclusions_active_domain_key` allow an active, non-client
  name key or host once per Role. A lifted exclusion holds neither.
- Only `client_self` and `member_added` have a writer. The other two kinds are
  accepted by the check and the decoders so a later writer breaks no deployed build.

## Match rule

`private.autonomous_sourcing_exclusion_matches` is the one rule, and
`exclusionMatches` in `packages/domain/src/autonomous-sourcing/exclusion.ts` is the
same rule in TypeScript. The shared vectors run through both. An exclusion covers a
company when any of these holds:

1. It was made from that listed row.
2. Both name the same provider company.
3. The company's website is the excluded host or a subdomain of it. `acme.com` covers
   `eu.acme.com` and not the reverse.
4. The excluded host is written in the Role Brain text the company was read from.
5. The name key has two characters or more and the company's name key equals it or
   extends it by whole words, or the key is written as whole words in that text.

A name key drops `&` as "and", accents, case, punctuation, one leading "the" and the
trailing legal words, which `scripts/database/autonomous-sourcing-exclusion-catalogue.test.ts`
keeps equal to the domain list. The rule is broad and runs one way, so it refuses a
company when unsure. "Acme" covers "Acme Labs", never "Acmeco", and "Acme Labs" does
not cover "Acme".

`private.autonomous_sourcing_target_exclusions` returns the first covering exclusion
of each target, the client's own first. `private.autonomous_sourcing_target_is_excluded`
answers for one target. Both are helpers with no runtime grant.

The role target ranking reads the Role's exclusions through
`private.autonomous_sourcing_exclusion_matches` and never writes them, as described in
[role-target-recommendations.md](role-target-recommendations.md).

## Enforcement

| Point                                                | What it does with a covered company                            |
| ---------------------------------------------------- | -------------------------------------------------------------- |
| `private.claim_autonomous_sourcing_cycle`            | Leaves it out of the lookup queue.                             |
| `private.begin_autonomous_sourcing_target_lookup`    | Answers `not_found` and writes no lookup row.                  |
| `private.claim_autonomous_sourcing_persona_stage`    | Leaves it out of the plan, so the next company takes its slot. |
| `private.claim_autonomous_sourcing_search_stage`     | Plans no search for it, however ready its persona is.          |
| `private.plan_autonomous_sourcing_judgement_batches` | Leaves its results out. They stay `awaiting_judgement`.        |
| `private.load_autonomous_sourcing_review_queue`      | Leaves its undecided cards out, and `canApprove` false.        |
| `private.approve_autonomous_sourcing_result`         | Answers `not_reviewable` for first approval and re-approval.   |
| `private.load_autonomous_sourcing_result_profile`    | Answers `not_found` for an undecided result.                   |
| `private.record_autonomous_sourcing_result_shown`    | Answers `not_reviewable`.                                      |
| `private.autonomous_sourcing_target_order`           | Sorts it last, with removed companies.                         |

Each replaced body keeps its signature, result keys and outcome set. A company
whose provider id, website or name becomes known only at its lookup is still left
out of the persona plan, because the rule is read at plan time. Reject is unchanged
and still records the Member's answer.

## Doors and authority

| Door                                                  | Caller        | Purpose                                                               |
| ----------------------------------------------------- | ------------- | --------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_exclusions`         | `provena_web` | The active exclusions and which one first covers each listed company. |
| `private.add_autonomous_sourcing_exclusion`           | `provena_web` | Exclude a listed row, or a typed name with an optional website.       |
| `private.lift_autonomous_sourcing_exclusion`          | `provena_web` | Stop excluding a company.                                             |
| `private.record_autonomous_sourcing_client_exclusion` | none          | Write or refresh the client's own exclusion from the Company.         |

The add door checks the active Member pair, validates the request, locks the Role's
open cycle, then its pending personas, then its planned searches. It never locks the
Role, because the dispatch door locks the cycle before the Role. A same-key request
replays as `replayed`. A name that is already covered, or a row an exclusion already
covers, is `already_excluded`. A name with fewer than two letters or digits and no
website is `name_invalid`. Scope is `autonomous_sourcing.exclusions:<role id>`.

Closed outcomes of the add door: `excluded`, `replayed`, `already_excluded`,
`actor_forbidden`, `invalid_request`, `role_not_found`, `not_found`, `name_invalid`,
`idempotency_conflict`. The lift door adds `lifted`, `unchanged`, `exclusion_locked`
and `state_conflict`. `exclusion_locked` is the client company's own row, and
`unchanged` comes before the lock version compare.

Each add or lift writes one audit row of identifiers and the kind
(`autonomous_sourcing.exclusion_added` or `autonomous_sourcing.exclusion_lifted`) and
one idempotency record. The client row writes `exclusion_added` once, with the
switching Member as actor. An exclusion never writes the target flags `excluded`,
`removed_at` or `removed_by_member_id`, which belong to the Member's removal of one
listed company.

## Web mapping

The Companies page loads the target list and the exclusions together and is
unavailable when either read fails. Three actions accept exactly their own keys, each
once: `roleId`, `targetCompanyId`, `note` and `idempotencyKey` for a listed row;
`roleId`, `displayName`, `website`, `note` and `idempotencyKey` for a typed name; and
`roleId`, `exclusionId`, `expectedLockVersion` and `idempotencyKey` for a lift. A
website is reduced to its host before the door sees it.

| Outcome                                                | Result                                               |
| ------------------------------------------------------ | ---------------------------------------------------- |
| `excluded`, `lifted`, `unchanged`, `replayed`          | Success, and the Companies and Review pages refresh. |
| `actor_forbidden`                                      | Redirect to `/not-authorized`.                       |
| `already_excluded`, `name_invalid`, `exclusion_locked` | `already_excluded`, `name_invalid`, `locked`.        |
| `state_conflict`, `idempotency_conflict`               | `conflict`; the pages refresh.                       |
| `not_found`, `role_not_found`                          | `not_found`.                                         |
| `invalid_request`, an unknown outcome, a thrown error  | `invalid` or `unavailable`, never success.           |

The Exclusions section is drawn in every state of the page but not found,
including no companies and the engine off. A company row marked Excluded has the word
as a badge and a sentence with the Member's reason or the kind. The row menu offers
Exclude from this Role until an exclusion covers the row. One status region says what
the last change did.

## Known gaps

- The client company's exclusion is refreshed only when the engine is switched on. A
  Company renamed or moved afterwards keeps the old row until the next switch-on.
- No door writes `client_affiliate` or `role_brain_anti_pattern`.
- A website or provider id that is known only after a lookup cannot stop the one lookup
  that finds it. A name written in the Role Brain item text does stop it.
- A judgement batch already planned for a cycle still judges its results if the company
  is excluded afterwards. Only the next plan leaves them out.
