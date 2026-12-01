# Market signal screens

The Beta screens show the market signals the daily evaluation wrote, and an active Member can set the day a
company was listed. The reads never work out whether a signal is live; the one write changes only the listing
day. The signals, the score and the change log are in [market-openness-score.md](market-openness-score.md), and the
tracked companies in [market-signals.md](market-signals.md).

## Flow

1. The daily evaluation writes each company's live signals, score and day, and the change log.
   `private.apply_market_company_signals` does it, and no screen does.
2. A page loader in `apps/web/src/features/market-signals/market-signals-data.ts` calls a read door through the
   application port and the web repository. It projects the answer in
   `apps/web/src/features/market-signals/market-signals-view-model.ts`.
3. The two screens, the Companies list and the review cards draw the view. A score is drawn in one component,
   `apps/web/src/features/market-signals/components/market-signal-summary.tsx`, and only beside its signals.
4. On a company's page a Member opens a dialog and saves a day. The action
   `apps/web/src/features/market-signals/market-signals-actions.ts` calls the listing door. While the edit is not yet
   in the score, the page says it updates at the next daily refresh.

## Screens

| Route                               | Reads                                                    | Shows                                                                          |
| ----------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `/beta/market-signals`              | `private.load_market_signals_overview`                   | Tracked companies with live signals and score, and the signals changed today.  |
| `/beta/market-signals/[id]`         | `private.load_market_company_signals`                    | One company: live signals, 90 days of changes, the listing day and its form.   |
| `/beta/market-signals/[id]?team=`   | `private.load_market_openness_for_function_for_member`   | The same page with the company's score for a role on one team and its reasons. |
| Companies list and each review card | `private.load_autonomous_sourcing_target_market_signals` | The market side of the Role's target companies, by target id.                  |

The Beta sidebar links the first route. The overview is read only. The company page has one form, the listing
dialog behind its trigger, and no other button than Try again. Its team section chooses a team with links to the same page, so the address
says what it shows.

## Doors and authority

| Door                                                     | Runtime | Purpose                                                        |
| -------------------------------------------------------- | ------- | -------------------------------------------------------------- |
| `private.load_market_signals_overview`                   | web     | Counts, tracked companies, today's changes. Stable.            |
| `private.load_market_company_signals`                    | web     | One company, tracked or dormant. Stable.                       |
| `private.load_autonomous_sourcing_target_market_signals` | web     | Up to 200 distinct target ids of one Role, in the order asked. |
| `private.load_market_openness_for_function_for_member`   | web     | One company for one team, with its reasons. Stable.            |
| `private.set_market_company_listed_on`                   | web     | Sets, changes or clears the listing day. Volatile.             |
| `private.market_signal_score_state`                      | no role | Unscored, current or stale for a day.                          |
| `private.market_signal_score_json`                       | no role | A score as a state, a number only while current, and its day.  |
| `private.market_signal_json`                             | no role | One signal without its evidence.                               |
| `private.market_company_live_signals_json`               | no role | Live signals, strongest first, with the true count.            |

Every door checks the active `(member, auth user)` pair first and answers by closed outcome. The market data is
global, so no Company or Role scope applies. A target id of another Role is dropped. The read doors contain no
write and no fade; a catalogue check in the migration refuses a body that does.

## Reading rules

- The day is the UTC day of the transaction. A stored day is formatted in UTC, never in the viewer's zone.
- A score counts for the day it was scored and two days after, through `private.market_openness_is_fresh`, the same
  helper the target order uses. Older, it is stale: no number, the last known signals under their day. A company never
  scored is unscored.
- Limits: 200 companies, 50 signals each and 100 changes of today on the overview; 100 signals and 100 changes of
  the last 90 days on a company page; 200 targets. Each list carries the true count and a flag, and a list cut short
  hides the score and links to the company page.
- The view model keeps a score only while it is current, every live signal is listed and there is at least one.
- A signal shows its kind and strength as words with an icon, its day and its source: the publisher's page for news,
  in a new tab with the host as the link text, or the history a data rule reads (the funding and headcount history, the
  funding rounds, the team's headcount history or the open jobs over recent months). The signal lists show no evidence figure: the
  openness door returns a data rule's stored figures, which are company-level figures from public sources (headcounts, open jobs and funding
  rounds), and a news signal gives only its closed detail, its page and its publisher.
- A signal that names a function also shows `Team: <function>` and a line saying it counts for roles on that team only and does not
  change the company's openness score, in words and not in colour. A change that names a team reads `<kind> (<team>), <strength>`.
  The twelve function names are `Product.MarketSignals.functions` in `apps/web/messages/en.json`.
- A tender offer, on the signal list, in a change and on its row of the review metrics table, also says it appears only when it is
  reported publicly. The sentence is `Product.MarketSignals.coverage.tender_offer` in `apps/web/messages/en.json`.
- The repository reads exact keys and refuses a news signal without an https page and a publisher, a data rule with
  either, a function on a kind that is company-wide, a `function_shrinking` signal with none, a score that breaks its state, and a
  target id that was not asked for.
