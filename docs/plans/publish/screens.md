# Publish — screens

| Field                    | Value                                                                       |
| ------------------------ | --------------------------------------------------------------------------- |
| Status                   | `Final — screens signed off by the product owner 2026-09-06 (revision 3.1)` |
| Companion to             | [`requirements.md`](./requirements.md) (Final, revision 3)                  |
| Screen                   | V1-SCR-10 — Role Outreach tab, the Members card and Publish flow            |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                  |
| Last verified            | `2026-09-06`                                                                |
| Rendered mockups         | — (none yet)                                                                |

Architecture review amendments, 2026-09-06: the product-owner's revision-3.1
screen signoff remains. This copy incorporates architecture revision 4's factual
recovery and uncertain-outcome states; it adds no new product decision or live
feature. The owner subsequently accepted architecture revision 4 as the
delivery-planning baseline; implementation has not started.

**No new product page.** Everything is the third card on `/roles/[roleId]/outreach`,
plus one dialog (Publish) and one sheet (HeyReach exports). The private download
handler is an attachment endpoint, not another product screen.
The Launch card gains no element; its third row starts turning green. Screen
decisions this draft took without a requirement behind them are numbered at
the end, so the product owner can accept or change them in one place.

Copy below is intent. Strings marked **verbatim** are the contract; every
string, verbatim or not, lands in `apps/web/messages/en.json` and nowhere else.

The wireframe handoff (`2t`, `2u`, `2v`, `2w`, `2x`; see
`docs/plans/outreach/understanding/prd-screens-and-gaps.md` §2.1–2.2) is authority
for composition and stale in four ways: the "30/day cap" line, the "79% hit rate
· Clay fallback if <70%" stat block (no vendor or threshold copy exists —
Enrichment E5), "In sequence · step 1" appearing the instant a member verifies
(members are **queued** and released under the cap — Sending V1-OUT-91), and a
Launch card with two gates rather than four. `requirements.md` and the shipped
`launch-card.tsx` are authority where they disagree.

---

## Where it sits

The Outreach tab is four cards in a fixed order that never changes; only their
states do:

```
Sending setup   ▼ collapsed one-liner / ▲ expanded    (shipped)
Sequence        ▼ collapsed one-liner / ▲ expanded    (shipped)
Members         summary line + table, Publish, export (this slice)
Launch          three gate rows                       (shipped; row 3 satisfiable)
```

Members is not a disclosure. Its header line is always visible and its body is
always open once anything has been published; a live Role's tab therefore leads
with Members because the two cards above it have collapsed. Before the first
batch, the body is a single empty state (PS0–PS3) rather than a table.

The Candidates tab drawer (`2h`, V1-SCR-9) carries two actions this slice
defines and does not draw: single-member HeyReach export, and the manual export
of a bounced member (requirements E10, V1-OUT-54). That tab is another
engineer's; the rows below cross-reference it and nothing here depends on it.

---

## Sample data

Every count in this document comes from one of two samples, so header lines,
batch summaries and tables reconcile on any artboard that draws them.

**Sample A — published, not launched** (wireframe `2u`). One batch of 28: 22
email-eligible, 6 LinkedIn-only. Mid-enrichment the same batch reads 12
email-eligible · 3 LinkedIn-only · 13 still finding; in the failed variant, 12
email-eligible · 3 LinkedIn-only · 4 still finding · 9 failed (pill **Failed**,
words _Enrichment failed · …_).

**Sample B — live** (wireframes `2v`, `2x`). 52 members across three batches:
31 in sequence · 9 queued · 4 replied · 3 no response · 2 LinkedIn-only (1
exported) · 1 bounced · 2 blocked (one suppressed, one refused by the provider).
The latest batch, 4 Sep, selected 28: 26 published, 2 not published (one
suppressed, one already published); its split while enriching is 12
email-eligible · 3 LinkedIn-only · 8 still finding · 1 blocked · 2 failed — "18
of 26 resolved". Two email replies are awaiting a match in Triage.

