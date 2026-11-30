# Market company tracking

A market company enters the tracker through a Role's target list, and also because a Member asks for it by name or domain or because a job asks for it as a peer. Each tracked company carries identifiers, so a record from another provider can be matched to it. Matching uses an exact identifier or an exact host and never a name. The market tables, the dormancy pass and the daily ledger are in [market-signals.md](market-signals.md). The talent intelligence cap that pays for a lookup is in [talent-intelligence.md](talent-intelligence.md).

## Flow

### A Member asks to track a company

1. A Member calls `private.request_market_company_tracking` with a name, a domain or both, and a key. The use case is `requestMarketCompanyTracking` in `packages/application/src/talent-intelligence/company-tracking.ts`. It trims the name and reduces the domain to its exact host first.
2. The door checks the active Member pair, takes the Member row for share and the advisory lock of the request key. A request that already holds the key replays with the same company text, or is an `idempotency_conflict`.
3. A domain that an identifier holds for company A tracks A with no lookup. A dormant A is revived. The Member becomes A's tracker unless a Member already is, and then the answer is `already_tracked`. The request is stored as `tracked` with the code `identifier_match`.
4. Otherwise the door writes the request as `pending`, with one job and one outbox event, and answers `queued`. A name alone never matches an identifier. A Member request is never limited.
5. The door writes one `market_signals.company_tracking_requested` audit row with ids, the entry reason, the status and the code. It holds no company text.

### A job asks for a peer

1. A job calls `private.request_market_company_peer_tracking` with a key, a name, an optional domain and an optional Crustdata id.
2. The door takes the advisory lock of the request key, then the lock of the UTC day's peer tracking.
3. The Crustdata id and the domain are looked up as identifiers. One company, however it was found, is tracked as `peer` with no lookup, and the request does not count toward the daily limit.
4. A Crustdata id that names company A and a domain that names company B record one conflict, track nothing and end the request `conflict`.
5. With no match, the number of today's peer requests that queued a lookup and did not end unsent is compared with `peer_tracking_daily_limit`. At the limit the door answers `limit_reached` and writes nothing. Under it, the door queues one lookup.

### The lookup

1. `track-market-company-v1` runs once for each queued request, from the event `provena/market-company.track.requested.v1`. `runMarketTrackingRequestStep` claims the job, which returns the company text and the text to send.
2. Without `TALENT_INTELLIGENCE_ENABLED` and the Exa key the request ends `not_sent` with `configuration_unavailable`, before anything is reserved or sent.
3. A text that mentions a protected attribute is never sent. The request ends `not_sent` with `query_refused`.
4. The step passes the shared Exa gate. `private.begin_market_tracking_lookup` then counts the attempt, reserves the lookup's price from the talent intelligence cap under the purpose `company_lookup`, and writes the `dispatching` state in one transaction. A reached cap ends the request `not_sent` with `cap_reached`.
5. One Exa lookup runs outside any transaction. `confirmAutonomousSourcingTargetCompany` applies the Member rule: a candidate whose website is the requested host, else the one candidate whose name matches whole-word.
6. `private.record_market_tracking_lookup` settles the reservation and ends the request. A confirmed company is tracked with the request's entry reason, and the asking Member becomes its tracker if it has none. A peer's Crustdata id is attached only when the request's host is the confirmed company's host.
7. A call that never reached Exa, rate-limited or unavailable, goes back to `pending` and the job is released, for at most three rounds. A crash after the call leaves the request `dispatching`. The next claim ends it `failed` with `lookup_interrupted`, charges the reserve and never sends it again.

### Stopping a tracking and resolving a conflict

1. `private.untrack_market_company_by_member` clears the tracker and its day against the lock version the Member read. Any active Member may stop a tracking another started. The company keeps its tracking status, and the next dormancy pass applies the existing rule.
2. `private.load_market_company_identifier_conflicts` lists the open conflicts, oldest first, at most 200.
3. `private.resolve_market_company_identifier_conflict` keeps the holder or moves the identifier to the claimant. A resolved conflict is final for its pair of companies and value.

## Components