- The Companies list and the review queue read the market apart from the list or the queue. A failed read leaves every
  row and card whole and says once that signals could not be loaded; it is never drawn as not tracked.

## Openness for a team

The section under the signals reads `?team=`, which `apps/web/src/features/market-signals/market-team-openness-query.ts` accepts only when it is one of the
twelve functions a signal can name. A missing, repeated or unknown team asks the Member to choose one and makes no read. The rules of the read are in
[market-openness-score.md](market-openness-score.md).

- `loadMarketTeamOpennessData` calls the Member door for the one company. A refused Member goes to the not-authorized page. A failed read, a refused
  request and a company that is not tracked are `unavailable`: an alert, with the rest of the page whole, and never a score of zero.
- A score is drawn only for a current company, as `<score> for a role in <team>` beside the company score and always with its reasons.
  A stale company shows its day and an unscored one says so, and neither has a number.
- A reason shows its sentence, or the kind of the signal when the stored figures give none, its strength and what it adds in words, the
  day, `Counts until <day>` or `Counts while it stays true`, whether it is about the whole company or this team, and for news the page it
  came from. `apps/web/src/features/market-signals/market-openness-sentence.ts` renders the sentence from the template key and values.

## Listing day

`app.market_companies.listed_on` has an origin in `listed_on_origin`: `news` or `member`.

| Origin   | Holds                                                                                        |
| -------- | -------------------------------------------------------------------------------------------- |
| none     | Nothing: no day, page, run, Member or time.                                                  |
| `news`   | A day, its https page and its AI run, written once by `private.record_market_news_research`. |
| `member` | The Member and the time, no page and no run, and a day that may be null (not listed).        |

- `market_companies_listed_on_origin_check` holds the pairing and `market_companies_listed_on_check` the lower bound,
  1900-01-01. The upper bound lives in the writing doors: the news grounding drops a future day and the listing door
  refuses one.
- After a Member decides, the origin stays `member`, even when the day was cleared, so the news door's guard
  (`listed_on_origin is null`) never writes again. A Member may change or clear a day news set; the page and run
  are cleared because they no longer describe it.
- The door takes the active pair, validates, locks the company row for update, finds the idempotency record, compares
  the lock version, writes and audits, then stores the record. Outcomes: `set`, `cleared`, `unchanged`, `conflict`,
  `idempotency_conflict`, `not_found`, `invalid_request`, `actor_forbidden`. An answer that was not stored carries no
  state; a conflict carries what the company holds.
- The audit row has action `market_signals.company_listed_on_set` or `..._cleared`, the company as its resource, the
  Member, the idempotency key as request id, and exactly `{listedOn}` before and `{marketCompanyId, listedOn}` after.
  No name, page or URL.
- The listing door writes no outbox event and starts no recompute. The fingerprint of
  `private.market_signal_input_fingerprint` covers the day and its origin, so an apply that read its inputs before
  a decision answers `stale` and reads again. The score follows at the next daily evaluation.
- The door names the Member by display name only (`listedOnSetByName`). A Member without one is null and the page
  says the generic Member label from `Product.Shell.memberFallback`; the email never leaves the database.
- Whether the edit is in the score is the door's `listedOnRefreshPending`, not a comparison in the browser. It is true
  when the edit exists, the company would be picked up by the daily evaluation, and `openness_evaluated_at` is null or
  not after `listed_on_set_at`. A dormant company scored zero is never picked up, so it never waits. Both stamps come
  from `clock_timestamp()` while the company row is held, so the lock orders them: an apply after the edit read it,
  because its fingerprint covers the lock version and answers `stale` otherwise. An equal stamp counts as waiting.
- After a save the dialog keeps the lock version the door answered with, until the page refreshes with a newer one, so
  a second save before the refresh is not a conflict. A clear is announced as marked not listed.

## Locks

The listing door locks one market row and then its own idempotency row. The signals apply door, the tracking pass,
the snapshot completion and the news record all lock that row before anything the listing door could wait for. The
tracking pass and the news record take the market rows in ascending Exa company id order, after the run row, so no
pair can wait on each other in a cycle. The read doors take no lock. `scripts/local/verify-autonomous-sourcing-target-list-concurrency.ts`
races the listing door against each of the four doors, in both orders, and against a second Member, each wait proven
with `pg_blocking_pids`.

## Invariants

- A number is never drawn without the signals that make it up, and a stale or unscored company has none.
- A Member's decision on a listing day is never written over by news, a clear included.
- The only write of the screens is the listing day, by an active Member, with a compare and set on the lock version.
- A score for a team is never drawn without its reasons, and a stale or unscored company has none.

## Known gaps

- A Member's decision reaches the signals and the score at the next daily evaluation, up to a day later. A dormant
  company scored zero is not evaluated again, so the decision changes nothing for it until it is tracked.
- A Member's day has no source; the audit row names who and when.
- A company a public listing news never named, and no Member marked, can still read as stalled.
- The overview lists the best 200 tracked companies; the rest are reachable by a change row or a direct link.
