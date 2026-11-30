# Context Brains

A Context Brain is what Provena knows about a Company or one of its Roles, built from client context items and public web sources. Each Brain is a chain of immutable versions. Every item in a version cites evidence that code checked, and a version is live as soon as it is written. The Brain is separate from the current Company Brain and Role Brain, which are described in [roles-companies-and-brains.md](roles-companies-and-brains.md). Nothing reads, changes or references the tables of those two. The facts a build composes from are extracted from each context item first, as described in [context-extraction.md](context-extraction.md).

## Flow

The Company Brain build and the Role Brain build described in [context-brain-builds.md](context-brain-builds.md) read the live version in their own begin door and publish from `private.settle_context_brain_build`, which calls `private.publish_context_brain_version` with the build's Role, or none, and the band of a Role version. It shares `prepareComposedContextBrainVersion` with the commands below.

1. A build reads the current version and its lock version with `loadContextBrainForBuild` in `packages/application/src/context-brain.ts`. The door is `private.load_context_brain_for_build`.
2. The build proposes items with quotes and sources. `publishComposedContextBrainVersion` in the same file drops what the store would refuse. An item whose text fails `contextBrainItemTextRefusal` in `packages/contracts/src/context-brain.ts` is dropped. A missing stable key is derived. `groundContextBrainDraft` in `packages/domain/src/context-brain.ts` keeps only items with evidence that holds up.
3. With no item left the answer is `nothing_to_publish` and no door is called. Otherwise the worker calls `private.publish_context_brain_version`, which calls `private.store_context_brain_version`.
4. The writer checks the payload again, locks the Brain, and compares the content checksum and the lock version. It writes the version, its sections, items and evidence and moves the Brain's pointer in one transaction.
5. A Member reads the current version with `private.load_context_brain` and pages the versions with `private.list_context_brain_versions`.
6. `private.withdraw_context_brain_versions` marks versions withdrawn and moves a pointer off them. It has no grant. `private.process_context_deletion_requests` calls it for every scope of a client's deletion request, and `private.remove_member_context_item` calls it when a Member removes an item. See [client-context-retention.md](client-context-retention.md).

## Components

| Layer                | File                                                    |
| -------------------- | ------------------------------------------------------- |
| Domain rules         | `packages/domain/src/context-brain.ts`                  |
| Contact-detail rule  | `packages/domain/src/contact-details.ts`                |
| Refused text         | `packages/contracts/src/context-brain.ts`               |
| Application commands | `packages/application/src/context-brain.ts`             |
| Store adapter        | `packages/database/src/context-brain-repository.ts`     |
| Migration            | `supabase/migrations/20261129181857_context_brains.sql` |
| Database tests       | `supabase/tests/370_context_brains.test.sql`            |
| SQL and TS parity    | `scripts/database/context-brain-catalogue.test.ts`      |
| Personal-data canary | `packages/testkit/test/context-brain.test.ts`           |

## Data

| Table                             | Holds                                                                                                             | Status                                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `app.context_brains`              | One Brain per Company (`role_id` null) and one per Role, with `current_version_id` and `lock_version`.            | **scope** `company`, `role`                                               |
| `app.context_brain_versions`      | One immutable version: source, AI run, build, the version it replaced, checksum, seniority band, withdrawal time. | **source** `composed`, `member_edit`, `rollback`; `withdrawn_at` set once |
| `app.context_brain_sections`      | Every section of the scope in a version.                                                                          | **coverage** `covered`, `not_covered`                                     |
| `app.context_brain_items`         | The items of a version: section, position, text, origin, stable key, pinned flag.                                 | **origin** `composed`, `member`                                           |
| `app.context_brain_item_evidence` | One row per piece of evidence of an item.                                                                         | **kind** `context_segment`, `web_source`, `member_statement`              |

Every row carries `company_id`, bound to its parent by a composite foreign key. Brains and versions also carry `role_id` and `scope`. No foreign key reaches the current Company Brain or Role Brain tables, and the `build_id` of a version has no foreign key because no build record exists.

## Versions and the pointer