---

## A · The summary line — the line a CPL scans

The card header carries one line decided by a discriminated union in the view
model, so the header, the batch summary and any future register cannot phrase
one state differently. Counts are by member status (requirements D14); the
Ready pool count is the only figure not about members.

| State                   | The one line                                                                                                 | Status pill | Header action                   |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------- |
| No campaign yet         | No sequence yet · draft or write it first                                                                    | —           | _Publish candidates_ (disabled) |
| Nothing to publish      | No candidates published · Ready pool empty                                                                   | —           | _Publish candidates_ (disabled) |
| Pool waiting            | No candidates published · 31 in the Ready pool                                                               | —           | _Publish candidates_            |
| Review needed           | No candidates published · client review needed first                                                         | —           | _Publish candidates_ (disabled) |
| Enriching               | 28 published · 12 email-eligible · 3 LinkedIn-only · 13 still finding                                        | Working     | _Publish more_                  |
| Enriched, pre-launch    | 28 published · 22 email-eligible · 6 LinkedIn-only                                                           | Enriched    | _Publish more_ · _Export 6_     |
| Enriched, none eligible | 8 published · none email-eligible · 8 LinkedIn-only                                                          | Enriched    | _Export 8_                      |
| Live                    | 52 members · 31 in sequence · 9 queued · 4 replied · 3 no response · 2 LinkedIn-only · 1 bounced · 2 blocked | Live        | _Publish more_                  |
| Batch failed            | 28 published · 12 email-eligible · 3 LinkedIn-only · 4 still finding · 9 failed — _Enrichment's line_        | Attention   | _Retry batch_                   |
| Archived Role           | 52 members · Role archived                                                                                   | Archived    | none                            |

"Still finding" is Publish's word for `pending_enrichment`; "failed" is
Enrichment's count and the line after it is Enrichment's verbatim reason
(V1-OUT-68, Enrichment screens §C). The line's buckets are fixed and every
member falls into exactly one — email-eligible · still finding · failed ·
LinkedIn-only · blocked · bounced · queued · in sequence · replied · no response
· stopped · status unavailable — so the line and the table always agree; "in sequence", "queued",
"replied", "no response" and "stopped" are Sending's words (V1-OUT-91) rolled
up. A count of zero is omitted from the line rather than printed as "0
LinkedIn-only". The member, batch and available sibling reads share one database
snapshot; unavailable sibling detail contributes a visible **Status unavailable**
bucket instead of a guessed outcome. Counts remain available on an empty page.

Beneath the line, two optional lines, each absent at zero:

- **Unmatched replies** (M4): _2 email replies awaiting a match in Triage_, a
  link to Triage's Unmatched tab. The count is Sending's (V1-OUT-96); the
  Members card shows it because this is the card a live Role leads with, and a
  reply nobody can see is the one thing worse than no reply.
- **Not sending** (audit C5): when Sending's summary says nothing is going out
  — campaign paused, every mailbox halted, provider refused Provena's login —
  its one-line reason renders here verbatim, so the card a CPL reads first does
  not look healthy while the one beneath it says otherwise.

The Members card never says "ready to launch". It knows only its own gate; the
other three are the Launch card's, and a "ready" word over an unwarmed mailbox
would be a false claim on the wrong card (requirements G5). "Enriched" says
everything this card knows. Nor does it repeat the Sequence card's pill (audit
C6): "Review needed" is said once, on the card that fixes it; the Members line
says it in words and carries no pill.

Unlike the two cards above it, this header does carry actions: the Members card
is where the CPL acts, and a header without _Publish more_ would push the most
repeated action of a live Role below a table of forty rows.

---

## B · The card body