| Layer              | File                                                                          |
| ------------------ | ----------------------------------------------------------------------------- |
| Domain identifiers | `packages/domain/src/talent-intelligence/company-identity.ts`                 |
| Domain requests    | `packages/domain/src/talent-intelligence/company-tracking.ts`                 |
| Application        | `packages/application/src/talent-intelligence/company-tracking.ts`            |
| Adapter            | `packages/database/src/talent-intelligence/company-tracking-repository.ts`    |
| Event              | `packages/contracts/src/outbox-events.ts`                                     |
| Function           | `apps/workflows/src/inngest/track-market-company.ts`                          |
| Migration          | `supabase/migrations/20261129071357_talent_intelligence_company_tracking.sql` |
| Database tests     | `supabase/tests/363_talent_intelligence_company_tracking.test.sql`            |
| Catalogue test     | `scripts/database/talent-intelligence-company-tracking-catalogue.test.ts`     |
| Concurrency lane   | `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`         |

The domain tuples are also literals in the migration. The catalogue test fails when one differs, and `scripts/database/market-signals-tracking-catalogue.test.ts` ties the entry reasons to the replaced check and function.

## Data

| Table                                     | Purpose                                                                                                                                          | Status                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `app.market_company_identifiers`          | One row per identifier of a market company: its Exa id, its Crustdata id and its hosts. `(kind, value)` is unique, and a company has one Exa id. | none                                                                                   |
| `app.market_company_identifier_conflicts` | One row each time a company claimed an identifier another holds: the holder, the claimant, the source and the resolution.                        | `open`, `resolved`                                                                     |
| `app.market_tracking_requests`            | One row per request: who asked, the company text, the status and code, the job, the reservation, the cost and the company it tracked.            | `pending`, `dispatching`, `tracked`, `not_confirmed`, `conflict`, `failed`, `not_sent` |

- `app.market_companies` has `tracked_by_member_id` and `tracked_by_member_at`, null together. The entry reasons are `role_target`, `news_event`, `member` and `peer`.
- The identifier kinds are `exa_id`, `crust_id` and `domain`. A domain is the exact normalised host: no scheme, `www`, port or path, and never reduced to its registrable domain, so `eu.acme.com` and `acme.com` are two identifiers. A link shortener or a job board is no identifier.
- A request's status and result code are paired by a check. `tracked` holds `identifier_match` or `confirmed`, `not_confirmed` holds `not_matched` or `ambiguous`, `conflict` holds `identifier_conflict`, and `failed` holds `provider_failed` or `lookup_interrupted`. `not_sent` holds every code for a request that sent nothing, `retries_exhausted` included.
- A request keeps its company text after it settles. The text never enters an event, a log or an audit row.
- The identifiers and the conflicts are deleted with their company. A request is deleted with the company it tracked.
- The employment stints of [career-facts.md](career-facts.md) link to a company through these identifiers and nothing else. An exact Crustdata id, Exa id or domain links, two companies make a conflict, and a name never links. A stint holds a company with a restricting key, so a company a stint links to cannot be deleted.
- No runtime holds a privilege on a table. Row-level security is on and the only policy is `backup_select`. All three tables are exported.

## Identifiers

`private.attach_market_company_identifier` is the only writer, with the conflict resolve door. It never raises on data and never waits.

1. A value that is no identifier of its kind, or a second Exa id for a company, answers `skipped_invalid`.
2. It takes a try advisory lock on the identifier and skip-locked key shares on the market rows it writes against. A busy lock answers `skipped_busy` and writes nothing.
3. With no holder it inserts the row (`attached`). The company itself as holder is `already_attached`.
4. Another company as holder records one conflict, unless an open conflict of this claimant exists or a resolved one exists for the two companies in either direction. Nothing moves. The answer is `conflict`.

The peer door does not call the helper for a conflict between the Crustdata id's company and the domain's holder. The helper would skip a market row the dormancy pass holds, and a request must not end in `conflict` without its row. The door takes a blocking lock on the domain's identifier, reads both matches again, and inserts the request and the conflict row together. The insert may wait for the pass; nothing the pass holds waits on the door.

