# Sending — screens

| Field                    | Value                                                                                                                                         |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Final — screens signed off by the product owner 2026-09-06 (revision 3.2)`                                                                   |
| Review                   | `docs/plans/outreach/review-screens-2.md` (F1–F11) and `docs/plans/outreach/mockup-audit.md` (S1–S13, B, C) applied; decisions M1–M6 baked in |
| Companion to             | [`requirements.md`](./requirements.md) (revision 4, Instantly spike folded 2026-09-06)                                                        |
| Screens                  | V1-SCR-10 — Role Outreach tab: the Launch card, the Sending setup card, facets in Members; V1-SCR-13 — Settings, the Instantly card           |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                                                    |
| Last verified            | `2026-09-06`                                                                                                                                  |
| Rendered mockups         | `sending-mockups/` canvas (to be regenerated from this revision)                                                                              |

**Dated S2 amendment — 2026-09-06.** The revision-3.2 screen sign-off stands.
The owner now approves campaign enforcement: Provena chooses the total mailbox/
day allowance (ramp 10→30); that mailbox's Instantly campaign Daily Limit enforces
first emails plus follow-ups. Mailbox/account limits remain untouched. This is
the settled policy. The owner subsequently accepted [architecture revision 4.1](./architecture.md)
as the delivery-planning baseline; provider control proof is still required before activation.
All examples are target states, not current implementation. Outside a verified
window, or with missing proof/configuration/readback, campaigns remain inactive/
paused and no candidates are added. Exact-history, complaint signal and Triage
consumer/persisted-UI gates remain unchanged; no provider/pilot/send is authorized.
Shipped components and `en.json` remain the visual authority.

**No new routes, two dialogs, no new cards.** Sending changes what three
shipped surfaces say — the Launch card, the Sending setup card and the
Settings Instantly card — and supplies the status words the Members card
renders on every row from "queued" onward (the _facet_, requirements
V1-OUT-91; the word appears in copy nowhere). It adds a Reassign dialog and a
Resume-sends confirmation, and makes two requests of other slices. Forty
states. Screen decisions this draft took without a requirement behind them
are numbered at the end.

Copy below is intent. Strings marked **verbatim** are the contract; every
string lands in `apps/web/messages/en.json` and nowhere else. Where a string
is already shipped its key is cited and it is not redrawn. Vocabulary in copy
is the CPL's; the requirements' internal names (release, enrollment, facet,
provider campaign, serialise) appear once each in parentheses and never on a
screen. Two send verbs only, everywhere: **released** (handed to Instantly)
and **sent** (confirmed by Instantly).

The wireframe handoff (`2v`, `2o`, `2s`) is authority for composition and stale
where it says "30/day cap … from ONE inbox", "Sending Today 18 / 30" as a
single figure for the Role, and "Unsubscribed". The requirements, the shipped
`launch-card.tsx`, `sending-setup-card.tsx` and `sequence-editor.tsx`, and
Publish's screens for the Members card are authority where they disagree.

---

## Where it sits

```
Sending setup   ▼ one-liner / ▲ per-mailbox cards       (shipped; this slice adds a sending block, §B)
Sequence        ▼ one-liner / ▲ editor                  (shipped; cross-referenced, never redrawn — §H)
Members         summary line + table                    (Publish's; this slice supplies the row words, §C, and one header line, §I)
Launch          three gate rows → the campaign's state  (shipped rows; this slice adds every state after the click, §A)
```

On a live Role the Sending setup and Sequence cards are **collapsed** — the
shipped `opensExpanded` is false for `live` — so the Launch card and the
Members card are what a CPL sees. That is why Pause, Resume and Resume sends
are real buttons on the surfaces that stay open (M1, M3), and why the
unmatched-reply count sits on the Members header (M4).

Settings keeps its Instantly card (shipped) and gains lines on it (§G).
Triage's Unmatched tab is another slice's; §I states what Sending hands it.

---

## A · The Launch card, through a launch

Before the click the card is the shipped one: three rows from `gateOrder`
(`warmedInbox`, `clientReview`, `publishedMembers`) with the shipped row
strings — `launch.gates.inboxReady` / `warming` / `warmingUnknown` …,
`launch.gates.reviewed` "Reviewed" / `notReviewed` "Not reviewed yet", and the
third row's copy as Publish PS39 specifies (_22 with a verified email_, _No
candidates published yet_, …) — the footer `launch.blockedFooter` "{n} gates
are not met" / `readyFooter` "All launch gates are complete.", and a disabled
button. **There is no tooltip on the disabled button** (the audit's S2): the
gate badges already say why, and a refusal after a forced POST renders the
shipped `launch.reasons.*` in the `LaunchFeedback` alert. The four gates,
**verbatim from the requirements**: _a sequence version with at least two
steps, each with a non-blank body and step 1 with a non-blank subject; a
client-reviewed tick on that exact version; at least one warmed mailbox; at
least one `email_eligible` member._ The first has no row (decision 1): a
review tick cannot exist on an unsendable version, so the second row implies
it.

After the click the card stops being a checklist and becomes the campaign's
state — and the place the campaign is paused and resumed from (M1). One
discriminated union in the view model decides header, body and buttons; the
Sending setup card and Settings read the same union.

| Id   | State                        | Header line                                     | Body                                                                                                                                                                                                                                                                                                                                                                | Buttons                           |
| ---- | ---------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| SS1  | Gates unmet                  | (shipped title)                                 | Three rows with shipped badges; footer "{n} gates are not met".                                                                                                                                                                                                                                                                                                     | _Launch campaign_ (disabled)      |
| SS2  | Gates met                    | (shipped title)                                 | Three green rows; footer "All launch gates are complete."; beneath it the capacity line: _Today: up to 10 emails across 1 mailbox · ramping up_.                                                                                                                                                                                                                    | _Launch campaign_                 |
| SS3  | Launching                    | **Launching…**                                  | Per mailbox: _creating campaign ✓ · switching on…_. Copy preparation failures are named. No “adding first candidates” launch step: the sole release worker owns that after activation. Pending steps are dim; gate rows collapse behind _Gates (all met at launch)_.                                                                                                | none                              |
| SS4  | Launching — failed at a step | **Launching — stopped at {step} for {mailbox}** | Name the evidenced create/preparing-copy/switching-on failure. _Retry continues from the confirmed state._ If activation outcome is ambiguous: _Waiting for Instantly to confirm; Provena is checking._ Say “Nothing has been sent” only when evidence establishes it; a lost response never proves that.                                                           | _Retry_ per mailbox when eligible |
| SS5  | Live                         | **Live** · since4Sep · v4                       | Per-mailbox confirmed sending/allowance lines; before first release: _First candidates will be added at {time}_. Counts are actual-day facts, separate from additions and future estimates. The shipped liveDescription follows, only when latest desired state is confirmed and readiness gates hold.                                                              | **Pause to edit**                 |
| SS6  | Partially live               | **Live — {mailbox} not sending**                | Sending mailboxes read as SS5; the other reads its reason: _mike@ · not sending — Provena is looking into it_ / _paused — bounce rate too high_ / _stopped at switching on_. Never plain "Live" over a silent mailbox.                                                                                                                                              | **Pause to edit** · _Retry_       |
| SS7  | Pausing                      | **Pausing…**                                    | Per-mailbox: _sarah@ · paused ✓_, _mike@ · pausing…_. _No new candidates are being added while paused._                                                                                                                                                                                                                                                             | none                              |
| SS8  | Paused                       | **Paused to edit — nothing is sending**         | Amber, matching the Sequence card's paused state (campaign-sequences screens "Paused to edit"). Body: _{n} candidates mid-sequence will get the new copy from their next email when you resume. {m} are waiting to start._ Then: _Edit the copy on the Sequence card above, or resume as it is._                                                                    | **Resume** · _Edit copy_ (link)   |
| SS9  | Pausing — not confirmed      | **Pausing — {mailbox} not yet confirmed**       | _Provena has stopped adding candidates; Instantly hasn't yet confirmed the pause for {mailbox}. Provena is looking into it._                                                                                                                                                                                                                                        | none                              |
| SS10 | Resuming                     | **Resuming…**                                   | Per-mailbox: _updating copy ✓ · switching on…_. Same treatment as SS3.                                                                                                                                                                                                                                                                                              | none                              |
| SS11 | Resume refused — review      | (unchanged, paused)                             | Reached by **Resume** on this card when the current version is not the reviewed one. **Verbatim** alert on this card: _Nobody has reviewed this version with the client, so it cannot go live. Use Save, mark reviewed & resume on the Sequence card._ (the shipped `client-review-required` sentence, key cited). The Sequence card expands and scrolls into view. | _Edit copy_ (link)                |
| SS12 | Resume — failed at a step    | **Resuming — stopped at {step} for {mailbox}**  | As SS4; the affected mailbox stays paused, others may be sending (then SS6 wording takes over).                                                                                                                                                                                                                                                                     | _Retry_                           |
| SS13 | Failed (none live)           | **Launch didn’t complete**                      | Each mailbox names its failed or unconfirmed step while campaign is locally launched. Do not claim zero sends from missing confirmation; show _Provena is checking what Instantly accepted_ when ambiguous.                                                                                                                                                         | _Retry_ per eligible mailbox      |
| SS14 | New mailbox joining          | (SS5/SS6 header)                                | An extra row for a mailbox added after launch (M6): _tom@ · warming · joins sending when ready (about 9 Sep)_, then on its first ready day _tom@ · joining… (creating campaign ✓ · switching on…)_, then SS5's line. No button; it joins by itself.                                                                                                                 | —                                 |
| SS15 | Archived Role                | **Stopped — Role archived**                     | Read-only confirmed-stop date; while provider confirmation is pending, show SS9/SS36 wording rather than “Every sequence was stopped”. Un-archiving requires fresh gate evaluation and eligible queued demand; it never resumes terminal enrollments.                                                                                                               | none                              |
| SS16 | Unavailable / loading        | (shipped `unavailableTitle`) / skeleton         | Loading: skeleton of the header line and one progress row per mailbox — never a spinner over the previous state, never the gate rows while the state is unknown. Unavailable after launch: _The campaign's sending state could not be loaded_ with Retry; the other cards render.                                                                                   | _Retry_                           |

**Scheduled and verification variants.** A launch/join/resume outside the send
window can finish preparing the campaign but reads _Scheduled — next send window
{time}_ while the provider stays inactive. Before each day opens, display
_Preparing today's sending limit_ while its total allowance/window is configured
and checked; after failure or uncertain readback show _Waiting for Instantly to
confirm; Provena is checking_, never Sending. These are variants on the existing
Launch/mailbox lines, not a fourth product checklist row. All activation paths
share this rule, including Resume sends. A campaign with only remaining
follow-ups still opens its next verified day without fresh published members.
Capacity always names the total daily allowance:6 sent of 10 remains a 10 limit,
with 4 headroom locally. Pauses/edits/resumes never reset the sent count. This is
operator-readable status; the UI adds no control for provider limits.

**Pause to edit** on this card and on the Sequence card are one action
(`pauseCampaignAction`); **Resume** here is the shipped `resumeCampaignAction`
with no save and no tick — it succeeds only when the reviewed pointer already
equals the current version, and otherwise answers SS11. Resume _with_ an edit
lives on the Sequence card (§H). Progress is per mailbox, per step, because
that is what the worker records (requirements A2).

**Primitives.** `card`, `badge`, `alert` (SS4, SS11, the trip banner),
`collapsible` (the gates disclosure), a list for per-step progress (not
`progress`, whose numeric semantics do not fit named steps), `button`,
`dialog` (Reassign, Resume sends, the Stop confirm), `skeleton`. No new
primitive; no tooltip.

---

## B · The Sending setup card, once it sends

The shipped card keeps its domain line and, per mailbox, its warm-up pill
(`Ready` / `Warming up` / `Not started` / `Paused` / `Failed` / `Retired` /
`Warm-up off` — a closed set the audit's S9 confirmed) with progress, health
and safe-date. Once the campaign is launched each mailbox card gains a
**sending block** beneath the warm-up block, carrying its own pill; the
warm-up pill is never replaced (decision 3). The collapsed one-liner gains
three members of the shipped `summary` union:

| State          | The one line                                                 | Pill      |
| -------------- | ------------------------------------------------------------ | --------- |
| Sending        | Sending · 2 mailboxes · 26 of 48 released today · next 14:30 | Live      |
| Halted mailbox | Sending · 1 of 2 mailboxes · mike@ paused — bounce rate 2.3% | Attention |
| Paused         | Paused to edit — nothing is sending                          | Paused    |

Sending block, one pill and one or two lines per mailbox:

| Id   | Pill · line                                                                                          | When                                                                                                                                                                                                                                                                                                  |
| ---- | ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SS17 | **Sending** · up to 30 a day                                                                         | Ready, past its ramp, no halt. The figure is Provena's cap, never Instantly's own limit.                                                                                                                                                                                                              |
| SS18 | **Ramping up** · day 3 of 6 · up to 18 today                                                         | Within the ramp (requirements V1-OUT-73; "of 6" is computed from the stored defaults, decision 9).                                                                                                                                                                                                    |
| SS19 | **Paused — bounce rate too high** · 2.3% over 7 days (61 sent) · limit 2.0%                          | A threshold tripped (§E). The complaint variant names complaints. This is the mailbox's own pause, distinct from the campaign's (decision 6).                                                                                                                                                         |
| SS20 | **Not sending** — health 61, needs 70 / — Instantly reports a problem / — Provena is looking into it | Unusable (requirements V1-OUT-90, K5). Health uses the shipped `reasons.health` string; the last covers a missing campaign or account.                                                                                                                                                                |
| SS21 | **Joins when ready** · warming · about 9 Sep                                                         | A mailbox added after launch (M6). Becomes SS18 on its first ready day, with SS14 on the Launch card meanwhile.                                                                                                                                                                                       |
| SS22 | **Retired** · 212 sent · last 2 Sep                                                                  | A retired mailbox, kept for its history; the shipped `Retired` warm-up pill stays above it.                                                                                                                                                                                                           |
| SS23 | Today: **14 released of 30** · 12 sent · next at 14:30                                               | Beneath SS17–SS19. One sample throughout §B: sarah@ (ready) 14 of 30 and mike@ (ramping, day 3 of 6) 12 of 18 make the collapsed line's 26 released of a 48 allowance. "Released" and "sent" are the two verbs (C1); an over day reads _34 sent of 30 — over_ with the Attention pill, never clipped. |
| SS24 | Since first send:212 sent ·1.4% bounced ·0.0% complaints                                             | Measured complete evidence only, with7days/all-time toggle. Without a supported complaint signal show _Complaints unavailable_ instead of0.0%; stale/incomplete counts say so. This unavailable state does not satisfy the required complaint-protection release gate.                                |
| SS25 | 14 candidates on this mailbox · 2 waiting                                                            | Links to the Members table filtered by mailbox (decision 4).                                                                                                                                                                                                                                          |

The card footer, once launched, **verbatim**: _Emails go out Monday to Friday,
08:00–16:00 Central (America/Chicago). Next batch at {time}._ Window and zone
are read from `sending_policy`. The block loads as skeleton lines in place.

---

## C · Member rows, as rendered in Publish's table

Publish owns the table (its screens §D) and renders these words verbatim in
its Status, Detail and What-now columns. Sending owns the words. Every row is
a pill plus a word; severity is never colour alone. "Paused" is reserved for
the campaign; a candidate stuck on a mailbox is **Waiting** (C2).

| Id   | State                               | Status · row reads                                                                                                                                                                                                         | Detail                                                                                                                                                                                                                                                                       | What now                       |
| ---- | ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| SS26 | Queued — allowance                  | **Queued** · waiting for today's allowance                                                                                                                                                                                 | _about 2 sending days_                                                                                                                                                                                                                                                       | —                              |
| SS27 | Queued — campaign paused            | **Queued** — campaign paused                                                                                                                                                                                               | —                                                                                                                                                                                                                                                                            | —                              |
| SS28 | Queued — no mailbox can send        | **Queued** — no mailbox can send                                                                                                                                                                                           | the mailbox reason from §B, e.g. _health 61_                                                                                                                                                                                                                                 | —                              |
| SS29 | Needs attention — no first name     | **Needs attention** — no first name                                                                                                                                                                                        | _Nothing is sent until the name is supplied_                                                                                                                                                                                                                                 | — (no person-edit in V1)       |
| SS30 | Being added                         | **Starting** · adding to sarah@…                                                                                                                                                                                           | Ambiguous/late provider acceptance: _Waiting for Instantly to confirm; Provena is checking_. Retain this until definite acceptance/refusal or confirmed cancellation; never infer rejection from list absence. Identity conflict: _Waiting on Provena_ with operator detail. | —                              |
| SS31 | In sequence                         | **In sequence** · step 2 of 3 · from sarah@                                                                                                                                                                                | _next: step 3 on 9 Sep_                                                                                                                                                                                                                                                      | _Stop_                         |
| SS32 | In sequence, campaign paused        | **In sequence** · step 2 of 3 · paused with the campaign                                                                                                                                                                   | _continues when you resume_                                                                                                                                                                                                                                                  | — (no per-member Resume)       |
| SS33 | Waiting — mailbox can't send        | **Waiting** — sarah@ can't send                                                                                                                                                                                            | _Instantly reports a problem with sarah@_                                                                                                                                                                                                                                    | _Resume_ · _Reassign_ · _Stop_ |
| SS34 | Waiting — mailbox paused for health | **Waiting** — sarah@ paused for bounce rate                                                                                                                                                                                | _resumes when sending from sarah@ resumes_                                                                                                                                                                                                                                   | _Stop_                         |
| SS35 | Waiting — replied on another Role   | **Waiting** — replied on Senior SDR                                                                                                                                                                                        | _in Triage under that Role_ only when its persisted reply destination exists; otherwise _Reply recorded; Triage unavailable_. Other hold causes remain in accessible detail.                                                                                                 | _Resume_ · _Stop_              |
| SS36 | Stopping                            | **Stopping**…                                                                                                                                                                                                              | —                                                                                                                                                                                                                                                                            | —                              |
| SS37 | Replied                             | **Replied** · _in Triage_ link when ready                                                                                                                                                                                  | _4Sep,11:02_; before durable Triage acceptance/surface readiness: _Reply recorded; Triage unavailable_ or _Waiting for Triage_, without a fixture link.                                                                                                                      | —                              |
| SS38 | Completed — no response             | **Completed** · no response                                                                                                                                                                                                | _last email 9 Sep_                                                                                                                                                                                                                                                           | —                              |
| SS39 | Stopped                             | **Stopped** — Role archived / by Sam Whitfield · 4 Sep                                                                                                                                                                     | —                                                                                                                                                                                                                                                                            | —                              |
| SS40 | Blocked (Sending-written reasons)   | Publish's PS29–PS31 strings verbatim — _suppressed before sending_, _suppression check unavailable at send_, _the sending provider refused this lead_ — with Sending's detail _already a lead at provider_ for a duplicate | —                                                                                                                                                                                                                                                                            | —                              |

**Reassign appears on SS33 only** (a mailbox Instantly reports unusable — M
"Reassign only on members whose mailbox is unusable"); a health halt (SS34)
is lifted by _Resume sends_ (§E) for every member at once, and a reply on
another Role (SS35) is a decision about the person, not the mailbox. _Resume_
on SS33/SS35 is enabled only while the mailbox can send; until then it is
present, disabled, with the reason reachable by keyboard. _Stop_ asks once
(_Stop {name}'s sequence? Nothing more is sent to them from this Role._) and
requests `stopped` / `manual`; SS36 persists until scoped provider readback
confirms the current transition. Resume likewise stays pending until confirmed,
and removes only the requested hold; mailbox resume never clears a reply/Role
hold or a terminal intent. A state the table does not know renders Publish's
**Status unavailable** with the raw code.

---

## D · The Reassign dialog

Reached from _Reassign_ on SS33 only. A modal, never a route; mailbox list
loads as skeleton lines with the primary disabled.

- Title: **Move {name} to another mailbox**.
- One line of fact: _{name} has received {k} of {N} emails from sarah@
  (Sarah Chen)._
- A mailbox picker listing mailboxes that can send, each as _mike@ · Mike
  Delgado · 12 of 18 today_; the current mailbox is listed disabled with its
  reason.
- **The acknowledgement**, a required checkbox, **verbatim**: _I understand the
  next email will come from a different person. The candidate has already been
  written to by Sarah Chen; their next email will arrive as a new message from
  Mike Delgado, not as a reply to Sarah's._
- A quiet line beneath: _A candidate's sender is otherwise never changed. This
  choice is recorded with your name._
- Primary **Move and resume**; secondary _Cancel_. Disabled until the checkbox
  is ticked and a mailbox chosen.
- On success the dialog closes, focus returns to the row, the row reads SS30
  then SS31 from the new mailbox, and the audit carries actor, from, to, step.
- Refusals in place, `role="alert"`: _That mailbox can no longer send_, _This
  candidate is no longer waiting_, _The campaign changed while this was open_.
- Why "a new message": a moved candidate is re-added to the new mailbox's
  campaign at their next unsent step (requirements B9), where no earlier
  message of theirs exists to thread on. Whether Instantly starts a lead at a
  later step, and what an empty-subject follow-up does with nothing to reply
  to, is unobserved — an erratum for requirements §7 (decisions below).

---

## E · Health and halts

Rates live on the mailbox card (SS24) and roll up on Settings (§G). A trip is
loud once and quiet after:

- **The trip banner**, above the cards on the Outreach tab, **verbatim**:
  _Sending from {mailbox} is paused — its bounce rate, {rate} over the last 7
  days ({sent} sent), went over the {threshold} limit. Candidates on this
  mailbox are waiting. Check the mailbox before resuming; a rising rate on the
  pilot is the signal to lengthen warm-up._ Every figure is an ICU argument from
  the ledger and the stored settings. The complaint variant substitutes the
  complaint rate and its limit. **The banner carries the Resume sends button**
  (M3), and so does the mailbox card.
- The Settings Instantly card shows the same sentence under the mailbox (§G);
  the operator task exists independently.
- **Resume sends** opens a one-step confirmation: _Resume sending from mike@?
  Emails restart at the next batch and its {n} waiting candidates continue on
  this mailbox. The limits do not change._ Confirming lifts the halt, audits the
  actor, removes the banner; the rate line stays.
- Limits are shown as text beside the rates — _limits: bounce {bounce} ·
  complaints {complaint} · after {minimum} sent_ — and are editable nowhere.

---

## F · Provider failure states, by name

What the CPL sees on the Role, and what Settings shows, for each named state
in requirements §4·L. The Role never shows a code or an operator phrase; the
internal name is in the first column once, for the implementer.

| State (internal)            | On the Role (Launch / Sending / Members)                                                                          | On Settings                                                                      |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `provider_not_configured`   | SS4 _creating campaign — Instantly isn't set up yet_; SS28 on every queued row                                    | Pill **Not configured**; shipped `notConfigured` line                            |
| `provider_unauthorized`     | Sending card _Not sending — Instantly refused Provena's login · Provena notified_; SS28 rows; Launch SS6/SS13     | **Disconnected** · shipped `reasons.unauthorized`                                |
| `provider_rate_limited`     | The affected step reads _slowed down — Instantly is rate limiting_; nothing else changes                          | **Degraded** · shipped `reasons.rateLimited`                                     |
| `provider_unavailable`      | _waiting — Instantly didn't answer_, then SS4/SS12 if retries exhaust                                             | **Degraded** · shipped `reasons.transient`                                       |
| `ambiguous`                 | The affected step reads _waiting on Provena_                                                                      | **Degraded** · _An operation needs an operator to confirm._ + code               |
| `serialisation_refused`     | SS4/SS12 _preparing copy — Provena is looking into it_; terminal until the copy is edited (pause → edit → resume) | _Copy could not be prepared for {mailbox}_ + code                                |
| `campaign_missing`          | SS6 _{mailbox} · not sending — Provena is looking into it_; its candidates SS33                                   | _Campaign missing at Instantly for {mailbox} · operator task raised_             |
| `account_missing`           | Mailbox SS20 _Instantly reports a problem_; candidates SS33                                                       | Mailbox count moves to _Failed_                                                  |
| `lead_rejected` / duplicate | SS40 on the row                                                                                                   | —                                                                                |
| webhook lagging             | Nothing on the Role                                                                                               | **Degraded** · _Webhooks lagging — the last hour's events arrived by polling._   |
| `webhook_disabled`          | Nothing on the Role                                                                                               | **Degraded** · _Webhooks disabled at Instantly — resume requested._              |
| `stop_unconfirmed`          | SS36 persists; after two reconciles the Detail reads _waiting on Provena_                                         | Count under _Needs an operator_                                                  |
| `invalidation_mismatch`     | The bounced row reads Publish's bounce copy if the pair was written, else **Status unavailable**; nothing to do   | Count under _Needs an operator_ · _a bounce could not be recorded on the member_ |

"Nothing on the Role" is deliberate for webhook states: nothing there is a
CPL's to act on, and the poll keeps the facts moving. "Lagging" is not a
tracked clock: it is the visible consequence of requirements V1-OUT-80 — the
reconcile has been recording events the inbox missed for more than an hour
(the provider's observed retry interval). Under an hour the card says nothing.

---

## G · The Settings Instantly card additions

The shipped `ConnectionCard` (`size="sm"`; status pill, last-checked, mailbox
counts by warm-up state) gains, in order:

1. **Webhook health** — _Webhooks: connected_ / _lagging — the last hour's
   events arrived by polling_ / _disabled — resume requested_.
2. **Sending today** — _Released 26 · sent 22 · across 2 mailboxes_ (the §B sample: 14 + 12 released, 12 + 10 sent), then
   per-mailbox rates: _sarah@ 1.4% bounced · 0.0% complaints · 212 sent_, with
   **Paused** in front of a halted one and its trip sentence beneath (§E).
3. **Unmatched replies** — _2 email replies awaiting a match in Triage_ as a
   link; zero renders nothing. The same count sits on the Members header (§I).
4. **Needs an operator** — a count of ambiguous effects and unconfirmed stops
   with _see the operations runbook_; zero renders nothing.

The card's description (`connections.instantly.description`) changes from the
shipped _Sending domains and mailbox warm-up. Campaign sending and email
replies are not connected yet._ to _Sending domains, mailbox warm-up, campaign
sending and email replies._ when Sending lands.

---

## H · Pause → edit → re-tick → resume, as the CPL experiences it

The Sequence card is the campaign-sequences slice's. Every depiction of it in
a launched or paused state is that slice's SC5 (launched: read-only editor,
preview, History, client-review row shown locked) and its "Paused to edit"
section (editor open, preview, History, the amber alert, **Save, mark reviewed
& resume** / **Save only** at the top right of the form) — cross-referenced,
never redrawn here. The client-review row is locked, not hidden, in both.
Edited-body examples use the shipped registry only: `{first_name}`,
`{company_name}`, never double braces.

1. **Pause to edit** — on the Launch card (SS5, M1) or the Sequence card
   (shipped shortcut). The Launch card reads SS7 then SS8; the Sequence card
   expands into "Paused to edit"; the Members line gains _paused_; SS31 rows
   become SS32.
2. The editor unlocks. **Request of campaign-sequences:** its paused alert
   (`sequence.paused.alertDescription`, today _"Candidates who enter the
   sequence after you resume receive this version"_) becomes _While this
   campaign is paused nothing goes out. When you resume, everyone still in the
   sequence gets this version from their next email, and candidates waiting to
   start are added on it._ — the claim the spike made safe (requirements
   V1-OUT-78, E8).
3. The CPL edits; each save appends a version and the review tick no longer
   matches (shipped).
4. **Save, mark reviewed & resume.** Shipped today, this saves and resumes
   with `clientReviewed = true` and shows no diff. **Change request to
   campaign-sequences (M2):** when the version being resumed differs from the
   one the client last reviewed, open the re-tick diff (its SC19) first, with
   the guidance line gaining _Candidates mid-sequence will receive this from
   their next email._; confirming the diff performs the save-and-resume. This
   document draws that as the intended flow: SC19 between the button and SS10.
5. **Resume without ticking** — the Launch card's **Resume** (SS8) — succeeds
   when the reviewed version is the current one and otherwise shows SS11 with
   the shipped `client-review-required` sentence, expanding the Sequence card
   where the tick-and-resume button is. This is how the refusal is reached by
   a real control (the audit's S1).
6. On resume the Launch card reads SS10 then SS5; rows return to SS31 with
   their recomputed next-email dates (requirements E6); the Sequence card
   returns to SC5 (no success alert — the editor unmounts; History stays). A
   resume that stops at a step reads SS12.

Publishing while paused is allowed and refused only by arithmetic mid-edit;
the Members card shows Publish's PS3 for that.

---

## I · Unmatched email replies

Triage UI lives in the Triage tab, never the Outreach tab (M7). **Dependency:**
Triage's classifier/recovery consumer must durably accept handoffs, and its
persisted matched/Unmatched routes must exist before these links are exposed as
live. Sending stores replies and pending handoffs recoverably meanwhile. A
published Inngest event is not acceptance. On unavailable surfaces retain counts
as recorded reply facts with _Triage unavailable_, no fixture destination. This
supports honest development/pilot capture; it does not satisfy candidate rollout's
reply-ready obligation or authorize reducing it.

On the
Outreach tab Sending shows exactly two things about replies:

- **On the Members header** (M4), beneath Publish's summary line: _{n}
  unmatched replies → Triage_ (link when ready); zero renders nothing. Publish renders
  it; Sending supplies the count and the words.
- **On a member row**: SS37, **Replied** · _in Triage_ (link). Nothing else —
  no reply text, no thread, no action.

**Request of the Triage slice.** Instantly attaches a reply by the sender's
address, so a reply from another address may attach to no lead and fire no
event (requirements V1-OUT-96). Sending records each such reply as a `replies`
row `unmatched`, linked to the Role and the sending mailbox, and hands Triage:
the mailbox address, the sender address as observed, the subject, the received
time, the provider message and thread ids, and the body. Triage's Unmatched tab
must accept email replies beside LinkedIn ones and offer its existing link
action; linking moves the enrollment to `replied` through Sending's F2, and the
member's row on Outreach becomes SS37. A matched reply whose sender address
differs from the enrollment's is handed over with the `address_differs` flag
for Triage to render as it sees fit. Sending draws nothing in Triage.

---

## Keyboard, focus, landmarks, motion

- The Launch card is a `section` with its heading; per-mailbox progress rows
  are a list, each step a `li` with its state in text (_done_, _in progress_,
  _stopped_, _not started_), never an icon alone.
- State changes on the Launch card (SS3 → SS5, SS7 → SS8, a trip banner) are
  announced through a polite live region; refusals (SS4, SS11) and the trip
  banner use `role="alert"`. Progress rows never move focus.
- Every row action (_Stop_, _Resume_, _Reassign_) and every card button
  (_Pause to edit_, _Resume_, _Resume sends_, _Retry_) is a real button in
  DOM order; disabled buttons keep their reason reachable by keyboard
  (`aria-describedby`), never by hover alone.
- The Reassign and Resume-sends dialogs trap focus, open on the first control,
  and return focus to the element that opened them.
- Rates are text with the percent sign; a halted mailbox is a word (_Paused —
  bounce rate too high_) and a pill, never red alone. The 7-day / all-time
  toggle is a real control with its state announced.
- Progress animations respect reduced motion: steps change text without
  transition. Times are formatted against `generatedAt`, not the client clock.
- At narrow widths a mailbox card stacks its warm-up and sending blocks; the
  Launch card's progress rows wrap step names beneath the address; the Members
  table stacks per Publish's rule. Nothing scrolls the page horizontally.

---

## Deliberately not screens

- **No throughput chart, no runway graph.** One "about D sending days" phrase
  on the queued row and on the Members summary (Publish's).
- **No cap, ramp, window or limit editor.** They are `sending_policy` rows
  changed by migration; the screens show the values as text.
- **No per-candidate schedule editor.** Timing comes from the sequence; the
  provider applies edits on its own tick.
- **No provider dashboard link.** The CPL never opens Instantly.
- **No operator console for ambiguous effects.** A count on Settings and the
  runbook; a screen waits for volume.
- **No "send test email"** and no manual send of any kind from these cards.
- **No Triage inbox here.** Replies show as one row word — _Replied · in
  Triage_ — and a link.
- **No fourth gate row** (decision 1).
- **No bulk Reassign.** A halt is lifted for every candidate at once by Resume
  sends; Reassign is per candidate because the sender change is per person.
- **No tooltip on the disabled Launch button.** The gate badges say why.

---

## Screen decisions taken by this draft

Numbered so the product owner can accept or change each in one place. M1–M6
are already the owner's; they are cited, not re-decided.

1. **Three gate rows, not four.** The sequence-version gate has no row: a
   review tick cannot exist on an unsendable version, so the _Client reviewed_
   row implies it. Refusal copy for a forced POST stays.
2. **Pause and Resume are buttons on the Launch card (M1); the Sequence card
   keeps _Pause to edit_ as a shortcut.** Resume on the Launch card is
   resume-without-edit; resume-with-edit stays on the Sequence card. Both cards
   show the paused state.
3. **The sending block carries its own pill beneath the warm-up pill**, which
   is never replaced (audit S9), so "Ready" and "Paused — bounce rate too
   high" can both be true of one mailbox.
4. **"Candidates on this mailbox" links to the Members table filtered by
   mailbox**, which asks Publish's table for one filter chip it does not yet
   have. If declined, the line stays as text.
5. **Resume sends is on the trip banner and the mailbox card (M3)**; the
   banner is what a CPL sees on a live Role.
6. **A candidate stuck on a mailbox is "Waiting", never "Paused"** (audit C2);
   "Paused" is the campaign's word, and a mailbox halt reads "Paused — bounce
   rate too high" on the mailbox only.
7. **Reassign appears only when the mailbox is unusable (SS33)**; a health
   halt is lifted for all by Resume sends; a reply on another Role offers
   Resume or Stop. The dialog names both people and promises a new message,
   not a threaded one.
8. **"Webhooks lagging" is derived from the reconcile, not a clock.** Drop the
   line and its §F row if "connected / disabled" is preferred.
9. **Ramp shows "day N of 6"**, from the stored defaults (10 → 30 by +4); the
   "of" is computed from policy.
10. **The sending block appears only after launch**; before it the card is
    exactly the shipped one. A mailbox added after launch reads "Joins when
    ready" (M6).
11. **The Settings Instantly description string changes** when Sending lands.
12. **Settings shows an unmatched-replies count and a needs-an-operator
    count** (§G lines 3–4); the unmatched count also sits on the Members
    header (M4). No requirement behind the operator count; a default.
13. **The diff-on-resume is drawn as the intended flow and filed as a change
    request to campaign-sequences (M2)**; until it lands, the shipped button
    resumes without a diff and this document says so in §H.4.
14. **Two send verbs — released, sent — and no operator words in CPL copy**
    (audit C1, C3, C4): "preparing copy", "waiting on Provena", "Provena is
    looking into it", "Instantly refused Provena's login". Internal names
    appear once, in §F's first column.

### Engineering corrections folded into requirements (2026-09-06)

No-first-name rows have no Fix-name action because V1 has no person-edit command.
Reassign is shown only for mailbox-unusable, never as a way around a health halt;
it remains disabled pending next-unsent-step provider proof. First release is
owned by the next eligible cron slot. Stop/resume confirmations are per immutable
transition, and distinct hold causes survive each other. Actual-day send counts
include carry-over; all counts above allowance say over, without netting it away.
Drain estimates and exact-version history say unavailable/incomplete where facts
do not establish them. Requirements retain their signed policy; architecture owns
the owner-selected campaign enforcement protocol and its still-required provider
proof. The architecture baseline is accepted for delivery planning.