- A version is never changed. `private.guard_context_brain_version` allows one change, `withdrawn_at` from null to a time, and refuses it for the version its Brain points at.
- Sections and items use `private.reject_immutable_product_row`.
- Evidence uses `private.guard_context_brain_item_evidence`. It refuses a delete and any change, except that the quote of a context segment row may become null once, with `quote_removed_at` set, when its version is withdrawn.
- `private.guard_context_brain` refuses a delete, a change of identity, and a pointer to a withdrawn version.
- Publishing moves `current_version_id` and raises `lock_version` in the transaction that writes the version. There is no approval state.
- A version records how it was made. `composed` names a build and may name an AI run. `member_edit` and `rollback` name the Member. A `rollback` names the version it copies, which is never withdrawn.
- `content_checksum` is the SHA-256 of the canonical content: scope, band, sections and items with evidence, in catalogue order. It leaves out source, run, build and Member.

## Sections

The lists are closed and `private.context_brain_section_keys` is their one SQL definition. `packages/domain/src/context-brain.ts` names them as `contextBrainCompanySections` and `contextBrainRoleSections`.

| Scope     | Sections                                                                                                                                                                       |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `company` | `what_they_do`, `customers_and_business_model`, `competitors`, `technology_and_engineering`, `stage_and_funding`, `growth_and_momentum`, `founders_and_team`, `selling_points` |
| `role`    | `must_have`, `nice_to_have`, `anti_pattern`, `target_company`, `target_background`, `salary_band`, `location_rule`, `seniority`, `selling_point`                               |

A version lists every section of its scope. A section is `covered` exactly when the version holds an item of it. The Company list is the research section list of the current Company Brain without talent sources, and `packages/contracts/test/context-brain.test.ts` pins both lists to the contract names.

## Items and stable keys

An item has a section, a position from 1 in that section, text, an origin and a stable key. Item text is NFC, trimmed, free of control characters and at most `contextBrainItemTextMaximumCharacters`. A section holds at most `contextBrainItemsPerSectionMaximum` items and an item at most `contextBrainEvidencePerItemMaximum` evidence rows.

The stable key is the first 32 hex digits of a SHA-256 over the section and the normalized, lower-cased text. `deriveContextBrainStableKey` computes it. The same fact keeps its key across versions, so `private.load_context_brain` can name the keys of the current items that the newest earlier version that is not withdrawn does not hold. A duplicate key in one version is refused.

## Item sources and the grounding rule

| Kind               | Holds                                           | Allowed for                                                                                                           |
| ------------------ | ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `context_segment`  | A context item, a segment position and a quote. | Composed items. A Company Brain cites Company-wide items. A Role Brain cites its Role's items and Company-wide items. |
| `web_source`       | An https address, a title and a publisher host. | Composed items of a Company Brain only.                                                                               |
| `member_statement` | The Member who wrote the item.                  | Member items, exactly one and nothing else. A composed version carries one over unchanged from the current version.   |

A composed item needs at least one `context_segment` or `web_source` row and no Member statement. A quote is valid only when it appears word for word in the segment after `normalizeContextQuoteText`. That function straightens typographic quotes and collapses every run of white space to one space, and keeps case. `private.normalize_context_quote_text` is its SQL mirror. The writer repeats the check against the current segment text and stores the normalized quote. A redacted segment has no text, so it cannot be cited, and an item that is not `complete` cannot be cited. The grounding rule and the writer both refuse a Member item in a composed publish that the current version does not hold unchanged.

## Refused content

Item text that mentions age or gender is refused by `contextBrainItemTextRefusal`, which reuses `textMentionsProtectedAttribute`. Item text with an email address, a phone number or a link to a personal profile is refused by `textContainsContactDetails` in `packages/domain/src/contact-details.ts`, the rule the Company Brain grounding also uses. The writer repeats the three contact patterns for item text and web titles, with ASCII-only word boundaries so an accented letter before an address hides nothing, and answers `refused_content`. It does not check age or gender, because that rule lives in contracts.

## Seniority band

A Role Brain version may carry a band in the shape of the current Role Brain: two levels and two years. `private.role_brain_seniority_band_is_valid` checks it. A band is allowed only on a Role scope version whose `seniority` section is covered. `groundContextBrainDraft` clears a band that is missing that coverage or has the wrong shape.

## Doors and runtimes