An ordinary trigger on `app.market_companies` attaches a row's Exa id, Crustdata id and domain on insert, and a changed Crustdata id or domain on update. The migration attached the identifiers of every existing company with two set-based statements and no advisory lock: the oldest company holds a shared domain, and each later claimant gets one backfill conflict. A lock lives until commit, so a transaction that took one per identifier over thousands of companies would exhaust shared memory. The trigger takes at most three locks for a row. The dormancy pass repairs what the trigger skipped, at most 500 identifiers per pass, and leaves out a pair that already has an open or resolved conflict, so a permanent conflict never takes a place in that limit. A backlog larger than that drains over the following passes. A Crustdata id on a peer request is never written to `app.market_companies`.

## Doors and authority

| Function                                             | Runtime | Purpose                                              |
| ---------------------------------------------------- | ------- | ---------------------------------------------------- |
| `private.request_market_company_tracking`            | web     | A Member asks to track a company.                    |
| `private.untrack_market_company_by_member`           | web     | Stop a direct tracking.                              |
| `private.load_market_tracking_request`               | web     | Read one request. It never returns the Crustdata id. |
| `private.load_market_company_identifier_conflicts`   | web     | List the open conflicts with both companies.         |
| `private.resolve_market_company_identifier_conflict` | web     | Keep the holder or move the identifier.              |
| `private.request_market_company_peer_tracking`       | worker  | A job asks for a peer.                               |
| `private.find_market_company_by_identifier`          | worker  | The company an identifier belongs to, or none.       |
| `private.claim_market_tracking_request`              | worker  | Claim the job, with the company text.                |
| `private.begin_market_tracking_lookup`               | worker  | Reserve the price and write `dispatching`.           |
| `private.record_market_tracking_lookup`              | worker  | Settle, track and end the request.                   |
| `private.fail_market_tracking_request`               | worker  | End or release a job that sent nothing.              |
| `private.dead_letter_market_tracking_request`        | worker  | The retries-exhausted state.                         |
| `private.attach_market_company_identifier`           | no role | Attach one identifier.                               |
| `private.sync_market_company_identifiers`            | no role | The trigger function.                                |
| `private.backfill_market_company_identifiers`        | no role | Attach every existing company's identifiers.         |

Every function is `security definer` with an empty search path. Each web door starts with the active Member pair and answers `actor_forbidden` without writing. `packages/database/src/client.ts` refuses a web method on the worker runtime and the reverse.

## Locks

A Member's request door takes the Member row for share, the advisory lock of the request key, and then at most one market row. The stop door takes the market row for update, then the idempotency record. The peer door takes the request key, then the day's peer lock, then at most one market row, and records a conflict under a blocking lock on the domain's identifier. The job doors take the job run, then the request, then the ledger's day row and the reservation, then at most one market row, and the identifiers last. The resolve door takes the identifier lock, then the conflict, then the identifier row.

The attach helper runs while its caller holds the company's market row and takes no lock it waits for, so it cannot close a cycle with a door that locks market rows in another order. No door takes a market row and then a job run, a request or a ledger row. `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts` proves each wait with `pg_blocking_pids`.

## Invariants

- A `(kind, value)` has at most one holder, and a company has exactly one Exa id.
- Two companies are never linked by a name, a registrable domain or a shared subdomain.
- A conflict links nothing. The holder keeps the identifier until a Member moves it, and an Exa id never moves.
- A lookup is reserved before it is sent, and a lookup that may have been sent is never sent again.
- A company a Member tracks does not go dormant while the tracking stands. A peer goes dormant by the existing rule.
- No event, step output, log line or audit row holds a company name, a domain, an Exa id or a Crustdata id.
- No function of this slice names `company_facts`.

## Known gaps

- No screen calls the web doors.
- Only the role study function calls the peer door, for the feeders of a settled study. See [role-talent-studies.md](role-talent-studies.md).
- A Crustdata id on a person's work history links only to a company that already holds that id.
- A peer's Crustdata id is attached only when the request's host is the confirmed company's host, so a peer found by name alone is tracked without it.
- A skipped identifier waits for the next dormancy pass, which runs once a day when the daily refresh runs.