| Id   | State                 | Detail                                                                                                                                                                                                                                                                                                                                                                                |
| ---- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PS0  | No campaign yet       | Empty state, **verbatim**: _Draft or write the sequence first._ — the same sentence as the `campaign_not_found` refusal, so a CPL who reads the card never sees the dialog refuse. _Publish candidates_ present and `aria-disabled`; the sentence above is the reason, so it is not repeated in a tooltip. The Sequence card directly above is where the action is (requirements A3). |
| PS1  | Pool empty            | Empty state: _No candidates in the Ready pool yet. Candidates you approve in the review queue land here._ Link to the review queue. _Publish candidates_ present and `aria-disabled`; the sentence above is the reason, so it is not repeated in a tooltip.                                                                                                                           |
| PS2  | Pool waiting          | Empty state with the count: _31 CPL-approved candidates are ready to publish._ One primary action, _Publish candidates_.                                                                                                                                                                                                                                                              |
| PS3  | Review needed         | PS1/PS2's empty state plus a note beneath the `aria-disabled` button, **verbatim**: _Client review needed before publishing — mark the current sequence as client-reviewed first._ The Sequence card above is one scroll away; no second link is needed. Also shown mid-edit on a paused campaign (requirements F3).                                                                  |
| PS4  | Brain not approved    | The whole card is locked with the same copy and treatment the Sequence card uses for an unapproved or stale Brain. No Members-specific wording.                                                                                                                                                                                                                                       |
| PS5  | Published, pre-launch | Totals block (PS6), then the table (§D). The wireframe `2u` composition without its stat-block copy.                                                                                                                                                                                                                                                                                  |
| PS6  | Totals block          | Pre-launch only: four figures with their words — _22 email-eligible · 6 LinkedIn-only · 0 still finding · 0 blocked_ — and the product hit-rate figure with its denominator in a reserved slot, rendered only when Enrichment publishes it (requirements D15). Never returns after launch (`2x` build note).                                                                          |
| PS7  | Live                  | The table leads; the latest batch summary (§C PS16) sits above it until dismissed. Wireframe `2v`. The Launch card beneath is Sending's post-launch card and is drawn exactly as Sending SS5 (live: per-mailbox lines, **Pause to edit** button) and SS8 (paused: **Resume** button, _Edit copy_ link); nothing on this card says "resume from the Sequence card".                    |
| PS8  | Archived Role         | Read-only: table, batch list and export list render; no header action, no row action, no Publish. Alert: _This Role is archived. Publishing resumes if it is un-archived._                                                                                                                                                                                                            |
| PS9  | Loading               | Skeleton of the header line and five table rows. Never a spinner over a stale table.                                                                                                                                                                                                                                                                                                  |
| PS10 | Unavailable           | The card's own unavailable state — _Members could not be loaded_ with a retry — while the other three cards render normally (requirements V1-OUT-47).                                                                                                                                                                                                                                 |

Beneath the table, two disclosures: **Batches** (H4 — per batch: when, who,
_Published 26 · Not published 2_, the current outcome split, and the
not-published names with their reasons, so PS17 survives the summary's
dismissal) and **Exports** (§E). Both are
collapsed by default and read from their own loaders. Each has its own three
states: a skeleton while loading, _No batches yet_ / _No exports yet_ when
empty, and _Batches could not be loaded_ / _Exports could not be loaded_ with a
retry when the read fails — the table above is untouched by either failure
(requirements V1-OUT-50).

---

## C · The Publish dialog

Reached from _Publish candidates_ / _Publish more_. A modal over the tab
(wireframe `2t`, `2w`), never a new route, because the CPL is choosing from a
list and returning to the same card.

