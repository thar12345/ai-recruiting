# Client context items

A context item is one document, job description, meeting transcript, chat thread, email thread, org chart or note that a client's assistant hands Provena for a Company and optionally a Role. One worker door accepts it, one part at a time, and stores it once with its provenance, numbered segments and an ids-only event. Nothing reads the text yet. Connection, sign-in and the `/mcp` endpoint are in [client-connect.md](client-connect.md) and [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).

## Components

| Layer                | File                                                      |
| -------------------- | --------------------------------------------------------- |
| Domain vocabulary    | `packages/domain/src/client-context-item.ts`              |
| Application command  | `packages/application/src/client-context-intake.ts`       |
| Store adapter        | `packages/database/src/client-context-item-repository.ts` |
| Event contract       | `packages/contracts/src/outbox-events.ts`                 |
| Migration            | `supabase/migrations/20261129141801_context_items.sql`    |
| SQL and TS parity    | `scripts/database/context-item-catalogue.test.ts`         |
| Concurrency lane     | `scripts/local/verify-context-item-intake-concurrency.ts` |
| Personal-data canary | `packages/testkit/test/client-context-intake.test.ts`     |

## Data

| Table                             | Holds                                                                                                                                     | Status                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `app.context_items`               | One item: Company, optional Role, sending connection or adding Member, kind, source group, origin label, title, link, date, digest, text. | **status** `receiving`, `complete`, `refused`, `redacted` |
| `app.context_item_parts`          | The parts of an item that is still receiving. Deleted when the item completes, is refused or expires.                                     | none                                                      |
| `app.context_item_segments`       | The numbered segments of a complete item, so evidence can point at an exact place.                                                        | none                                                      |
| `app.context_item_refusals`       | One row per connector call refused before anything was stored: connection, Company, reason, source group, time, correlation id. No text.  | none                                                      |
| `app.context_item_daily_counters` | One row per connection with its UTC day, new items and stored bytes.                                                                      | none                                                      |

All five are `exported`, have no runtime table privilege and are read by `provena_backup` through `backup_select`. `context_items.content`, `title`, `origin_label` and `source_url`, `context_item_parts.content` and `context_item_segments.text` are personal data, because they hold other people's names and messages. Refusals and counters hold none. Composite foreign keys tie an item to its Company's Roles and connections: `(company_id, role_id)` references `app.roles` and `(connection_id, company_id)` references `app.client_connections`, so a row can never pair a Company with another Company's Role or connection. A duplicate row references the item it repeated through `(duplicate_of_item_id, company_id)`.

### States

| State       | Meaning                                                                           | Text kept |
| ----------- | --------------------------------------------------------------------------------- | --------- |
| `receiving` | Parts are still missing. `receiving_expires_at` is 24 hours after the first part. | In parts  |
| `complete`  | Every part arrived. The text, digest, byte length and segments are stored.        | Yes       |
| `refused`   | `too_large` (total bytes or segments) or `duplicate` of a complete item.          | No        |
| `redacted`  | The text was removed. The check constraints allow it, and nothing writes it.      | No        |

## Provenance

`provenance` is `assistant_reported` for a connector item and `member` for an item a Member added. The text, source group and origin label are what the sender reported, and nothing verifies them. A check constraint pairs a connector item with a connection, no Member and one of the six client source groups, and a Member item with a Member, no connection and one of `member_upload`, `member_paste` or `role_intake`. The domain lists the nine groups in `contextItemSourceGroups`.

## The accept door

`private.accept_context_item_part` is worker-only and never raises for a refusal. The Company comes from the connection, never from input. The order of checks is fixed.

