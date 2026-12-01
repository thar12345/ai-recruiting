# Client context items

A context item is one document, job description, meeting transcript, chat thread, email thread, org chart or note that a client's assistant hands Provena for a Company and optionally a Role. One worker door accepts it, one part at a time, and stores it once with its provenance, the ask it answers, numbered segments and an ids-only event. A Member can add the same kind of item by pasting text or uploading a file, and Provena mirrors each Role's job descriptions and intake transcripts as items, both described in [Member items and the import](#member-items-and-the-import). Extraction reads each complete item, described in [context-extraction.md](context-extraction.md). The text is redacted after a retention period or on a client's request, described in [client-context-retention.md](client-context-retention.md). What Provena asks for is in [Context requests](#context-requests). Connection, sign-in and the `/mcp` endpoint are in [client-connect.md](client-connect.md) and [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).

## Components

| Layer                | File                                                          |
| -------------------- | ------------------------------------------------------------- |
| Domain vocabulary    | `packages/domain/src/client-context-item.ts`                  |
| Application command  | `packages/application/src/client-context-intake.ts`           |
| Store adapter        | `packages/database/src/client-context-item-repository.ts`     |
| Event contract       | `packages/contracts/src/outbox-events.ts`                     |
| Migration            | `supabase/migrations/20261130133842_context_items.sql`        |
| Sync migration       | `supabase/migrations/20261130133844_context_sync_tools.sql`   |
| Sync commands        | `packages/application/src/client-context-sync.ts`             |
| Member item rules    | `packages/domain/src/client-context-member-item.ts`           |
| Member commands      | `packages/application/src/client-context-manual.ts`           |
| Member adapter       | `packages/database/src/client-context-manual-repository.ts`   |
| Manual migration     | `supabase/migrations/20261130133845_context_manual_items.sql` |
| Ask catalogue        | `packages/domain/src/client-context-ask.ts`                   |
| Request rules        | `packages/domain/src/client-context-request.ts`               |
| Request commands     | `packages/application/src/client-context-requests.ts`         |
| Request adapter      | `packages/database/src/client-context-request-repository.ts`  |
| Request migration    | `supabase/migrations/20261130133843_context_requests.sql`     |
| Follow-ups           | [client-context-follow-ups.md](client-context-follow-ups.md)  |
| Sweep                | `apps/workflows/src/inngest/sweep-context-requests.ts`        |
| Request parity       | `scripts/database/context-request-vocabulary.test.ts`         |
| Request concurrency  | `scripts/local/verify-context-request-concurrency.ts`         |
| SQL and TS parity    | `scripts/database/context-item-catalogue.test.ts`             |
| Concurrency lane     | `scripts/local/verify-context-item-intake-concurrency.ts`     |
| Personal-data canary | `packages/testkit/test/client-context-intake.test.ts`         |
| Member canary        | `packages/testkit/test/client-context-manual.test.ts`         |

## Data

| Table                             | Holds                                                                                                                                     | Status                                                    |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `app.context_items`               | One item: Company, optional Role, sending connection or adding Member, kind, source group, origin label, title, link, date, digest, text. | **status** `receiving`, `complete`, `refused`, `redacted` |
| `app.context_item_parts`          | The parts of an item that is still receiving. Deleted when the item completes, is refused or expires.                                     | none                                                      |
| `app.context_item_segments`       | The numbered segments of a complete item, so evidence can point at an exact place. The text is null once the item is redacted.            | none                                                      |
| `app.context_item_refusals`       | One row per connector call refused before anything was stored: connection, Company, reason, source group, time, correlation id. No text.  | none                                                      |
| `app.context_item_daily_counters` | One row per connection with its UTC day, new items and stored bytes.                                                                      | none                                                      |
| `app.context_item_imports`        | One row per job description version or intake transcript the import handled: source table and id, Company, Role, item, outcome. No text.  | none                                                      |

All six are `exported`, have no runtime table privilege and are read by `provena_backup` through `backup_select`. `context_items.content`, `title`, `origin_label` and `source_url`, `context_item_parts.content` and `context_item_segments.text` are personal data, because they hold other people's names and messages. Refusals, counters and import rows hold none. Composite foreign keys tie an item to its Company's Roles and connections: `(company_id, role_id)` references `app.roles` and `(connection_id, company_id)` references `app.client_connections`, so a row can never pair a Company with another Company's Role or connection. A duplicate row references the item it repeated through `(duplicate_of_item_id, company_id)`. An import row references its Role through `(company_id, role_id)` and its item through `(item_id, company_id)`, and has no foreign key to the source tables, which the import never changes. `context_items.ask_id` and `ask_linked` hold the ask an item answered, described in [The ask link](#the-ask-link). `retention_expires_at`, `redaction_reason` and the record table `app.context_redactions` are described in [client-context-retention.md](client-context-retention.md).

### States

| State       | Meaning                                                                                                                                                   | Text kept |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `receiving` | Parts are still missing. `receiving_expires_at` is 24 hours after the first part.                                                                         | In parts  |
| `complete`  | Every part arrived. The text, digest, byte length and segments are stored.                                                                                | Yes       |
| `refused`   | `too_large` (total bytes or segments) or `duplicate` of a complete item.                                                                                  | No        |
| `redacted`  | The text was removed by the retention clock, a client's request or a Member. `content` and every segment text are null and `redaction_reason` says which. | No        |

## Provenance

`provenance` is `assistant_reported` for a connector item and `member` for an item a Member added or the import mirrored. The text, source group and origin label are what the sender reported, and nothing verifies them. A check constraint pairs a connector item with a connection, no Member and one of the six client source groups, and a Member item with a Member, no connection and one of `member_upload`, `member_paste` or `role_intake`. The domain lists the nine groups in `contextItemSourceGroups`.

## The accept door

`private.accept_context_item_part` is worker-only and never raises for a refusal. The Company comes from the connection, never from input. The order of checks is fixed.

1. Shape. Any malformed field is `invalid_request`, with nothing locked or written. The door checks every constrained shape itself, so a check constraint never fails on a row that holds submitted text. A connector cannot claim a Provena-side source group.
2. Scope. The connection must belong to the Company and be active, and the Company must be active and not archived. Otherwise `not_found`.
3. Idempotency. The key is hashed. A recorded request with the same hash replays its stored answer, unless the answer names an item that is gone or expired while receiving. The part is then processed again against the restarted item. A different request under the same key is `idempotency_conflict`.
4. Scope. An ask id of the Company sets the item's scope: the ask's Role, or the whole Company. A Role reference, when given, must name that same scope. An unknown ask or reference, one of another Company, or the reference of an archived Role is `not_found`. A reference alone sets the scope to its Role. See [The ask link](#the-ask-link).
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

A multipart item arrives under one item key with a part index and a part count. Parts arrive in any order and may be retried. The item completes only when every index from 1 to the count has arrived. A CRLF split across two parts becomes one LF, because normalization runs on the joined text. An item still `receiving` after 24 hours is never extracted. The next part sent under its key deletes it and starts a new item, and the retention sweep deletes it with its parts if no part comes. The partial index `context_items_receiving_idx` covers `receiving` rows by expiry.

## Segments

`private.segment_context_item_text` is the only splitter. It has no grant and is called inside the door. A kind in `contextItemSegmentModes` with mode `lines` (`meeting_transcript`, `chat_thread`, `email_thread`, `org_chart`) splits at every newline. Mode `paragraphs` splits at every blank line, where a line of only spaces or tabs is blank. A unit with no non-space character is dropped. The rest keep their text exactly. A unit over the segment limit is cut into consecutive pieces. Positions run from 1 with no gaps. Splitting in SQL means the segments never depend on the order the parts arrived in. A Context Brain evidence row references `(item_id, position)`, so a segment is emptied by redaction and never deleted. See [context-brains.md](context-brains.md).

## Dedupe

The digest is the SHA-256 of the assembled text after only the byte-order mark and line-ending changes. Nothing is trimmed or Unicode-normalized, so a quote still matches the stored text. Dedupe compares within one Company and one scope, which is a Role or the Company as a whole, against `complete` items only, across connector and Member items. A transaction advisory lock on the Company, scope and digest orders two submissions of the same text. The accept door and `private.store_member_context_item` build the same lock key, and `scripts/database/context-item-catalogue.test.ts` fails when they differ. The unique index `context_items_content_key` is the backstop. A second connector submission returns `duplicate` with the first item's id. It keeps a `refused` row with `duplicate_of_item_id`, no text and no event. A Member add or an import of a repeated text answers `duplicate` with the existing item and writes no refused row. A redacted item does not block a fresh copy.

## Idempotency

The record scope is `context_item.submit` and the key is the connection id with the SHA-256 of the caller's key. The request hash covers every argument except the correlation id, including the ask id and the Role reference, with the text replaced by its digest. Raw keys are never stored.

- Recorded and replayed for 30 days, until the retention sweep deletes the record and frees the key: `accepted`, `received`, `duplicate`, `source_not_allowed`, `too_large`, `part_conflict`, and `not_found` for an ask or a Role reference.
- Not recorded: `limit_reached`, so the same key can succeed once the day rolls over. `invalid_request`, `idempotency_conflict` and a connection `not_found` write nothing.
- A record that names an item that is gone, or that expired while receiving, is not replayed. The record is replaced and the part is processed against the restarted item.
- An item key is a second, item-level replay: a complete key answers `accepted` and a refused key repeats its reason, only when the part's metadata and digest match what the item stored.

## Locks

The order is the connection (`for share`), the connection's counter row (`for update`), the idempotency record, the item (`for update`), the content advisory lock, the existing complete item (`for share`), then the request (`for update`, only to move a queued request to `in_progress`). A disconnect or a narrowing takes the connection `for update`, so it waits for an accept in flight and cannot start between the checks of one. The door locks no grant row. The counter row serializes one connection's submissions. `scripts/local/verify-context-item-intake-concurrency.ts` races two connections of one Company sending the same text, one connection sending it under two keys, one key sent twice, and the last two parts of an item, and proves each second session is blocked.

## The ask link

An assistant names the ask an item answers and, for a Role, the Role's opaque reference. The accept door stores both facts on the item and answers what became of the ask.

- **Role reference.** `app.roles.public_id` is a random uuid, unique across Companies and never the row id. An assistant is shown only this reference, through the open-asks read, and the door resolves it only inside the caller's Company, so it authenticates nothing. The Role id never reaches an assistant.
- **Scope.** With an ask, the item's Role is the ask's Role. A reference that does not resolve to that same scope is `not_found`, so a Role reference on a Company ask is `not_found`. Without an ask, a reference gives Role scope and no reference gives Company scope. Such an item is unsolicited context.
- **`ask_id` and `ask_linked`.** `ask_id` references `app.context_request_asks (id, company_id)`, so an item can never name another Company's ask. `ask_linked` is true when the ask could still be answered when the item's first part arrived, and false when it had closed. The two are null together. The flag is fixed at the first part, so an item that started while its request was open stays linked after the request expires.
- **`askStatus`.** Every `accepted`, `received` and `duplicate` answer carries `linked`, `closed` or `none`. An item for a closed ask is still stored, unlinked, in the ask's scope. The `provena_submit_context` tool reports it as `ask_closed`.
- **Duplicates.** A text another ask also needs is refused as `duplicate` of the earlier item. The refused row keeps its `ask_id` and `duplicate_of_item_id`, which links the second ask to the earlier item with no link table.
- **Item key.** A part that names a different ask than the item's first part is `part_conflict`.
- **First activity.** The first linked `accepted` or `duplicate` item moves a `queued`, unexpired request to `in_progress` and sets `first_activity_at`, under the request row lock. A `received` part does not. The same transition is made by the first result of `private.record_context_ask_results`.

### Reported sources

`app.client_connections.reported_source_groups` holds the kinds of source the assistant last said it can reach, sorted, and `sources_reported_at` says when. Both are null until the first report, and an empty list is a valid report. `private.record_reported_context_sources` writes them for an active connection of an active Company and leaves `lock_version` alone, so a Member's narrowing never fails because the assistant reported. The values are self-reported and unverified, and they do not change what the client allowed. `private.load_company_client_connections` returns them as `reportedSourceGroups` and `sourcesReportedAt`.

## The event

`provena/context-item.extraction.requested.v1` is registered in lane `bulk`. Its payload is the strict envelope with `candidacyId` and `causationId` null, `companyId` set, `roleId` the Role the item resolved to or null, and `recordId` the item. It holds no text, title or label. `extract-context-item-v1` consumes it and reads the item inside its own step. See [context-extraction.md](context-extraction.md).

## Member items and the import

A Member item and an imported item are written only by `private.store_member_context_item`, which has no grant and trusts its callers to have checked the actor, the shape and the scope.

### The shared writer

1. The text is normalized like the connector door's: one leading byte-order mark is removed and CRLF and CR become LF.
2. Text with no non-space character is `empty_content`. A control character other than tab, line feed and carriage return is `invalid_text`. Over `contextItemMaximumBytes`, or over `contextItemMaximumSegments` counted by the kind's split mode, is `too_large`. Nothing is written for a refusal.
3. The content lock is taken, then the `complete` item of the same Company, scope and digest is read `for share`. Finding one answers `duplicate` with its id.
4. Otherwise one `complete` item is inserted with provenance `member`, the adding Member, one part, no connection and no ask, followed by its segments and one extraction event in the same transaction.

Outcomes: `added`, `duplicate`, `empty_content`, `invalid_text`, `too_large`.

### Member doors

`private.add_member_context_item` is web-only and never raises for a refusal. Any active Member may add to any Company. The order of checks is fixed.

1. The Member and auth user pair must be an active Member, or `actor_forbidden`.
2. Shape. The kind is `meeting_transcript`, `job_description`, `document` or `note`, the source group is `member_upload` or `member_paste`, and the title is stored normalized. Anything else is `invalid_request`, with nothing locked.
3. Idempotency. The scope is `context_item.member_add` and the key is the Member id with the caller's key. The request hash covers every argument except the correlation id, with the text replaced by its digest. The same request replays its answer and another under the key is `idempotency_conflict`. `added` and `duplicate` are recorded for 30 days and every other outcome writes nothing, so a refused call leaves its key free.
4. Scope. An unknown Company is `not_found` and an archived one `company_archived`. A Role of another Company is `not_found` and an archived Role `role_archived`. A draft or paused Role is allowed. The Role, or the Company for a Company-wide item, is locked `for share`, so an archive waits for the add.
5. The shared writer runs with the origin label `Member upload` or `Member paste` and no source date. An added item writes one `context_item.added` audit row holding the Company, Role, kind and source group.

Outcomes: `added`, `duplicate`, `not_found`, `company_archived`, `role_archived`, `empty_content`, `invalid_text`, `too_large`, `idempotency_conflict`, `invalid_request`, `actor_forbidden`.

`private.remove_member_context_item` is web-only. Any active Member may remove any Member or imported item, including one of an archived Company or Role. It locks the item `for update`. An unknown item, or one still receiving or refused, is `not_found`. A connector item is `connector_item` and nothing changes, because a client's deletion request removes it. A removed item is `already_removed`. Otherwise the item becomes `redacted` with the reason `member_removal`: `content` and every segment text are cleared, and the title, origin, kind, group, dates, digest and segment positions stay. The item's facts and quotes are deleted and a queued or running extraction of it is cancelled as `item_unavailable`, as described in [context-extraction.md](context-extraction.md). Every Brain version that cites the item is withdrawn and its evidence quotes of the item are emptied, as described in [client-context-retention.md](client-context-retention.md). One `provena/context-item.removed.v1` event, one `context_item.removed` audit row holding the Company, Role, kind and source group, and one completed `app.context_redactions` record are written in the same transaction. Outcomes: `removed`, `already_removed`, `connector_item`, `not_found`, `invalid_request`, `actor_forbidden`.

### File and size rules

`parseMemberContextPaste` and `parseMemberContextUpload` in `packages/domain/src/client-context-member-item.ts` check a request before any door. The ceiling is `memberContextItemMaximumBytes`, the intake transcript ceiling. An upload is a `.md`, `.txt` or `.vtt` file with a declared type from `transcriptUploadMediaTypes`, a name with no path, UTF-8 text, and for `.vtt` a `WEBVTT` header, and any of the three may carry any Member kind. `memberContextItemRefusalCodes` names the five refusals, and `unsupported_file` exists only here. `addMemberContextItem` in `packages/application/src/client-context-manual.ts` returns a refusal without calling the port. The text reaches the door exactly as given. The Member doors have no screen yet.

### The import

`private.import_role_inputs_as_context` is worker-only. It takes a batch of 1 to 100 and returns counts and `hasMore`, never an identifier. `private.role_inputs_to_import` has no grant and is the one definition of a source not yet mirrored: the job description version a Role names as current, only when its fetch succeeded and it has text, and every intake transcript, of a Role that is not archived in an active Company, with no row in `app.context_item_imports`. For each source, oldest first, the door takes an advisory lock named for the source, skips it if another run handled it meanwhile, stores the text through the shared writer and records the source.

| Source              | Kind                 | Title                    | Text                                                       | Date                                 |
| ------------------- | -------------------- | ------------------------ | ---------------------------------------------------------- | ------------------------------------ |
| Job description     | `job_description`    | `Job description v<n>`   | `effective_text`                                           | Day the version was created          |
| Pasted transcript   | `meeting_transcript` | `Intake transcript v<n>` | `raw_text`                                                 | Day of the call, else of the capture |
| Uploaded transcript | `meeting_transcript` | `Intake transcript v<n>` | Its lines, `speaker: text` or the text alone, one per line | Day of the call, else of the capture |

Every imported item has group `role_intake`, origin `Role intake` and the source row's author as its adding Member. A date outside 1990-01-01 to tomorrow is dropped. The outcome recorded is `imported`, `duplicate` (a complete item already held the text, and its id is kept), `too_large`, or `unusable` for empty text or a forbidden control character. The door writes no audit row, because the item and the import row are the record, and it never writes `app.job_description_versions`, `app.intake_transcripts` or `app.transcript_lines`. A removed imported item is not imported again, because its import row stays.

### Locks

A Member add takes an advisory lock named for the Member and key, the scope row `for share`, the content lock, then the existing item `for share`. A removal takes one item `for update`, then the Brains of the versions that cite it, the order the publish door uses: an item before a Brain. The import takes the source lock, then the content lock. None waits on a connection, counter or request row, so there is no cycle with the accept door or the request doors. `scripts/local/verify-context-item-intake-concurrency.ts` races a Member add against a connector submission of the same text in both orders and shows the second session waiting before the first commits. The lane does not name the lock it waits on. `scripts/database/context-item-catalogue.test.ts` pins the two doors' content lock keys equal.

### The removal event

`provena/context-item.removed.v1` is registered in lane `interactive`. Its payload is the strict envelope with `candidacyId` and `causationId` null, `companyId` set, `roleId` the item's Role or null, and `recordId` the item. It holds no text or title. `build-context-brain-v1` consumes it as an `item_removed` build trigger for the Brain the event names: the Role's Brain for a Role item, the Company Brain for a Company-wide item. See [context-brain-builds.md](context-brain-builds.md).

## Context requests

A context request is Provena saying what it needs from a connected Company, as a list of asks from a fixed catalogue. Requests are queued automatically when a client connects and when a Role needs context, and by a Member who wants fresh context. Each active connection then answers the asks separately.

### The catalogue

`packages/domain/src/client-context-ask.ts` holds 18 asks in `contextAskCatalogue`, nine with scope `company` and nine with scope `role`. A nineteenth code, `member_question`, is not in the catalogue: it is the one ask a Member writes, and `contextRequestAskCodes` lists the catalogue codes and then that one. Each has a stable code, a scope, a sentence saying what Provena wants, the item kinds that answer it and the source groups where it is usually found, most likely first. The catalogue is closed (D7): a code is never reused for another meaning, and a change needs a migration and Product's approval of the wording.

- The sentences describe what is needed ("The job description for this role."). None tells the assistant to use a tool or connector, and none names a product or ends in a question. A domain test pins this.
- Only the codes are stored. `private.context_ask_codes` lists the nine codes of each scope in catalogue order, the `ask_code` check constraint lists all 18 and `member_question`, and `scripts/database/context-request-vocabulary.test.ts` fails when SQL and the domain differ. The wording, item kinds and source groups never reach the database.
- `contextAskSourceHints` keeps the ask's usual source groups that a connection allows. When none is allowed the ask is still shown, with no hint.
- `contextAskCodesForSection` maps each Brain section to the asks that would fill it, as [client-context-follow-ups.md](client-context-follow-ups.md#the-rules) describes.

### Tables

| Table                      | Holds                                                                                                                                                                                                                                                   | Status                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `app.context_requests`     | One request: Company, optional Role, kind, who queued it (`client_connect`, `member`, `sweep` or `brain_build`) and which Member or build, queue time, expiry, activity, fulfilment, supersede and cancel facts.                                        | **status** queued, in_progress, fulfilled, expired, cancelled |
| `app.context_request_asks` | One row per ask of the request, with its position: nine catalogue asks for a Company or Role request, one to nine for a gap follow-up and one `member_question` for a Member's question. The code is stored, and the text only for a Member's question. | none                                                          |
| `app.context_ask_results`  | One row per ask per connection: `found`, `nothing_found`, `source_unavailable` or `declined`. The first report wins.                                                                                                                                    | none                                                          |

All three are `exported`, have no runtime table privilege and are read by `provena_backup` through `backup_select`. `(company_id, role_id)` references `app.roles`, `(request_id, company_id)` and `(ask_id, company_id)` reference their parents and `(connection_id, company_id)` references `app.client_connections`, so a request, ask or result can never pair a Company with another Company's Role, request or connection. A Member question's text is personal data and is described in [client-context-follow-ups.md](client-context-follow-ups.md#member-questions); nothing else in the three tables is.

### Kinds

| Kind              | Queued                                                                                                                                                                                                |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `company_initial` | Once per Company, ever, when a connection becomes active or the sweep finds a connected Company without one.                                                                                          |
| `role_initial`    | Once per draft or active Role, ever, by the Role door, the accept door or the sweep.                                                                                                                  |
| `refresh`         | By a Member, for a Company or a Role, while no request of that scope is open.                                                                                                                         |
| `follow_up`       | By a build that found gaps (`brain_build`) or by a Member's question (`member`), written only by `private.queue_context_follow_up`. See [client-context-follow-ups.md](client-context-follow-ups.md). |

Unique indexes make the initial kinds once per scope, and a partial unique index makes a refresh one while open (`nulls not distinct`, so a Company scope counts as one scope). A paused or archived Role is `not_found` in the doors and skipped by the sweep.

### The writer

`private.queue_context_request` has no runtime grant and writes every request but a `follow_up`, which `private.queue_context_follow_up` writes under the same scope lock. Its steps are fixed.

1. It takes a transaction advisory lock named for the scope, `context_request:<company>:<role or company>`, so racing callers queue one request.
2. A Company that is not active and unarchived, or a Role that is not a draft or active Role of that Company, is `not_found`.
3. A Company with no active connection is `no_active_connection`, and nothing is written, so the screen can offer the manual path.
4. An open request of the scope past its window is first recorded as `expired`.
5. An initial kind with an existing request of that kind, in any state, answers `already_queued` with it. A refresh with an open `company_initial`, `role_initial`, `refresh` or gap follow-up of the scope answers `already_open` with it, so asks are never duplicated. An open Member question does not stop a refresh.
6. Otherwise it inserts the request, its asks in catalogue order and one `provena/context-request.queued.v1` outbox row in the same transaction. The unique indexes are the backstop behind the lock.

`private.queue_initial_context_requests` queues a `company_initial` and then a `role_initial` for each draft or active Role without one, oldest Role first, and stops at a limit. It is idempotent.

### Triggers

- **A client connects.** `private.accept_client_connection` calls the initial queue for the Company inside the consent transaction, at most 200 requests, after the connection and its source grants exist and before the code is issued. A resumed sign-in calls it too, so a Role made since the first Allow gets its request, and it queues nothing already queued. The door's return shape is unchanged and `outboxEventId` is the first event the transaction wrote: the Company Brain event for a new Company, otherwise the first request event, otherwise null. The web action wakes the dispatchers whenever it is set.
- **A Role is created.** `private.request_role_context` is the web door a Role screen calls. The current Role creation code is not touched and nothing triggers on `app.roles`, so the current flow cannot stall. The sweep catches Roles made by the current screens or by chat.
- **A Member asks again.** `private.request_context_refresh` queues a refresh for a Company, or a Role when `p_role_id` is set. A Member door writes one `context_request.queued` audit row with the Company, Role and kind. Automatic queues write none: the request and its `queued_by` are the record.

### States and answerability

| State         | Meaning                                                                                                           |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `queued`      | Waiting for the first result.                                                                                     |
| `in_progress` | The first result arrived. `first_activity_at` is set.                                                             |
| `fulfilled`   | Every ask has a result from at least one connection. `fulfilled_at` is set.                                       |
| `expired`     | The window passed. `expired_at` records when something noticed.                                                   |
| `cancelled`   | The Role (`role_archived`) or Company (`company_archived`) was archived. Ending every connection does not cancel. |

Time is authoritative. An open request can be answered until `expires_at`, 14 days after it was queued. A fulfilled request stays answerable by connections that have not reported on it for 7 days after `fulfilled_at`, or until a newer request that asks the whole catalogue (`company_initial`, `role_initial` or `refresh`) is queued for the same scope, which sets `superseded_at` on it, so a connection sees each ask code of a scope once. A Member question is never superseded, and a gap follow-up supersedes nothing. Both ends are exclusive, and an expired or cancelled request is never answerable. `private.context_request_answerable` decides this in every read and write, so a request past its window is closed whether or not the sweep has recorded it.

### Per connection

An ask is open for a connection until that connection reports on it (D11). `private.open_context_asks_for_connection` is the one definition: the asks of requests that can still be answered, whose Role is not archived, with no result from that connection. The worker read `private.load_open_context_asks` returns at most 200 of them, oldest request first, with `truncated` and the source groups the connection allows, sorted. Each ask carries `questionText`, the Member's question for a `member_question` ask and null for a catalogue ask. `private.record_context_ask_results` takes 1 to 50 results, each exactly an ask id and an outcome with no ask twice, and refuses the report whole otherwise. It locks the connection (share), then the request (update), and every ask must belong to the request. The first report for an ask and connection is stored and a repeat is counted as already reported. The first result moves a request to `in_progress`, and the result that completes the asks makes it `fulfilled`. A report on a request that can no longer be answered is `request_closed` and writes nothing.

The application applies the allowed sources. `listOpenContextAsks` in `packages/application/src/client-context-requests.ts` says each ask in the catalogue's words with the hints for the groups the connection allows. A `member_question` ask is described as `author` `provena_member`, with its text, item kind `note` and no source hints, and every other ask as `author` `provena`. An ask code the catalogue does not know, a Member question with no text or a catalogue ask with text throws `ContextAskCatalogueDriftError`, so the read fails closed.

`openRequest` in `private.load_client_connection_status` and `private.load_company_client_connections` is true when at least one ask is open for that connection, and always false for an inactive connection.

### The sweep

`sweep-context-requests-v1` runs every five minutes, one at a time, and only while MCP Connect is configured. It calls `private.sweep_context_requests` with a limit of 200: it queues the missing `company_initial` and `role_initial` requests of connected Companies, lowest Company id first, then records the expiry of open requests past their window, then cancels requests of archived Roles and Companies. Queueing comes first because it takes each scope's advisory lock before that scope's request rows, like every other path. The expiry and cancel steps skip rows another transaction holds and never wait, and the next sweep finds them. Queueing a scope also records the expiry of that scope's own past-due open request, which the sweep's expired count then omits. A second step, `import-role-inputs`, calls the import with a batch of 25, so a failed import retries without repeating the sweep. A third step, `requeue-context-item-extractions`, calls `private.requeue_context_item_extractions` with a batch of 100 to queue or redispatch extractions that never ran or stalled, as described in [context-extraction.md](context-extraction.md). A fourth step, `queue-due-context-brain-builds`, calls `private.queue_due_context_brain_builds` with a batch of 25 to end composing builds whose lease lapsed and to queue the Company Brain builds that are due, as described in [context-brain-builds.md](context-brain-builds.md). The output holds counts and `hasMore` for each step, no identifier.

### Locks

Every writer of requests takes the scope's advisory lock before any request row of that scope: the Member doors and the accept door through `private.queue_context_request`, which then records the scope's past-due expiry and inserts, and the sweep, which queues before it touches rows. The sweep's expiry and cancel steps take rows with `skip locked` and never wait while holding them. The report door takes the connection `for share` and then one request `for update`, and takes no advisory lock. The item accept door takes a request row last, after its connection, counter, item and content locks, and only to move a queued request to `in_progress`. Nothing waits on a connection row while holding a request row, so there is no cycle with a disconnect (grant, then connection) or the item accept door (connection first), and none between a sweep and a Member's refresh or an Allow. `scripts/local/verify-context-request-concurrency.ts` races a Member's Role request against the sweep, two refreshes of one scope, two connections reporting the last asks of one request, the sweep against a path that holds a scope's lock and then records its past-due request, the follow-up of a build against the follow-up of a newer build, and two Member questions of one scope, and proves each second session is blocked.

### The event

`provena/context-request.queued.v1` is registered in lane `interactive`. Its payload is the strict envelope with `candidacyId` and `causationId` null, `companyId` set, `roleId` the Role or null, and `recordId` the request. It holds no ask, Role title or text. Nothing consumes it yet.

## Content stays out of plumbing

- The door answers a closed outcome and ids. Refusal rows, counters, idempotency records and the event hold no submitted text.
- `acceptClientContextItemPart` refuses a malformed or oversized part before the port is called and never catches or logs a failure.
- `createClientContextItemRepository` and `createClientContextManualRepository` read each answer by its exact keys and replace every failure with the runtime's fixed error and no cause, because a constraint failure can quote the row it refused.
- The Member doors, the removal and the import answer closed outcomes, ids and counts. Their audit rows hold the Company, Role, kind and group, their events hold ids, and their idempotency records hold the answer. None holds a title or text.
- No log line is written for an item.

## Invariants

- A connector item is written only through a connection of the Company it names.
- A refusal never writes text. A refused item keeps none.
- One `complete` item exists per Company, scope and digest, whether a connector, a Member or the import wrote it.
- A Member or imported item is written only by `private.store_member_context_item`.
- A `follow_up` request is written only by `private.queue_context_follow_up`, and every other kind only by `private.queue_context_request`.
- The import handles each source once and never writes the job description, transcript or transcript line rows.
- A redacted item holds no text in its row or its segments, and has a `redaction_reason`.
- An item completes once, with one event, whatever order its parts arrive in and however often they are retried.
- Segment positions run from 1 with no gaps and no segment of a complete item is empty.

## Known gaps

- No screen calls `private.add_member_context_item`, `private.remove_member_context_item` or `private.request_context_deletion`. The `provena_submit_context` tool calls the accept door and the sweep calls the import.
- Once MCP Connect is on, the import copies the current job description and every intake transcript of each unarchived Role of every active Company into `app.context_items`. The retention clock redacts those copies like any other item, 90 days after the last Role of the Company is archived or after the copy was made, whichever is later.
- Redaction keeps the free-text title, the origin label, the digest and the byte and segment counts, by design. The title and label may hold personal data and no flow clears them.
- A source recorded as `duplicate` of an item that is later removed is not imported again, so its text has no item.
- An uploaded transcript is mirrored as its `speaker: text` lines without cue timings, so a quote matches that text, not the file. Only a Role's current job description version is mirrored, so a version replaced before the import runs never is.
- No screen calls the Role or refresh door, no page calls `private.load_company_client_connections` so nothing shows `reportedSourceGroups`, and nothing consumes the request event.
- A request is fulfilled only by results. A linked item does not answer its ask, so a request whose assistant never calls `provena_finish_request` stays `in_progress` until it expires.
- The ask wording has not been approved by Product.
- A refresh queued before the sweep has queued a Role's `role_initial` leaves two open requests for that Role, because the initial kind ignores an open refresh.
- Nothing deletes old requests, asks or results. Retention clears only the text of a Member question.
- No screen calls the question or status door, and a Member edit of a Brain plans no follow-up. See [client-context-follow-ups.md](client-context-follow-ups.md#known-gaps).
- A timed redaction keeps the facts and quotes of finished extractions. They are never composed again and a deletion request deletes them. See [client-context-retention.md](client-context-retention.md).
- An unsolicited item can name only a Role whose reference the assistant learned from an open ask.