| Id    | Element                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PS11  | **The list.** Every Ready-pool candidacy, newest first: checkbox, name, _position at company_, tier pill, ranking reason in one line. No email, no LinkedIn URL (requirements B2). Fifty rows before the list scrolls inside the dialog; the body never scrolls horizontally.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PS11a | **Loading.** The dialog opens at once with its title and a skeleton of five rows; _Select all_ and the primary button are disabled until the pool has loaded. Never a blank modal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| PS11b | **Pool could not be loaded.** The Ready-pool read is a protected read that can answer `unavailable`. The dialog then shows one alert — _The Ready pool could not be loaded — nothing was published._ — and its close control is the only action; nothing can be selected or confirmed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| PS12  | **Suppressed rows.** Rendered in place, disabled, with the label **Suppressed — cannot be published** and a second line _added by Sam Whitfield · 2 Sep · client do-not-contact_. The reason word comes from the same map the Company page uses, including `complaint` (requirements B3). Excluded from the count and from Select all.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| PS13  | **Cross-Role note.** A row whose person is already a member of another Role's campaign at this Company shows _Also in Senior SDR's campaign_ under the name. Selectable (P4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| PS14  | **Select all.** A real checkbox in the list header with an indeterminate state; selects every enabled row shown. **2026-09-07 bound clarification:** the protected command accepts at most 500 explicit IDs. When the pool has more than 500 selectable rows, every row stays visible and Select all is disabled with a 500-per-batch explanation; individual selection remains available up to 500, with Clear selection available. At that limit unselected rows explain the bound and become selectable again after a deselection. The dialog never silently selects a subset. The primary button reads **Publish {n} candidates** with the live count, disabled at zero. Before launch the note beneath reads: _Publishing runs paid enrichment on these {n} — it finds and verifies a personal email for each. No email is sent; sending starts at Launch._ After launch: _… Members with a verified email join the queue and go out under the daily cap._ |
| PS15  | **Confirming.** What the CPL sees on a slow confirm, assertable in a spec: the primary button reads _Publishing…_ and is disabled, every checkbox and _Select all_ is disabled, the dialog carries `aria-busy="true"`, and the close control is disabled until the command answers. On success the dialog closes and focus returns to the header action; the batch summary (PS16) announces the result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| PS16  | **Batch summary.** Renders above the table after confirm and after every later batch: _Published 26 · Not published 2_, then the live split for that batch, computed from the same rows the table shows — _12 email-eligible · 3 LinkedIn-only · 8 still finding · 1 blocked · 2 failed — {Enrichment's line}_ (Sample B) — with _18 of 26 resolved_ while any member is pending, the batch-scoped _Export {k} to HeyReach_ once any member is LinkedIn-only, and _Retry batch_ when Enrichment's generation-fenced eligibility says it is allowed; otherwise its retry time/reason. Dismissable; the dismissal is remembered per Member (P9).                                                                                                                                                                                                                                                                                                                  |
| PS17  | **Not published.** Inside PS16, a disclosure listing each excluded person by name with one reason: _Suppressed at Warp_ · _Already published_ · _No longer in the Ready pool_. Survives reload, and survives dismissal: the same names sit on the batch's row in the Batches disclosure (§B), because the batch record is where they are stored (requirements V1-OUT-46, H4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

**PS16a · Batch work needs attention.** A stored dispatch/fan-out failure or
lifecycle hold may leave members pending with no enrichment attempt. The summary
renders Enrichment's factual work-state line and its retry eligibility; it does
not invent "enrichment failed" rows. **Retry batch** posts the exact displayed
generation and a fresh key; an obsolete result cannot clear a later halt.
Ordinary slow pending PS19 retains no action. This is the recovery variant of
PS16, not a new table or per-person retry.

The dialog is built from the shipped primitives only — `dialog`, `checkbox`,
`badge`, `skeleton`, `alert`, `button` — and the Members card from `card`,
`table`, `badge`, `collapsible`, `skeleton`, `alert`, `sheet`. No new primitive.

### The six refusals, verbatim

Whole-batch refusals keep the dialog open, keep the selection, and announce in a
live region. Each is one sentence a CPL can act on; none names a code.

- **Client review needed before publishing — mark the current sequence as
  client-reviewed first.** (`client_review_required`)
- **Approve the Role Brain before publishing.** (`role_brain_not_approved`)
- **Draft or write the sequence first.** (`campaign_not_found`)
- **Could not confirm the suppression list; nothing was published.**
  (`check_unavailable`)
- **This publish was already confirmed with a different selection; close and
  open the dialog again.** (`idempotency_conflict`)
- **Nothing was published.** — followed by the named list from PS17, when every
  selected candidate was excluded. (`nothing_published`)

A Role can be archived while this dialog is open. `campaign_archived` or
`role_not_found` then preserves the selection and names that publishing is no
longer available for this Role; the next read renders PS8. Malformed requests
and a known pre-commit failure can say _Publishing is unavailable right now —
nothing was published_. An unknown commit result instead reads _We could not
confirm whether these candidates were published. Retry to check._ and retains
the original key and selection for safe replay. It never asserts that nothing
happened merely because a response was lost.

---

## D · The member table

Columns, left to right: **Candidate** (name; _position at company_ beneath),
**Status** (pill plus the row's words), **Detail** (the reason or Sending's
detail, or empty), **What now** (one action or nothing). No LinkedIn URL
column (P11); no email address in a list view (Enrichment V1-OUT-68).

Rows sort by batch, newest first, then by severity — blocked, failed, still
finding, LinkedIn-only awaiting export, queued, verified, in sequence, completed
— then by name; the order is stable across refreshes (requirements D16).
Paginated at fifty — a stricter choice than D17's "past 100", taken so the
first page is one screen (decision 3 below); a Role at 300 members renders the
first page without a stall. While any member is still finding, the table re-reads itself and
says so quietly — _Updating…_ beside the summary line — and stops when none is.
A manual refresh sits beside it.

Every row's status is a word and a pill, never a colour alone.

| Id    | Status                                      | Row reads                                                                                                                                                                                                                                                                                                                                                                                       | What now                                                                                                           |
| ----- | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| PS18  | Still finding                               | **Finding email** · 4 min                                                                                                                                                                                                                                                                                                                                                                       | —                                                                                                                  |
| PS19  | Still finding, past 15 minutes              | **Finding email** · 22 min · taking longer than usual                                                                                                                                                                                                                                                                                                                                           | — (a signal, not a failure; the threshold is the stored policy value, P8)                                          |
| PS20  | Enrichment failed (Enrichment's words)      | Pill **Failed** · words _Enrichment failed · {Enrichment's line}_ — e.g. _Crust Data is rate limiting — will retry_, _The Crust Data account has no credits left_, _Contact enrichment isn't enabled on the account_ (Enrichment screens §C, verbatim; same pill-plus-words pattern as PS26). _Couldn't check — retry_ is reserved for the `ambiguous` code and is not used for a terminal one. | _Retry batch_ on the summary (Enrichment D6); no per-row retry                                                     |
| PS21  | Verified, pre-launch                        | **Email verified** · enters the sequence at launch                                                                                                                                                                                                                                                                                                                                              | —                                                                                                                  |
| PS22  | Queued (Sending's words, verbatim)          | **Queued** · waiting for today's allowance / — campaign paused / — no mailbox can send                                                                                                                                                                                                                                                                                                          | —                                                                                                                  |
| PS23  | Needs attention (Sending's words)           | **Needs attention** — no first name                                                                                                                                                                                                                                                                                                                                                             | — (no manual identity edit in V1; the recourse is the candidate record, another slice — Sending V1-OUT-76)         |
| PS24a | In sequence (Sending's words)               | **In sequence** · step 2 of 3 · from sarah@ — and its _Releasing to sarah@…_ / _Stopping…_ variants, which carry no action                                                                                                                                                                                                                                                                      | _Stop_ only. Never _Reassign_: a member keeps their mailbox for the whole sequence (V1-OUT-34)                     |
| PS24b | In sequence, campaign paused (Sending SS30) | **In sequence** · paused with campaign · step 2 of 3                                                                                                                                                                                                                                                                                                                                            | — (_resumes with the campaign_; the campaign is paused as a whole, so no member has a Resume of their own)         |
| PS24c | Paused — mailbox (Sending SS31/SS32)        | **Paused** — mailbox unavailable / mailbox health, with Sending's detail (_sarah@ · provider error_). Whether "Paused" is renamed to keep it apart from the campaign pause (audit C2) is Sending's call; Publish renders the word Sending settles on                                                                                                                                            | _Resume_ · _Reassign_ · _Stop_ — the only rows that ever offer Reassign, because only here is the mailbox unusable |
| PS25  | Finished (Sending's words)                  | **Replied** · _in Triage_ (a link to the thread) / **Completed** · no response / **Stopped** — Role archived / by Sam · 4 Sep                                                                                                                                                                                                                                                                   | —                                                                                                                  |
| PS26  | LinkedIn-only, not exported                 | Pill **LinkedIn-only** · words _No verified email_ (M5); Detail column carries Enrichment's one-line reason (_No email found_, _Found an email that failed verification_, …; Enrichment screens §C)                                                                                                                                                                                             | _Export to HeyReach_ (opens §E with this batch preselected)                                                        |
| PS27  | LinkedIn-only, exported                     | **LinkedIn-only** · exported to HeyReach 30 Aug; Detail keeps the same reason line                                                                                                                                                                                                                                                                                                              | _Download export_                                                                                                  |
| PS28  | Blocked · `suppressed`                      | **Blocked** — suppressed at Warp                                                                                                                                                                                                                                                                                                                                                                | — (the cause lives on the Company page; link _View suppression_)                                                   |
| PS29  | Blocked · `send_check_blocked`              | **Blocked** — suppressed before sending                                                                                                                                                                                                                                                                                                                                                         | — (same link)                                                                                                      |
| PS30  | Blocked · `send_check_unavailable`          | **Blocked** — suppression check unavailable at send                                                                                                                                                                                                                                                                                                                                             | — (Sending's recovery, not a row action)                                                                           |
| PS31  | Blocked · `lead_rejected`                   | **Blocked** — the sending provider refused this lead · _already a lead at provider_ when Sending supplies the detail                                                                                                                                                                                                                                                                            | —                                                                                                                  |
| PS32  | Bounced · `email_bounced`                   | **Email bounced — no deliverable address** (verbatim)                                                                                                                                                                                                                                                                                                                                           | _Add to export_ — one member, one decision: opens §E scoped to this person alone (PS33a)                           |

> **Erratum 2026-09-07.** PS19's "past 15 minutes" and its _22 min_ example are
> illustrative. The threshold is the stored policy value
> `enrichment_policy.pending_slow_after_minutes`, read as `pendingSlowAfterMinutes`
> and changeable without a deploy; where it differs from the literal here, the
> stored value governs (P8).

PS32 is deliberately distinct from PS26 in pill, word and action: the person was
reachable once, so they never join the automatic export set, and a second
channel is a decision taken one person at a time (V1-OUT-54, P12). The row
offers that decision here because the Candidates drawer, which also offers it,
is not built; the two call the same single-member export command (E10). Nothing
here links to a fixture.

An unknown status or `blocked_reason` renders **Status unavailable** with the
raw code in the detail column, so an operator sees it and a CPL is not guessed
at.

---

## E · The HeyReach export sheet

Reached from _Export {n} to HeyReach_ on the header, the batch summary or a
row, and from the **Exports** disclosure. A side sheet, not a dialog, because it
has a list to read as well as an action to take.

| Id    | Element                                                                                                                                                                                                                                                                                                                                           |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PS33  | **New export.** Scope is stated, not chosen: _6 LinkedIn-only members not yet exported_ (campaign scope) or _3 from the batch of 4 Sep_ (batch scope). The members are listed by name. One primary action: **Export {n} to HeyReach**. When the set is empty the action is disabled and reads _Everyone LinkedIn-only has already been exported_. |
| PS33a | **One member.** Reached from _Add to export_ on a bounced row (PS32) or a LinkedIn-only row. The sheet names the one person and, for a bounced member, says why this is a decision: _This person was emailed once and the address bounced. Exporting adds them to a HeyReach campaign you run by hand._ One action: **Export 1 to HeyReach**.     |
| PS34  | **Format note.** _Format v1 · first_name, last_name, linkedin_url, company, position, location. HeyReach maps columns by hand at import; the order is what you will recognise._ (P6)                                                                                                                                                              |
| PS35  | **Moves nobody.** A line beneath the action: _Exporting records who went to HeyReach. It does not mark anyone as contacted; replies match on the LinkedIn URL._ (requirements E9)                                                                                                                                                                 |
| PS36  | **Result.** _Exported 6 · Skipped 1_ with the skipped person named and the reason — _no LinkedIn URL on record_ — then a **Download** for the file just written. The skipped member stays awaiting export (E6).                                                                                                                                   |
| PS37  | **Past exports.** _30 Aug · Sam Whitfield · 6 rows · Download_, newest first. Downloads are served from the stored artifact; re-downloading creates nothing (E4, E8).                                                                                                                                                                             |
| PS38  | **Definite failure.** _Nothing was exported_ with the cause in plain words, only when no export transaction committed. A stale/empty selection is named and may be tried again under a fresh request. Retained unreferenced uploads never appear in this list.                                                                                    |

---

**PS38a · Outcome could not be confirmed.** _We could not confirm whether the
export was saved. Retry to check; this will not create a duplicate export._
The sheet keeps its original scope and key. If replay finds the committed
export, it shows the original Download and bytes. It never replaces a stored
file with the current candidate selection, and it never says _Nothing was
exported_ while a commit may have succeeded.

A changed scope under the same key reads _This export was already requested
with a different selection. Close and open the sheet again._ The original
export is untouched. Concurrent duplicate requests produce one history entry.
The uploader writes a fresh immutable private path per invocation; there is no
Member delete/update or cleanup action, and unreferenced objects remain
unreadable and absent from history. These implementation safeguards add no
extra confirmation step to the export flow.

## F · Outside the Members card

| Id   | Element                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PS39 | **The Launch card's third row.** Already rendering from `gateOrder` (`warmedInbox`, `clientReview`, `publishedMembers`) with the shipped strings in `en.json` under `Product.Outreach.sending.launch`: label `gates.candidatesPublished` **"Candidates published"**; badge `gates.published` **"{count, number} published"** / `gates.nonePublished` **"None published"**; refusal `reasons.noMembers` **"No candidates have been published into the campaign."** This slice keeps the label and refusal code `published_members`; the 2026-09-07 implementation clarification changes `reasons.noMembers` to **"No published candidate is eligible for email."**, because blocked members can retain verified addresses and enrolled/completed members are not eligible again. It feeds the badge the email-eligible count, and changes the badge strings to requirements G3: met → _{count} with a verified email_; unmet → _No candidates published yet_ / _{count} still finding an email_ / _{count} published, none eligible for email_. In the last state, only a positive `linkedinOnly` count adds _— export {linkedinCount} LinkedIn-only candidate(s) to HeyReach_, with correct singular/plural. This dated truthfulness correction names the actual subset and changes no eligibility, gate or export rule. Wireframe `2u` reads "Candidates published 22 with verified email". |
| PS40 | **The candidate drawer** (`2h`, V1-SCR-9; not this slice). Its "Export to HeyReach CSV" is enabled for a LinkedIn-only or a bounced member and calls the single-member export command (E10); its "Change state" cannot produce Published (V1-OUT-44). Cross-reference only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

---

## Keyboard, focus, landmarks, motion

- The card is a `section` with its heading; the table is a real `table` with
  column headers, the status cell carrying the visible word so a screen reader
  hears it without the pill.
- The Publish dialog traps focus, opens with focus on the first enabled
  checkbox, and returns focus to the header action on close. _Select all_ is a
  native checkbox with `aria-checked="mixed"` when partial; the selected count
  is announced on change through a polite live region; refusals use
  `role="alert"`.
- The export sheet follows the History sheet's pattern exactly (same primitive,
  same focus handling).
- Every row action is a real button reachable in DOM order; the _View
  suppression_ link is a link.
- Status pills meet contrast on both themes and carry text; severity is never
  colour alone.
- The self-refresh while members are still finding does not move focus, does
  not reorder rows the CPL is reading (stable sort), and under reduced motion
  swaps content without animation. _Updating…_ is `aria-live="polite"`.
- At narrow widths the table stacks to name / status / what-now per row; the
  detail column collapses into the status line. Nothing scrolls the page
  horizontally.

---

## Deliberately not screens

- **No inline Ready-pool table on the tab.** The pool is a dialog, not a card:
  it is read once per batch and would otherwise compete with the members table
  for the same vertical space on a live Role.
- **No un-publish or remove-member control** (requirements §6).
- **No per-row retry.** Enrichment's retry is per batch by design (D6); a row
  button would imply a per-member call the ledger does not make.
- **No LinkedIn URL column and no address in the table** (P11, V1-OUT-68).
- **No hit-rate chart, threshold or vendor line.** One figure with its
  denominator, in a reserved slot, only when Enrichment supplies it (E5).
- **No bulk export of bounced members.** A bounced member is exported one at a
  time, from the row or the drawer, never as part of _Export {n}_ (V1-OUT-54).
- **No runway or throughput projection.** The queue and the cap belong to
  Sending's card; the Members card says how many are queued and nothing about
  when they go.
- **No "ready to launch" word on this card.** Only the Launch card knows all
  four gates.

---

## Screen decisions taken by this draft

Numbered so the product owner can accept or change each in one place. None is
settled by `requirements.md`; each has a stated reason above.

1. **Members is not a disclosure.** Header line always visible, body always
   open once anything is published — the only card on the tab that breaks the
   collapse rhythm, deliberately, because a live Role's work happens here.
2. **The card header carries actions** (_Publish candidates_ / _Publish more_,
   _Export n_, _Retry batch_), against the precedent's "no actions on a
   collapsed row", because the header is the one place on a live Role that
   stays above the table.
3. **Pagination at fifty rows**, stricter than requirements D17's "past 100",
   so a first page is one screen; a quiet _Updating…_ live region while any
   member is still finding.
4. **Ready pool is a modal dialog, never an inline table** (wireframe `2t`,
   requirements B6); **exports are a side sheet** on the History-sheet
   primitive; **Batches and Exports are collapsed disclosures** under the table.
5. **The bounced row offers _Add to export_ on Outreach** (revised in revision
   3): one member at a time through the single-member export command, with a
   sheet that says why it is a decision — because the drawer that also offers
   it is not built and a visible bounce with no recourse is a dead end.
6. **Columns are Candidate · Status · Detail · What now**, and the Detail column
   carries Enrichment's one-line LinkedIn-only reason (PS26) as well as blocked
   detail and Sending's detail — so the reason is visible without opening the
   drawer.
7. **Zero counts are omitted** from the summary line; pill words are
   _Working_, _Enriched_, _Live_, _Attention_, _Archived_ — never _Ready to
   launch_, and never _Needs review_, which is the Sequence card's pill.
8. **The Members header carries two lines Sending supplies** (M4, audit C5):
   the unmatched-reply count as a link to Triage's Unmatched tab, and Sending's
   one-line "not sending" reason when nothing is going out. Both absent at
   zero.
9. **One sample data set** (§Sample data) for every count on every artboard,
   with fixed roll-up buckets so the header line and the table always
   reconcile.
10. **Reassign appears only on paused-mailbox rows** (PS24c) and no member has
    a Resume of their own during a campaign pause (PS24b) — Sending's rules,
    drawn here so a mockup cannot reintroduce them.
11. **The Launch card's third-row badge strings change** from the shipped
    "{count} published" / "None published" to requirements G3's variants
    (PS39); the label stays as shipped and the refusal uses PS39's dated
    clarification for the accepted email-eligible operand.