1. Shape. Any malformed field is `invalid_request`, with nothing locked or written. The door checks every constrained shape itself, so a check constraint never fails on a row that holds submitted text. A connector cannot claim a Provena-side source group.
2. Scope. The connection must belong to the Company and be active, and the Company must be active and not archived. Otherwise `not_found`.
3. Idempotency. The key is hashed. A recorded request with the same hash replays its stored answer, unless the answer names an item that is gone or expired while receiving. The part is then processed again against the restarted item. A different request under the same key is `idempotency_conflict`.
4. Role. A Role must belong to the Company and not be archived, or the answer is `not_found`.
5. Source. The connection's grant for the source group must be granted, or the answer is `source_not_allowed` with a refusal row.
6. Part size. More than `contextItemPartMaximumCharacters` is `too_large` with a refusal row.
7. Item. A multipart item is found by the hash of its item key. An expired one is deleted with its parts and starts again. Changed metadata, or a part whose digest differs from the one the item stored for that index, is `part_conflict`, whatever the item's state. Otherwise a complete item answers `accepted` with no event and a refused item repeats its reason.
8. Daily caps. A new item beyond `contextItemDailyItemCap`, or a new part that takes the stored bytes beyond `contextItemDailyByteCap`, is `limit_reached` with a refusal row.
9. Store. The part is stored. The same index with other text is `part_conflict`, and the same text changes nothing.
10. Fewer parts than promised answer `received` with the count.
11. Assemble. The parts join in index order, one leading byte-order mark is removed and CRLF and CR become LF. The digest and byte length are taken from that text. Over `contextItemMaximumBytes` of that text, or over `contextItemMaximumSegments`, refuses the item as `too_large`.
12. Dedupe. See below.
13. Complete. The item row, its segments and one `provena/context-item.extraction.requested.v1` outbox row are written in one transaction, and the parts are deleted. An item that leaves `receiving` keeps the SHA-256 of each part it received in `part_digests`, so a later part under its key can be compared.

Outcomes: `accepted`, `received`, `duplicate`, `source_not_allowed`, `too_large`, `limit_reached`, `not_found`, `part_conflict`, `idempotency_conflict`, `invalid_request`.

## Limits

| Limit                                   | Constant                              | Enforced by                                    |
| --------------------------------------- | ------------------------------------- | ---------------------------------------------- |
| Characters in one call                  | `contextItemPartMaximumCharacters`    | The door and the parts table check.            |
| Bytes in one item, after normalization  | `contextItemMaximumBytes`             | The door and the items table check.            |
| Parts in one item                       | `contextItemMaximumParts`             | The door and the items table check.            |
| Segments in one item                    | `contextItemMaximumSegments`          | The door and the items table check.            |
| Characters in one segment               | `contextItemSegmentMaximumCharacters` | The segmenter and the segments table check.    |
| Hours an item may stay `receiving`      | `contextItemReceivingLifetimeHours`   | The door and the `receiving_expires_at` check. |
| New items per connection per UTC day    | `contextItemDailyItemCap`             | The door, through the counter row.             |
| Stored bytes per connection per UTC day | `contextItemDailyByteCap`             | The door, through the counter row.             |

`packages/domain/src/client-context-item.ts` names each once, and `scripts/database/context-item-catalogue.test.ts` fails when a literal in the migration differs. The total byte limit counts the assembled text after the byte-order mark and line-ending changes, and is the intake transcript ceiling. The per-call character limit is one named constant because nobody has measured how faithfully an assistant copies long text, so it may be lowered. The per-call count is code points of the text as sent, before any byte-order mark or line ending is changed.

## Multipart assembly and expiry

A multipart item arrives under one item key with a part index and a part count. Parts arrive in any order and may be retried. The item completes only when every index from 1 to the count has arrived. A CRLF split across two parts becomes one LF, because normalization runs on the joined text. An item still `receiving` after 24 hours is never extracted. The next part sent under its key deletes it and starts a new item. The partial index `context_items_receiving_idx` covers `receiving` rows by expiry.

## Segments