| Door                                      | Runtime | Purpose                                                                                                                                                                        |
| ----------------------------------------- | ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `private.publish_context_brain_version`   | worker  | Publishes a composed version. Outcomes: `published`, `unchanged`, `replayed`, `stale`, `not_found`, `company_archived`, `role_archived`, `invalid_version`, `invalid_request`. |
| `private.load_context_brain_for_build`    | worker  | Reads the current version, or the lock version to publish against.                                                                                                             |
| `private.load_context_brain`              | web     | Reads the current version for an active Member, with the new stable keys.                                                                                                      |
| `private.list_context_brain_versions`     | web     | Lists versions newest first, withdrawn ones flagged, one page at a time.                                                                                                       |
| `private.store_context_brain_version`     | none    | The one writer. It accepts the `member_edit` and `rollback` sources for Member doors.                                                                                          |
| `private.withdraw_context_brain_versions` | none    | Withdraws versions and moves a pointer back to the newest version that is not withdrawn. Called by deletion and removal.                                                       |

A refusal is an outcome and never an exception. An `invalid_version` answer names a reason, in order: `sections_incomplete`, `coverage_mismatch`, `item_invalid`, `refused_content`, `evidence_missing`, `evidence_unresolved`, `band_invalid`, `restored_from_invalid`. It names the item index when one item caused it. A refusal writes nothing, not even the Brain. `packages/database/src/context-brain-repository.ts` parses each answer by its exact keys.

## Locks and order

1. The scope row is locked for share: the Company, or the Role when a Role is named. An archive of it waits for the door.
2. Each cited context item is locked for share. Removing an item waits for the door, so a quote cannot lose its segment between the check and the write.
3. The Brain is locked for update. Two publishes of one Brain take turns.
4. A content checksum equal to the current version's answers `unchanged` before the lock check, so a publish retried after its own commit is safe. A different `lock_version` answers `stale`.
5. A known `build_id` answers `replayed` before anything is locked.

Any code that removes context items locks them before it locks Brains, the order the writer follows.

`scripts/local/verify-context-brain-build-concurrency.ts` races two first publishes of one Brain, and a publish against a withdrawal of the live version in each order. It proves the second session is blocked on the Brain lock, that no deadlock occurs, and that a publish that read the Brain before a withdrawal is `stale`.

## Withdrawal

`private.withdraw_context_brain_versions` locks the affected Brains in id order. A Brain whose current version is in the set first points at its newest version that is not in the set and not withdrawn, or at none, and its lock version rises. Then each version in the set gets `withdrawn_at`. After withdrawal of every version `private.load_context_brain` answers `not_built`, and the next publish names the Brain's lock version and replaces nothing.

## Content stays out of plumbing

Item text, quotes and web titles are client or public text and count as personal data. They are stored only in the item and evidence rows and returned only by the Member reads and the build read. No door writes an audit row, outbox event or log with them. Publish answers carry identifiers, numbers and a reason. `packages/testkit/test/context-brain.test.ts` checks that a canary placed in item text and quotes never appears in a result or a thrown error.

## Invariants

- A Company has one Company Brain and a Role has one Brain, and a Brain's Company, Role and scope never change.
- A version, its sections, items and evidence never change. Only `withdrawn_at` goes from null to a time, once, and the quote of a context segment row of a withdrawn version goes from text to null, once.
- The current version of a Brain is never withdrawn.
- A composed item has valid evidence and a Member item has one Member statement. The writer enforces both rules. Table checks enforce only the shape of each evidence row, so a database role that bypasses the writer could store an item with no evidence.
- A composed publish writes a Member item only when the current version holds it unchanged: the same section, stable key, text, pinned flag and Member. Only a `member_edit` or `rollback` version can add or change one.
- A quote was found in its segment's text when it was written. It stays through a timed redaction of the item and is emptied only by a deletion request or a Member removal, on a withdrawn version.
- Every row belongs to one Company through composite foreign keys.

## Known gaps

- `app.context_brain_versions.build_id` has no foreign key. `app.context_brain_builds` points at its versions, and the version column is checked against it only by the settle door.
- A deletion request or a Member removal empties the quotes of the versions it withdraws, but the item text of those versions stays. It is never shown or used. The document of a withdrawn version carries a null quote for such a row, and no door returns a withdrawn version's evidence.
- Member edit, pin and rollback have no door. `private.store_context_brain_version` accepts their sources.
- No web page calls a Brain door. No workflow function calls `loadContextBrainForBuild` or `publishComposedContextBrainVersion`. Only the Company Brain and Role Brain builds publish, through their settle door. A Role Brain built this way goes live without approval and nothing reads it yet.
