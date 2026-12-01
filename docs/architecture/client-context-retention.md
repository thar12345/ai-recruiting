# Client context retention

Raw client text has a lifetime. The text of every complete context item is redacted 90 days after the Company's last Role is archived or 90 days after the item arrived, whichever is later, or at once when a client asks, while the title, origin, kind, source group, dates, digest and segment positions stay. One cron function carries out deletion requests, keeps retention dates current, redacts text past its date and deletes rows that outlived their purpose. The items themselves are in [client-context.md](client-context.md).

## Flow

1. A Member records a client's request to delete one item, one connection's items or a Company's items. `private.request_context_deletion` writes a `pending` row in `app.context_redactions`. It redacts nothing.
2. Every five minutes `redact-context-items-v1` runs three steps in order: `process-context-deletion-requests`, `redact-expired-context-items` and `delete-expired-context-records`. The function is `apps/workflows/src/inngest/redact-context-items.ts`.
3. The first step calls `private.process_context_deletion_requests` until nothing is left. A small request is carried out on the next tick after it is recorded. Each tick processes at most 300 items (30 batches of 10), so a large request takes several ticks.
4. The second step calls `private.redact_expired_context_items`. It writes each Company's retention date onto its complete items and redacts the text of a Company whose date has passed.
5. The third step calls `private.delete_expired_context_records`, which deletes rows past their time.
6. Each step calls its door in small batches until the door says nothing is left, a call changed nothing, 30 calls were made or 120 seconds passed. The next tick carries on.

The function runs in every environment and whether or not MCP Connect is on, because text that is already stored must still be redacted when the connector is off. A refused answer throws a fixed message, so the step retries instead of reporting work it did not do.

## Components

| Layer       | File                                                           |
| ----------- | -------------------------------------------------------------- |
| Domain      | `packages/domain/src/client-context-retention.ts`              |
| Application | `packages/application/src/client-context-retention.ts`         |
| Adapter     | `packages/database/src/client-context-retention-repository.ts` |
| Migration   | `supabase/migrations/20261130133850_context_retention.sql`     |
| Workflow    | `apps/workflows/src/inngest/redact-context-items.ts`           |
| SQL parity  | `scripts/database/context-retention-catalogue.test.ts`         |
| Concurrency | `scripts/local/verify-context-retention-concurrency.ts`        |
| Consent     | `apps/web/messages/en.json`                                    |

## Data