`private.segment_context_item_text` is the only splitter. It has no grant and is called inside the door. A kind in `contextItemSegmentModes` with mode `lines` (`meeting_transcript`, `chat_thread`, `email_thread`, `org_chart`) splits at every newline. Mode `paragraphs` splits at every blank line, where a line of only spaces or tabs is blank. A unit with no non-space character is dropped. The rest keep their text exactly. A unit over the segment limit is cut into consecutive pieces. Positions run from 1 with no gaps. Splitting in SQL means the segments never depend on the order the parts arrived in.

## Dedupe

The digest is the SHA-256 of the assembled text after only the byte-order mark and line-ending changes. Nothing is trimmed or Unicode-normalized, so a quote still matches the stored text. Dedupe compares within one Company and one scope, which is a Role or the Company as a whole, against `complete` items only, across connector and Member items. A transaction advisory lock on the Company, scope and digest orders two submissions of the same text. The unique index `context_items_content_key` is the backstop. A second submission returns `duplicate` with the first item's id. It keeps a `refused` row with `duplicate_of_item_id`, no text and no event. A redacted item does not block a fresh copy.

## Idempotency

The record scope is `context_item.submit` and the key is the connection id with the SHA-256 of the caller's key. The request hash covers every argument except the correlation id, with the text replaced by its digest. Raw keys are never stored.

- Recorded and replayed while the record lives: `accepted`, `received`, `duplicate`, `source_not_allowed`, `too_large`, `part_conflict`, and `not_found` for a Role.
- Not recorded: `limit_reached`, so the same key can succeed once the day rolls over. `invalid_request`, `idempotency_conflict` and a connection `not_found` write nothing.
- A record that names an item that is gone, or that expired while receiving, is not replayed. The record is replaced and the part is processed against the restarted item.
- An item key is a second, item-level replay: a complete key answers `accepted` and a refused key repeats its reason, only when the part's metadata and digest match what the item stored.

## Locks

The order is the connection (`for share`), the connection's counter row (`for update`), the idempotency record, the item (`for update`), the content advisory lock, then the existing complete item (`for share`). A disconnect or a narrowing takes the connection `for update`, so it waits for an accept in flight and cannot start between the checks of one. The door locks no grant row. The counter row serializes one connection's submissions. `scripts/local/verify-context-item-intake-concurrency.ts` races two connections of one Company sending the same text, one connection sending it under two keys, one key sent twice, and the last two parts of an item, and proves each second session is blocked.

## The event

`provena/context-item.extraction.requested.v1` is registered in lane `bulk`. Its payload is the strict envelope with `candidacyId` and `causationId` null, `companyId` set, `roleId` the Role or null, and `recordId` the item. It holds no text, title or label. The consumer reads the item inside its own step.

## Content stays out of plumbing

- The door answers a closed outcome and ids. Refusal rows, counters, idempotency records and the event hold no submitted text.
- `acceptClientContextItemPart` refuses a malformed or oversized part before the port is called and never catches or logs a failure.
- `createClientContextItemRepository` reads each answer by its exact keys and replaces every failure with the runtime's fixed error and no cause, because a constraint failure can quote the row it refused.
- No log line is written for an item.

## Invariants

- A connector item is written only through a connection of the Company it names.
- A refusal never writes text. A refused item keeps none.
- One `complete` item exists per Company, scope and digest.
- An item completes once, with one event, whatever order its parts arrive in and however often they are retried.
- Segment positions run from 1 with no gaps and no segment is empty.

## Known gaps

- Nothing calls the door. No MCP tool submits context, and no Member or import path adds items.
- No function consumes the extraction event. The outbox dispatcher publishes it and nothing listens, and nothing re-drives a complete item that was never extracted.
- No sweep deletes expired `receiving` items, refusal rows or expired idempotency records.
- No door redacts an item. `segment.text` is not nullable, so redaction cannot clear it yet.
- A duplicate is linked only to the earlier item. It is not linked to a request, because no context request table exists.
- `added_by_member_id`, `retention_expires_at` and `redacted_at` have no writer.
- The Role is passed as an id. Nothing maps an assistant's Role reference to it.
