# Autonomous sourcing brief

A brief is the one picture of a Role that a round of autonomous sourcing reads: what the Role needs and what
the client company is. It is built from the approved Role Brain, the Company Brain and the client stage,
screened once, and saved as an immutable snapshot. A round reads its snapshot and never the Brains.

## Flow

1. The application loads a Role's raw inputs through the port `AutonomousSourcingBriefSource`. The first
   adapter calls `private.load_autonomous_sourcing_brief_inputs`, which only reads. The code is
   `packages/application/src/autonomous-sourcing/brief.ts`.
2. The domain builder `buildAutonomousSourcingBrief` answers `not_ready` with every missing part, or builds
   the brief. The code is `packages/domain/src/autonomous-sourcing/brief.ts`.
3. The application fingerprints the brief with SHA-256 over its canonical JSON. Key order never changes it.
4. `snapshotAutonomousSourcingBrief` saves it through `private.save_autonomous_sourcing_brief`. A brief that
   is not ready is never saved.
5. A round that opens in `role_personas` mode names the saved brief in `autonomous_sourcing_cycles.brief_id`.
   A job asks `checkAutonomousSourcingBriefChange` whether the Role's brief now differs from a snapshot. Only
   the fingerprints are compared, so a re-approval with equal content is not a change.

Nothing calls these commands at runtime yet. No door opens a `role_personas` cycle.

## Not ready

The builder lists every part that is missing, in this order.

| Part                      | Meaning                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------- |
| `role_brain_not_approved` | The Role has no Role Brain, no current version, or a current version that is not approved |
| `company_brain_missing`   | The Role's Company has no current Company Brain version                                   |
| `seniority_band_missing`  | The approved Role Brain version has no valid seniority band                               |
| `client_stage_unknown`    | The Company has no row in `app.client_company_stages`                                     |
| `role_title_screened`     | The age and gender screen flags the Role's title, or the title is blank                   |

## What the builder does

The brief has the Role, its Company, must-haves, nice-to-haves and anti-patterns with ids `m1`, `n1` and
`a1`, target backgrounds, the seniority texts and band, the location rule, the named companies and a company
section. The company section holds what the client does, who it sells to, stage and funding text, growth text
and the stage figures. Salary, selling points, competitors, technology, founders and talent sources are not
in it.

For each section the builder, in order:

1. Trims the text and drops an empty item.
2. Drops an item the age and gender screen flags and counts it. The screen is injected from
   `packages/contracts/src/autonomous-sourcing-persona.ts`, because the domain cannot import contracts.
3. Replaces career-stage phrases with an experience range from the closed table
   `autonomousSourcingCareerStagePhrases`, for example "recent graduate" becomes "0 to 2 years of
   experience".
4. Keeps the first 20 items by ordinal and counts the rest, then cuts each item to 1,000 characters.
5. Hands out the ids only after the drops, so a dropped item leaves no gap.

Each Role Brain item also carries its `stable_key` as `sourceKey`. A prompt builder sends `id` and `text`
only. The screening counts are stored beside the brief and are not part of it. A change to the phrase table
or the screen changes every fingerprint once.

## Components

| Layer       | File                                                                        |
| ----------- | --------------------------------------------------------------------------- |
| Domain      | `packages/domain/src/autonomous-sourcing/brief.ts`                          |
| Vectors     | `packages/domain/src/autonomous-sourcing/brief.vectors.json`                |
| Application | `packages/application/src/autonomous-sourcing/brief.ts`                     |
| Adapter     | `packages/database/src/autonomous-sourcing/brief-repository.ts`             |
| Client      | `packages/database/src/client.ts`, worker runtime only                      |
| Migration   | `supabase/migrations/20261129121209_autonomous_sourcing_brief_snapshot.sql` |

The vectors pin the phrase table, the builds, the fingerprints and the structural validator. The domain,
application and catalogue tests run them. The adapter reads every door result with exact keys and refuses a
saved brief whose role is another Role or whose fingerprint is not the hash of its content.

## Data

| Table                            | Purpose                                                                                                                                                                                                                                            |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.autonomous_sourcing_briefs` | One immutable brief of a Role with its fingerprint, the Role Brain version, Company Brain version and client stage `lock_version` it came from, and the screening counts. It can hold Role Brain text, which may name people. Exported in backups. |
| `app.autonomous_sourcing_cycles` | Gains `brief_id`. A `role_personas` cycle has one and a `per_company` cycle has none.                                                                                                                                                              |

`source_kind` is `role_brain`. The client stage has no version table, so its pointer is `lock_version`.

## Doors and authority

| Door                                              | Caller           | Purpose                                                                                                           |
| ------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------- |
| `private.load_autonomous_sourcing_brief_inputs`   | `provena_worker` | The Role, the Role Brain state and items, the Company Brain items and the client stage. Locks and writes nothing. |
| `private.save_autonomous_sourcing_brief`          | `provena_worker` | Saves a brief once, or returns the row that holds equal content.                                                  |
| `private.load_autonomous_sourcing_brief`          | `provena_worker` | Reads a saved brief of a Role with its fingerprint and source pointers.                                           |
| `private.autonomous_sourcing_brief_json_is_valid` | none             | SQL twin of the domain validator, run by the table check.                                                         |
| `private.pin_autonomous_sourcing_cycle_brief`     | none             | Trigger that raises `55000` when a cycle's `brief_id` changes and `23514` when the brief is of another Role.      |

The inputs door answers `loaded`, `role_not_found` or `invalid_request`. It reads only an approved Role Brain
version, the first 50 non-blank items of the seven sections the brief uses, each cut to 5,000 characters, and
the first 20 of four Company Brain sections. The save door answers `saved`, `existing`, `sources_changed`,
`role_not_found`, `fingerprint_conflict` or `invalid_request`. The read door answers `loaded`, `not_found` or
`invalid_request`.

The save door takes the Company, Role, Role Brain, Company Brain and client stage rows for share, in the order
of the doors that open a cycle. It answers `sources_changed` unless the Role Brain's current and latest
approved version, the Company Brain's current version and the stage `lock_version` are the ones the brief was
read from. It inserts on conflict of `(role_id, fingerprint)` and then answers `existing` when the stored
content equals the given content. It writes no audit or outbox row, because no Member acts.

No application login holds a privilege on the table. Row-level security is on, and the only policy is
`backup_select` for `provena_backup`.

## Invariants

- A brief row is never updated or deleted. `private.reject_immutable_product_row` raises `55000`.
- `(role_id, fingerprint)` is unique, so equal content saved twice is one row.
- `autonomous_sourcing_cycles_brief_mode_check` holds that `persona_mode` is `role_personas` exactly when
  `brief_id` is set.
- `autonomous_sourcing_cycles_brief_fkey` names the brief only. The trigger `autonomous_sourcing_cycles_brief_pin` raises `23514` when the brief is not of the cycle's own Role, because a composite key on `role_id` would be read by Prisma as one-to-one through the unique index of the one open cycle.
- The fingerprint is computed by the application. SQL stores and compares it and does not recompute it.
- The inputs door and the adapter write nothing to the Brain tables.

## Known gaps

- `app.autonomous_sourcing_cycles.brief_id` has no writer. `packages/application/src/autonomous-sourcing/brief.ts`
  has no caller outside tests, and no door opens a `role_personas` cycle.
- Only `role_brain` is a source kind. `autonomousSourcingBriefSourceKinds` lists one value.