| Object                                             | Holds                                                                                                                                                                              |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.context_redactions`                           | One redaction or deletion request: cause, scope, Company, connection or item, Member, status, times and counts. Ids and counts only.                                               |
| `app.context_items.retention_expires_at`           | The day the text is redacted: the later of the Company's clock and 90 days after the item was received. Null while the clock has no day. Written only by the timed redaction door. |
| `app.context_items.redaction_reason`               | `retention`, `deletion_request` or `member_removal`, set exactly when the item is `redacted`.                                                                                      |
| `app.context_brain_item_evidence.quote_removed_at` | When a deletion request or a Member removal emptied the quote. Set exactly when a context segment row has no quote.                                                                |

`app.context_redactions` is `exported`, has no runtime table privilege and is read by `provena_backup` through `backup_select`. A pending request is unique per Company, scope and target through `context_redactions_pending_key`. Check constraints pair the scope with its ids and the cause with its scope and Member. A retention row counts no quotes and no withdrawn versions. There is no title or text column, so no content can enter.

## The clock

`private.context_retention_expires_at` returns the day a Company's text is redacted. `contextRetentionExpiresAt` in the domain package is the same rule, and the constant `contextRetentionDays` is 90.

- A Role is closed when it is archived. Archiving cannot be undone, so reopening means a new Role is created. A draft, active or paused Role is open.
- An active Company has no day while any Role is open and none while it has no Role.
- Otherwise the day is 90 UTC days after the latest of the Company's archive date and its Roles' archive dates. An archived Company has a day whatever its Roles are doing.

An item's day is the later of the Company's day and 90 UTC days after `received_at`, computed by `private.context_item_retention_expires_at` and, in the domain package, `contextItemRetentionExpiresAt`. Text that arrives after a Company went quiet therefore lives its own 90 days and is not redacted minutes after it arrives. A first run still redacts the old items of a Company that has been quiet for long, because their own 90 days have passed too.

The stored date is a projection of that rule. Each tick the timed door recomputes the Company's day under a lock on the Company row and rewrites the item dates that differ, so a new Role clears them and the next archive dates them again. No trigger sits on `app.roles`.

## Timed redaction

`private.redact_expired_context_items` looks at up to 200 Companies that have a complete item whose date differs from its rule or has passed. It locks each Company row `for update skip locked`. A Role insert holds a key share on its Company until it commits, so a Company with a Role being created is skipped and the answer says more is waiting. Under the lock it reads the Company's day again, writes the item dates and redacts up to the remaining limit of the Company's complete items whose own day has passed and that no other session holds. It never waits for a lock.

A redacted item has `status` `redacted`, `redaction_reason` `retention`, no `content` and no segment text. One completed record with the item count is written per call and Company. No event or audit row is written.

Facts, fact quotes and Brain evidence quotes of finished extractions are kept. An extraction still queued or running for a redacted item is cancelled as `item_unavailable`, with the facts that attempt wrote. The live Brain version stays current. `private.context_brain_build_due_reason` and `private.role_context_brain_build_due_reason` do not treat an input redacted by `retention` as a removed item, so a timed redaction does not queue a build. A later build still skips redacted items, as [context-brain-builds.md](context-brain-builds.md) describes.

## Deletion requests

| Scope        | Covers                                                                                 |
| ------------ | -------------------------------------------------------------------------------------- |
| `item`       | One complete item, a connector item or a Member item.                                  |
| `connection` | Every item the connection sent, whatever the connection's state.                       |
| `company`    | Every item of the Company, and the facts, quotes and Brain versions that rest on them. |

`private.request_context_deletion` is a Member door for the web runtime. Any active Member may record a request, for an archived Company too. It answers `recorded`, `already_pending`, `already_redacted`, `not_found`, `idempotency_conflict`, `invalid_request` or `actor_forbidden`. An item that is receiving or refused answers `not_found`. A recorded request is replayed for 30 days and writes one member audit row of ids.

`private.process_context_deletion_requests` handles pending requests oldest first, up to 100 items in all. It covers items received at or before the request, so a later item is untouched. It takes the Company `for share` and each item `for no key update`, waiting, because a deletion must finish. A complete item is redacted with the reason `deletion_request`. Its facts and fact quotes are deleted and a queued or running extraction of it is cancelled as `item_unavailable`, as `private.remove_member_context_item` does. An item still receiving is deleted with its parts. An item a timed redaction already emptied still has its facts and fact quotes, and maybe a quote in a Brain version, so a request that names it, or its connection, is recorded while any is left and deletes them. `private.request_context_deletion` answers `already_redacted` only when nothing of the item is left. Such an item is not counted again as an item.

When a request has no item left, for every scope, it also runs a final step in one transaction. A build with no facts left ends `nothing_to_build` and would leave a version live that cites the deleted text, so the request withdraws those versions itself. The order is the Company, the Company's open Roles `for share`, the Brains, then the builds.

1. Delete the facts and fact quotes that remain of the items the request covered, which are those of items a timed redaction kept.
2. Withdraw every Brain version whose evidence cites those items through `private.withdraw_context_brain_versions`. A Brain that pointed at a withdrawn version points at its newest live version or at none.
3. Set the quote of that evidence to null with `quote_removed_at`.
4. Queue a rebuild with reason `item_removed` for each Brain that lost a version, through `private.queue_context_brain_build`. An archived Company or Role is not rebuilt.

The request becomes `completed` with its item, quote and version counts.

The rule that keeps this deadlock-free is that a transaction locks every item it needs before it locks a Brain, and never locks an item after a Brain, which is the order the publish door and the Member removal use. A call that withdrew versions therefore stops after that request and answers `hasMore` when another request is pending, so the next request locks its items in a new transaction. The answer holds `completedCount` (requests finished), `itemCount` (items redacted or deleted), `purgedCount` (timer-redacted items that lost their facts and quotes) and `hasMore`. `redact-context-items-v1` counts all three counts as progress, so a request made only of timer-redacted items is drained in one tick rather than ten items per tick.

## Quote guard

`private.guard_context_brain_item_evidence` replaces the immutability trigger under the same name, `context_brain_item_evidence_immutable`. Evidence is never deleted and no column changes, except that the quote of a context segment row may become null once, with `quote_removed_at` set, when its version is withdrawn. Anything else raises `55000`.

## Member removal

`private.remove_member_context_item` sets the reason `member_removal`, deletes the item's facts and quotes and cancels its open extraction. It then withdraws every Brain version that cites the item, empties the item's evidence quotes in those versions and writes one completed record with the quotes removed and the versions withdrawn. A build left with no facts ends `nothing_to_build` and would leave such a version live, so the door does not wait for the rebuild. It locks the item first, then the Brains, the order the publish door takes them in after the scope row and the items, so the two cannot wait on each other in a cycle: every transaction that takes both locks an item before a Brain, and none locks an item after a Brain. The `provena/context-item.removed.v1` event it writes queues the rebuild of the Brain the item belonged to, so the door queues no build itself. A Role Brain that cites a Company-wide item is withdrawn too, but the event names no Role, so the sweep queues that Role Brain, which finds the removed input (see Known gaps). A connector item still answers `connector_item`. A client's request deletes it.

## Sweeps

`private.delete_expired_context_records` deletes up to 1000 rows of each kind, skipping rows another session holds.

| Rows                                                                                                   | Deleted when                                                |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Items still `receiving`, with their parts                                                              | 24 hours after the first part.                              |
| `app.context_item_refusals`, `app.client_connection_calls`                                             | 90 days after `occurred_at`.                                |
| Idempotency records of `context_item.submit`, `context_item.member_add` and `context_deletion.request` | Past `expires_at`, so the key can be used again.            |
| `app.mcp_oauth_authorization_requests` never consumed                                                  | 24 hours after they expired, when no grant names them.      |
| `app.context_request_asks.question_text` of a `member_question` ask                                    | Cleared, not deleted, 90 days after its request was queued. |

## Disconnect and backups

Ending a connection does not redact. The items stay and the consent page says so. `private.disconnect_client_connection` does not read the item tables.

Redacted text, and a Member question's text cleared after 90 days, is removed from the database, not from backups made before the redaction. The backup bucket has no expiration rule and the backup job has no delete permission. `infrastructure/aws/README.md` records that retention deletion is pending legal review. The consent copy says encrypted backups keep a copy until they are deleted.

## Content stays out of plumbing

- Every door answers a closed outcome, ids and counts. The records, audit rows and step outputs hold no title or text.
- The repository reads each answer by its exact keys and replaces every failure with the runtime's fixed error and no cause.
- The step outputs hold counts and a flag.

## Invariants

- No item is redacted by retention while its Company has a Role open or being created.
- A redacted item holds no text in its row or segments, and `redaction_reason` is set exactly when `status` is `redacted`.
- An evidence quote is emptied only on a withdrawn version, once.
- Every redaction writes a record of ids and counts.
- A second run of the job with nothing due changes nothing.

## Known gaps

- A Company with no Role has no clock, so its items keep their text until a request.
- The first run on a database with long-quiet Companies redacts their old items at once, because their own 90 days have passed.
- Withdrawn Brain versions keep their item text after a deletion request or a Member removal. It is never shown or used. A version that cites a deleted item is withdrawn whole, so its other items go with it until the rebuild.
- A Member removal of a Company-wide item queues only the Company Brain. A Role Brain that cites it is withdrawn at once and queued by the next tick of the sweep (every five minutes, within its limit of 200), and only while a fact of that Role is left: a Role with no fact left has nothing to build.
- No screen calls `private.request_context_deletion`.
- Dynamic OAuth clients and old context requests, asks and results are never deleted. Only the text of a Member question is cleared.
- A busy Company row can be skipped on every tick. `hasMore` reports it.
- Backups keep text from before a redaction.
