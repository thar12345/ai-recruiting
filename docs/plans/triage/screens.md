# Triage — screens

| Field                     | Value                                                                                                              |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Status                    | `Draft — reviewed with the product owner 2026-09-16 against the mockups; audit reconciled`                         |
| Companion to              | [`requirements.md`](./requirements.md) (Draft)                                                                     |
| Screen                    | V1-SCR-11 — Triage                                                                                                 |
| Verified repository base  | `df7561e1acb37fc4549e746b0044e698f77855f1`                                                                         |
| Last verified             | `2026-09-15`                                                                                                       |
| Rendered mockups          | [Triage Inbox Mockups](https://claude.ai/artifact/FtCxBMTZw1RdjrpDWL3zCT) — 126 artboards, drawn 2026-09-15        |
| Mockup audit              | [Triage Mockup Audit](https://claude.ai/artifact/GiUxFScFaHArPUjftVjXQQ) — the 52 choices and how each was settled |
| Amended after the mockups | §B row anatomy, §D message layout, TS6, TS34, the §C conflict string (see "Amendments from the mockup session")    |
| Amended after the audit   | TS57–TS59, the §B badge table, the asynchronous reply send, W1–W5 (see "Amendments from the audit (2026-09-16)")   |

**One route, drawn in many states.** Triage is `/triage`: a page title, a
tab bar, and a two-pane workspace of list and thread with an action row
pinned beneath the thread. The skeleton never moves; only its contents change.
Draw the skeleton once and vary it. Fifty-nine screen states, TS1 to TS59, in
section order, so the mockups, the architecture and the tests can point at the
same thing. Email is the only channel. Screen decisions this draft took without
a requirement behind them are numbered at the end, so the product owner can
accept or change them in one place.

Copy below is intent. Strings marked **verbatim** (bold, throughout this
document) are the contract; every string, verbatim or not, lands in
`apps/web/messages/en.json` and nowhere else. Text in plain prose describes
behaviour or layout.

The wireframe artboards `2j`, `2z`, `3a`, `3b`, `3d`, `3e`, `3c` and `3f` in
`docs/design_handoff_provena_os` are authority for composition and stale in
four ways: the Auto-reply tab (cut), the LinkedIn states (deferred), the
"Update candidate email" banner (an alternate address is a log-only tag here,
§L), and "Approved by client" with its intro draft (Slack, future).
`requirements.md` wins where they disagree.

**How to read the vocabulary.** Follow the product's existing look: Instrument
Sans, the semantic colour tokens (primary bronze, muted, info, warning,
success, destructive) and the shadcn primitives already in the app. No new
primitives, no tooltip as the only carrier of a reason, no colour as the only
carrier of meaning: a state is always a pill or a word plus a colour. "Member"
with a capital M is a signed-in Provena operator; "CPL" is the same person in
the product's own words. The same word with a lowercase initial never appears
anywhere on this screen, because it belongs to campaign membership on the
Outreach tab.
"Paused" is the campaign's word and never appears on Triage; a candidate-level
hold is "Waiting". Zero renders nothing, and "unavailable" is never drawn as
zero.

---

## Where it sits

The route today renders an authenticated unavailable screen
(`apps/web/src/app/(workspace)/triage/page.tsx`), and an unreferenced fixture
(`apps/web/src/features/triage/components/triage-screen.tsx`) exists whose
two-pane skeleton may be reused; neither is the design authority.

Triage lives inside the app shell as the second sidebar item after Roles. The
sidebar item carries a live badge (§N). The page uses the standard page frame:
the page title **Triage**, a one-line description **Every candidate reply,
sorted so you can decide.**, then the tab bar, then the two-pane workspace.

Three other places reach into it, described in §N: the Outreach tab's Members
card ("Replied · in Triage" rows and the unmatched count), the Settings
Instantly card's unmatched count, and the Role overview's Submissions card.

```
Page title + description                          (standard page frame)
Tab bar      Interested · Not interested · Other · Unmatched    controls right
Workspace    ┌ list (about 23rem, scrolls) ┬ thread pane (flexible, scrolls) ┐
             │ group header (sticky)       │ header + label control            │
             │ rows …                      │ message history                   │
             │                             │ banners (at most two)             │
             │                             │ composer (inline, when open)      │
             └─────────────────────────────┴ action row (pinned)              ┘
```

Layout: on desktop the workspace fills the page under the tab bar — it is not
a rounded card floating in a padded page — with a fixed-width left list (about
23rem), a divider, and a flexible right thread pane; both panes scroll
independently and the page never scrolls sideways. At 768px and below
the two panes stack: the list becomes the whole card, opening a row navigates
into the thread with a back control at the top. There is no draggable
splitter.

---

## Sample data

One consistent story for every mockup. Two Companies, three Roles, one
signed-in CPL called Hayk. The sender identities come from each Role's
mailboxes.

| Candidate                                 | Company · Role              | Tab            | State to draw                                                                                                                     |
| ----------------------------------------- | --------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Dana Fox, SDR II at Plaid                 | Warp · Sr SDR               | Interested     | Unread, the default open thread. Asked about comp and remote, wants to talk this week. Sender: Sarah Chen, sarah@warpcareers.com. |
| Marcus Webb, AE at Gusto                  | Warp · Sr SDR               | Interested     | Unread, reopened: was Declined two weeks ago ("too senior"), wrote again today asking if anything changed.                        |
| Priya Shah, SDR at Ramp                   | Warp · Founding AE          | Interested     | Closed, Submitted, awaiting client delivery. Visible only with Show closed.                                                       |
| Ken Ito, ML Engineer at Scale             | Nimbus Health · ML Engineer | Other          | Unread. Body not yet available (webhook arrived, poll has not). No label.                                                         |
| Lena Ortiz, Staff MLE at Anthropic        | Nimbus Health · ML Engineer | Not interested | Unread. "Happy where I am, thanks." Classifier rationale shown.                                                                   |
| Tom Reyes, AE at Brex                     | Warp · Sr SDR               | Not interested | Closed, Not interested, provider stop still being confirmed.                                                                      |
| "J. Patel" from jpatel.personal@gmail.com | Warp · Sr SDR (by mailbox)  | Unmatched      | Email Instantly could not attach to any lead. Subject "Re: Founding sales at Warp".                                               |
| Amira Haddad, SDR at Deel                 | Warp · Sr SDR               | Other          | Read. Replied from a different address than the one written to; tagged "alternate address".                                       |

Counts for the default view (My roles, Hayk owns all three Roles): Interested 2
open, Not interested 1 open, Other 2 open, Unmatched 1. Badge: 5 (four unread
open threads — Dana, Marcus, Ken and Lena — plus one unmatched).

The default state, sketched:

```
[Interested · 2] [Not interested · 1] [Other · 2] | [Unmatched · 1]
                         My roles ▾ · All Companies ▾ · Search · ☐ Show closed
┌ WARP · SR SDR ─────────────┬──────────────────────────────────────────────┐
│ ● Dana Fox              2h │ Dana Fox   SDR II at Plaid · Warp, Sr SDR    │
│   Thanks Sarah, this sound…│ [Email]                    Label: Interested ▾│
│ ● Marcus Webb           5h │                                              │
│   Reopened                 │ Sarah Chen · sarah@warpcareers.com · 2 Sep · │
│   Hi again, has anything…  │ Step 1 of 3                                  │
│                            │   Hi Dana, I'm building out the founding …   │
│                            │          Dana Fox · 4 Sep, 11:02             │
│                            │          Thanks Sarah, this sounds interest… │
│                            │ ⓘ Labelled Interested by the assistant: asks │
│                            │   about comp and availability, wants to talk │
│                            │   this week.                                 │
│                            ├──────────────────────────────────────────────┤
│                            │ [Submit] [Decline] [Reply]   [Not interested]│
└────────────────────────────┴──────────────────────────────────────────────┘
```

---

## A · Tab bar and list controls

**Tabs.**

- Four tabs in this order: **Interested**, **Not interested**, **Other**,
  **Unmatched**. Each shows a count after a middle dot, for example
  **Interested · 2**. The count is open threads in that tab under the current
  My roles / All roles setting and filters; closed threads are never counted.
- A count of zero shows the tab with no number. Unmatched with zero shows no
  number.
- The active tab uses the product's underline style. The tab list scrolls
  horizontally inside its own container on narrow screens; the page never
  does.
- Unmatched is visually separated from the three label tabs by a small gap or
  divider, because it is a different kind of thing: not what the reply means,
  but that we do not yet know who sent it.
- Threads whose latest reply has no label yet (awaiting content,
  classification failed or not enabled) appear in **Other**, marked with their
  state pill (§B). They count toward Other. Unlabelled replies whose
  classification is not requested yet or is in progress stay out of the list,
  category counts and navigation badge until a label or recoverable failure is
  available. Existing labels and Unmatched remain visible (2026-09-22 amendment).

**Controls, right of the tabs.**

- **Scope switch**: a select with two options, **My roles** (default) and
  **All roles**. My roles means Roles whose assigned CPL is the signed-in
  Member. If the Member is assigned no Roles, the default is All roles and the
  switch still shows. The choice does not persist: My roles is the default
  on every entry, because per-Member state is a non-goal.
- **Company / Role filter**: a combobox listing Companies by name, each
  expandable to its Roles by name, within the current scope; no count sits
  beside a Company or a Role. Placeholder **All Companies**. Choosing
  a Company narrows to it; choosing a Role narrows further. The selected
  filter shows as a chip with a clear control. When the options could not be
  loaded, the filter is still on and the chip says so: **Filtered (name
  unavailable)**, cleared by a control named **Clear this filter**. The chip
  never falls back to the field's own label, which reads as an unfilled
  placeholder.
- **Search**: an input with placeholder **Search by name or email**. Matches
  candidate name and any address seen on the thread. Searching does not change
  tabs; counts reflect the search.
- **Show closed**: a labelled checkbox **Show closed**. Off by default. When
  on, closed threads appear in their tab with a closed state pill and are still
  not counted.
- At 768px and below, the controls collapse into a single **Filter** button
  opening a sheet with the same four controls.

| Id  | State                 | Draw                                                                                                                     |
| --- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| TS1 | Default               | Interested tab active, My roles, no filter, no search, Show closed off, first unread thread in the first group selected. |
| TS2 | Filtered              | Company chip **Warp ✕** shown after the filter; counts drop to Warp only.                                                |
| TS3 | Searching, no results | Search "zhang" shows the list empty state **No threads match “zhang” in Interested.** with a **Clear search** link.      |
| TS4 | Show closed on        | Closed threads interleave by activity time with a closed pill; counts unchanged.                                         |

---

## B · The list and its rows

**Grouping and order.**

- Grouped by Company, then Role. The group header reads **Warp · Sr SDR** in
  the small uppercase label style, sticky within the list while its rows
  scroll.
- Groups are ordered by their most recent activity. Within a group: unread
  threads first, then read, each by most recent activity, newest first.
- A group with no threads in the current tab is not drawn.

**Anatomy of a row.**

A row is two lines, and every row is the same two lines, so the list scans.

- Line 1, left: candidate name, bold when unread, with a small filled dot
  before it when unread. Right: a relative time of the last message, for
  example **2h**, **Yesterday**, **4 Sep**. Times are computed against the
  server's "generated at", not the browser clock.
- Line 2: the state badge from the table below, when there is one, then a
  one-line snippet of the latest message, truncated with an ellipsis. The
  badge sits **in front of** the snippet on the same line — never on a third
  line of its own, which reads as a column of loose chips down the list. Never
  more than one badge; the table gives the priority when several would apply.
  For an outbound latest message the snippet is prefixed **You:** followed by
  a space.
- No channel pill on a row. V1 is email only, so a pill reading **Email** on
  every row carries no information; the channel is stated once, in the thread
  header (§C). It returns to the row the day a second channel can appear
  beside email.
- The whole row is one button, divided from the next by a hairline. The open
  thread's row is marked the one way the app marks a selected thing: the
  secondary fill, nothing else. Hover uses the ghost fill. Focus ring visible.

| Priority | Row badge                                                         | Tone                                      | Shown when                                                                                                                                                                                                                          |
| -------- | ----------------------------------------------------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1        | **Content not yet available**                                     | destructive                               | The latest inbound message's body has not arrived. Thread sits in Other.                                                                                                                                                            |
| 2        | **Needs a label**                                                 | warning                                   | Classification failed, timed out, or is not enabled. Thread sits in Other.                                                                                                                                                          |
| 3        | **Classifying…**                                                  | info                                      | Classification requested and not yet answered. Thread sits in Other until labelled.                                                                                                                                                 |
| 4        | **Unmatched**                                                     | warning                                   | Only in the Unmatched tab; every row there carries it.                                                                                                                                                                              |
| 5        | **Reopened**                                                      | info                                      | The thread was closed and a new inbound message arrived. Stays until a Member opens it.                                                                                                                                             |
| 6        | **Different address**                                             | info                                      | The latest reply came from an address other than the one we wrote to.                                                                                                                                                               |
| 7        | **Stopping at Instantly…**                                        | info                                      | Closed as Not interested while a suppression stop of the person's other live work at this Company is unconfirmed; shown in place of the closed pill meanwhile. A Not interested that stopped nothing shows the closed pill at once. |
| 8        | **Submitted** / **Declined** / **Not interested** / **Dismissed** | success / neutral / destructive / neutral | Closed threads and dismissed unmatched replies, visible only with Show closed on.                                                                                                                                                   |
| 9        | **Tagged: {tag}**                                                 | neutral                                   | An edge-case tag is set (§L) and nothing above applies, for example **Tagged: alternate address**.                                                                                                                                  |

| Id   | State                        | Draw                                                                                                                                                                                                                                           |
| ---- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TS5  | Unread row                   | Dana Fox: dot, bold name, snippet, no pill.                                                                                                                                                                                                    |
| TS6  | Reopened row                 | Marcus Webb: unread — dot and bold name — plus badge Reopened and the snippet of the new message. A reopened thread comes back unread and counts toward the sidebar badge, per requirements T21.                                               |
| TS7  | Awaiting content row         | Ken Ito in Other: pill Content not yet available, snippet **Message content not yet available** in muted style instead of text.                                                                                                                |
| TS8  | Needs a label row            | Same as TS7 but pill Needs a label and the real snippet.                                                                                                                                                                                       |
| TS9  | Unmatched row                | Name is the display name Instantly saw, in quotes if it looks like a fragment, else the address: **“J. Patel”**; second line is the subject **Re: Founding sales at Warp**; right side shows the receiving mailbox **to sarah@** and the time. |
| TS10 | Closed rows (Show closed on) | Priya Shah with Submitted; Tom Reyes with Stopping at Instantly…; a declined example with Declined.                                                                                                                                            |
| TS11 | Many rows                    | Draw one group with twelve rows to show the list scrolling with the sticky group header. The list loads fifty rows at a time with a **Show more** button at the bottom.                                                                        |

---

## C · Thread header and label control

- Line 1: candidate name as the pane heading (section title style). Beside it
  the channel pill **Email**. A thread with no candidate name reads **Unknown
  sender**, the same words its list row uses for that state.
- Line 2, muted: current title and company from their profile, a middle dot,
  then the Role: **SDR II at Plaid · Warp, Sr SDR**. The Role part is plain
  text, not a link: every Role route still draws fixture people and counts
  beside the Role's real identity, so a link from a real thread would show
  invented candidates under this Role's name. It becomes a link to that Role's
  Candidates tab once that tab reads only persisted truth.
- Right side: the label control. A select labelled **Label** with the three
  options **Interested**, **Not interested**, **Other**. The current value
  shows the source in its description: **Set by the assistant** or **Set by
  Hayk · 4 Sep**. Unmatched is not an option and the control is absent in the
  Unmatched tab.
- Changing the label applies at once: the row moves to the other tab, the
  selected thread stays open, a small inline confirmation appears under the
  control: **Moved to Not interested.** followed by an optional single-line
  input **Add a note (optional)** with a **Save note** link. The relabel is
  already recorded when that confirmation appears; Save note is a separate
  follow-up that attaches the note to the relabel just made and changes
  nothing else. The note is not required and the input disappears when the
  thread is next opened.
- When the label cannot be changed (thread awaiting content, or another Member
  changed it moments ago), the control is disabled and its description says
  why: **Waiting for the message content** or **Changed by Omar just now,
  reload to continue**.
- Top-right overflow menu (three dots) holds: **Add a tag** (§L), **Classify
  again** (only while the pill is Needs a label and no Member has set the
  label; a human label is final), **Open candidate**.

| Id   | State                  | Draw                                                                  |
| ---- | ---------------------- | --------------------------------------------------------------------- |
| TS12 | Header, AI label       | Label select shows Interested, description Set by the assistant.      |
| TS13 | Header, after relabel  | Confirmation line and optional note input visible.                    |
| TS14 | Header, label disabled | Select disabled with the reason text under it, reachable by keyboard. |

---

## D · Message history

- The history is an **email thread**, not a chat: full-width messages stacked
  oldest at the top, divided by hairlines, with the newest and the reply in
  view when the pane opens. No left-and-right alignment and no message
  bubbles; a mail client is what a CPL is reading, so it should look like one.
- Above the first message, the thread's subject and a count: **Founding sales
  at Warp** followed by muted **4 messages**.
- A message carries an avatar of the sender's initials, then the sender's name
  and address, the date on the right, and a muted second line naming the
  recipient — **to Dana Fox · Step 3 of 3** — then the words that went out.
- In a thread of more than two messages the earlier outbound steps collapse to
  one line each — sender, snippet, date — and the newest step and the reply
  stay open. Any collapsed message expands in place.
- Outbound sender line: **Sarah Chen · sarah@warpcareers.com · 2 Sep · Step 1
  of 3**. A follow-up reads **Step 2 of 3**. A manual reply sent from Triage
  reads **Sarah Chen · sarah@warpcareers.com · 5 Sep · Reply sent by Hayk**.
  The words are the exact words that went out, from stored history; never
  today's editor copy.
- Inbound sender line: **Dana Fox · 4 Sep, 11:02**. If the reply came from a
  different address than the one we wrote to, add an info pill **Different
  address** and show the address in the sender line.
- An inbound message whose body has not arrived shows, in place of text, a
  muted line **Message content not yet available. It usually arrives within a
  few minutes.**
- Between the last outbound step and the first reply, a muted centred divider
  reads **Sequence stopped on reply · 4 Sep**. If the person's other outreach
  at this Company was put on hold, a second line reads **Also waiting on
  Founding AE (replied here)**.
- A reply Instantly could not tie to this thread with certainty (a
  thread-identity conflict raised for an operator) shows a muted line at the
  top: **One message may belong to this conversation but could not be
  attached. Provena has been notified; there is nothing for you to do.**
- Stored sequence HTML is displayed as paragraphs, line breaks, lists and safe
  links. The server prepares the existing sanitized document model; the client
  renders React elements and never parses or injects markup. Stored message
  bodies remain unchanged for attribution. A refused historical body remains
  escaped text, and missing content keeps its existing placeholder. Inbound
  messages and human replies remain plain text (2026-09-22 correction). Paragraphs
  have visible separation in Triage, the sequence editor and its preview;
  explicit line breaks remain within paragraphs. Incoming normalization preserves
  blank lines instead of flattening them. Previously stored inbound text that
  lost blank lines is not reconstructed by guessing where paragraphs belonged.
- Long messages are shown in full; quoted history the candidate's mail client
  appended is collapsed behind **Show quoted text**. Quoted text is the tail
  of a body from the first line reading "On … wrote:" or from the first run
  of lines prefixed with ">"; the rule lives in the domain package and the
  screen collapses exactly what it returns.

| Id   | State                                                     | Draw                                                                      |
| ---- | --------------------------------------------------------- | ------------------------------------------------------------------------- |
| TS15 | Full thread                                               | Three outbound steps, one reply, divider between.                         |
| TS16 | Thread with a Triage reply and a second candidate message | Shows the "Reply sent by Hayk" sender line and a later candidate message. |
| TS17 | Body unavailable                                          | Ken Ito: one outbound step, then the placeholder message.                 |
| TS18 | Different address                                         | Amira Haddad: pill and address on the inbound sender line.                |

---

## E · In-thread banners

Banners sit between the message history and the action row. They carry state
and, sometimes, one inline action. They never replace the action row. At most
two banners show at once, in the order below. Two more banners belong to the
reply send and are numbered with the composer: TS57 and TS58 (§J).

| Id   | Tone    | Copy (verbatim)                                                                                                                                                                   | Inline action         | When                                                                                                                                                                                                                                                                                                                                                              |
| ---- | ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TS19 | Info    | **Labelled Interested by the assistant: asks about comp and availability, wants to talk this week.**                                                                              | none                  | Whenever the current label came from the AI. The sentence after the colon is the classifier's one-line rationale.                                                                                                                                                                                                                                                 |
| TS20 | Info    | **Classifying this reply…**                                                                                                                                                       | none                  | Classification requested, not answered.                                                                                                                                                                                                                                                                                                                           |
| TS21 | Warning | **Waiting for the message content. Classification will run when it arrives.**                                                                                                     | none                  | Body unavailable.                                                                                                                                                                                                                                                                                                                                                 |
| TS22 | Warning | **Could not label this reply: {reason}. You can set the label yourself.**                                                                                                         | **Try again**         | Classification failed. {reason} is one of: **the assistant is not configured**, **the assistant is out of credit**, **the assistant declined**, **it timed out**, **the answer was not usable**, **it stopped after several attempts**. Anything else has no reason to give, so it reads **Could not label this reply. You can set the label yourself.** instead. |
| TS23 | Info    | **Classification is not enabled in this environment. Set the label yourself.**                                                                                                    | none                  | Gate off.                                                                                                                                                                                                                                                                                                                                                         |
| TS24 | Info    | **Closed as Declined by Hayk on 22 Aug: too senior. Reopened because Marcus wrote again.**                                                                                        | none                  | Reopened thread, until handled again.                                                                                                                                                                                                                                                                                                                             |
| TS25 | Warning | **Closed as Not interested by Hayk on 4 Sep: happy where they are. Marcus is suppressed at Warp, so replies are off. Revoke the suppression on the Company page to write again.** | **Open Company page** | Reopened after Not interested.                                                                                                                                                                                                                                                                                                                                    |
| TS26 | Success | **Submitted by Hayk on 4 Sep · Awaiting client delivery.**                                                                                                                        | **View note**         | Closed as Submitted, or reopened after Submit.                                                                                                                                                                                                                                                                                                                    |
| TS27 | Info    | **Stopping at Instantly… We will confirm when the stop goes through.**                                                                                                            | none                  | After Not interested, only while a suppression stop of the person's other live work at this Company is unconfirmed. The replied enrollment is already terminal and takes no hold, so a Not interested with nothing left to stop never shows this banner.                                                                                                          |
| TS28 | Warning | **Instantly has not confirmed the stop after two checks. Provena has been notified; there is nothing for you to do.**                                                             | none                  | Such a stop still unconfirmed after two reconcile runs.                                                                                                                                                                                                                                                                                                           |
| TS29 | Warning | **Your reply may have been sent. We are checking with Instantly and will not send it twice.**                                                                                     | none                  | Reply send got an ambiguous answer.                                                                                                                                                                                                                                                                                                                               |
| TS30 | Info    | **Tagged: alternate address · Reply to amira.haddad.home@gmail.com by hand if you want to continue there.**                                                                       | **Change tag**        | An edge-case tag is set.                                                                                                                                                                                                                                                                                                                                          |

---

## F · The action row

- A footer bar pinned to the bottom of the thread pane on every tab. Four
  buttons, in this order and never reordered: **Submit** (primary),
  **Decline** (outline), **Reply** (outline), **Not interested** (destructive
  outline, placed last with extra gap so it never sits as an identical twin
  beside Decline).
- Right side, on wide screens only, a caption: **Labels are guesses. Buttons
  are decisions.**
- No keyboard shortcuts. Each button is a plain button with a visible focus
  ring.
- A disabled button keeps its reason reachable: the reason is in the button's
  accessible description and also shown as a muted line under the row, for
  example **Reply is off: this mailbox was retired.**

| Button         | Disabled when                                                                           | Reason line                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Submit         | A submission for this candidate is already awaiting delivery or pending with the client | **Submit is off: a submission is already with the client.**                                                                                                                                                                                                         |
| Submit         | Thread is unmatched                                                                     | Row absent; the Unmatched workspace has its own controls.                                                                                                                                                                                                           |
| Decline        | Thread already closed and not reopened                                                  | Row replaced by the closed outcome (TS35).                                                                                                                                                                                                                          |
| Reply          | Thread's mailbox retired or unusable                                                    | **Reply is off: this mailbox was retired.** / **…is not usable.**                                                                                                                                                                                                   |
| Reply          | Instantly disconnected                                                                  | **Reply is off: Instantly is not connected.**                                                                                                                                                                                                                       |
| Reply          | Reply sending is not enabled in this runtime                                            | **Reply is off: Provena cannot send replies yet. Reply from sarah@warpcareers.com by hand to answer them.** The address is the mailbox a send would have left from; when the thread resolves none, the line names **the mailbox this thread came through** instead. |
| Reply          | Person is suppressed at this Company                                                    | **Reply is off: this person is suppressed at Warp.**                                                                                                                                                                                                                |
| Reply          | A send is queued or awaiting confirmation (TS57, TS29)                                  | **Reply is off while we confirm the last one.**                                                                                                                                                                                                                     |
| Not interested | Person already suppressed                                                               | **Not interested is off: already suppressed at Warp.**                                                                                                                                                                                                              |
| All four       | Another Member changed this thread since it loaded                                      | **Changed by Omar just now. Reload to continue.** with a **Reload** link.                                                                                                                                                                                           |
| All four       | The thread's state is not one the screen recognises (TS56)                              | **Decisions are off until this thread's state is known.**                                                                                                                                                                                                           |

| Id   | State                                  | Draw                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---- | -------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TS31 | Action row, all enabled                | The four buttons and the caption.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| TS32 | Action row, Reply disabled with reason | Reply disabled, its reason line beneath the row.                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| TS33 | Action row, conflict                   | All four disabled, reload line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| TS34 | Pending, where the press resolves      | The pressed control shows a spinner and its pending label (**Submitting…**, **Declining…**, **Closing and suppressing…**, **Sending…**). Submit, Decline and Not interested resolve inside their dialog, so the pending label is on that dialog's confirm button and its Cancel is disabled meanwhile; only Reply's **Sending…** is in the composer, and only until the server accepts the intent, after which the composer collapses into TS57. The action row itself is disabled behind the dialog. |
| TS35 | Closed thread footer                   | The row is replaced by one line with the outcome pill and text: **Declined by Hayk · 22 Aug · too senior; strong AE profile but the Role needs an SDR**. Nothing clickable except **View reasons** when the free text is long. Submitted reads **Submitted by Hayk · 4 Sep · awaiting client delivery**; Not interested reads **Not interested · Hayk · 4 Sep · happy where they are**.                                                                                                               |

---

## G · Decline dialog

- Title **Decline Dana Fox for Sr SDR**. Description **A good reply, but not
  for this Role. Dana stays contactable for other Roles at Warp. Say why so
  the next person sees it.**
- A group labelled **Reason** with checkboxes, at most one column on narrow
  screens, two on wide. Standard six first: **Too senior**, **Too junior**,
  **Wrong domain or industry**, **Location does not work**, **Comp
  expectations too far apart**, **Not a fit for this Role**. Then a sub-label
  **From the Role Brain** followed by that Role's anti-patterns as further
  checkboxes (draw three: **Already been an AE**, **Agency background only**,
  **Less than one year in seat**). If the Role Brain has no anti-patterns, the
  sub-label and its group are absent.
- A text area labelled **Anything else**, placeholder **Optional if you picked
  a reason above**, limit 2000 characters with a live count.
- Footer: **Cancel**, **Decline** (primary). Decline is disabled until at
  least one checkbox or some text; the description under it reads **Pick a
  reason or write one.**
- On confirm the dialog closes only when the server answers. A refusal keeps
  the dialog open with the typed text intact and an inline error, for example
  **Omar changed this thread since you opened it. Reload to continue.**
- After success the thread shows TS35 and the row moves out of the open list
  (unless Show closed is on).

| Id   | State                                     |
| ---- | ----------------------------------------- |
| TS36 | Decline dialog, empty                     |
| TS37 | Decline dialog, two chips and text, ready |

---

## H · Not interested dialog

- Title **Close as not interested**. Description, in warning tone: **Lena said
  no. This closes the thread and suppresses Lena across every Nimbus Health
  Role. Record what they said, in their words.**
- Checkbox group labelled **What they said**: **Comp too low**, **Happy where
  they are**, **Not looking**, **Wrong location**, **Wrong seniority**, **Bad
  timing**.
- Text area labelled **In their words**, placeholder **Quote or paraphrase
  what they said**, 2000 characters.
- A muted line: **Sending to Lena stops now at Nimbus Health. Instantly will
  confirm the stop shortly.**
- Footer: **Cancel**, **Close and suppress** (destructive). Disabled until a
  chip or text.
- Same refusal behaviour as Decline. After success the thread closes as Not
  interested. The pending-stop states — the TS27 banner and the row pill
  Stopping at Instantly… — appear only while the suppression still has outreach
  to stop. This thread's own enrollment already ended when the candidate
  replied, so it takes no suppression hold; a pending stop comes from the
  person's other live work at the Company. With nothing left to stop, the
  thread reads Not interested straight away.
- The dialog must look clearly different from Decline: different title tone,
  destructive primary, the suppression sentence present. They are never laid
  out as twins.

| Id   | State                 |
| ---- | --------------------- |
| TS38 | Not interested dialog |

---

## I · Submit composer

A dialog on desktop, a full-screen sheet at 768px and below. The sheet keeps
the dialog's title and description, a close control at the top, and the two
footer buttons at full width.

- Title **Submit Dana Fox to Warp**. Description **Two or three sentences the
  hiring manager will read. The full email thread and Dana's LinkedIn go with
  it. Contact details are held back until the client approves the intro.**
- **Note**: a text area labelled **Submit note**, prefilled with the AI draft
  when it has arrived. While drafting, the area is read-only with a subtle
  shimmer and the placeholder **Drafting from Dana's profile and reply…**; the
  CPL can press **Write it myself** to make it editable and empty at any time.
- **Grounded line** under the note, success tone, shown only for an AI draft:
  **Grounded in: profile, reply**, each source a small pill; hovering or
  focusing a pill shows nothing extra, it is a statement not a control.
- **Regenerate**: a link-style button **Regenerate** that opens a small inline
  panel (not a second dialog) with: checkbox group **What was wrong**
  (**Inaccurate**, **Too generic**, **Wrong emphasis**, **Misses what they
  said**, **Too long**), text area **Anything else**, text area **What you
  want instead (optional)**, buttons **Cancel** and **Regenerate** (disabled
  until a chip or text in "what was wrong"). The current note is kept as the
  CPL's text if they had edited it; regeneration replaces only an unedited
  draft.
- **Draft failed**: in place of the grounded line, a warning line **Could not
  draft the note: {reason}. Write it yourself or try again.** with a **Try
  again** link. {reason} uses the same six phrases as TS22; anything else
  reads **Could not draft the note. Write it yourself or try again.** A draft the
  grounding check refused reads **Could not draft the note: the draft made a
  claim the profile and reply do not support.** With no stored profile nothing
  is asked for at all, so the line is its own sentence and offers no Try again:
  **Could not draft the note: there is no stored profile to ground it in. Write
  it yourself.**
- **What goes with it**: a collapsed section **Included with this submission**
  listing: **Email thread · 4 messages** (expands to the transcript preview
  with contact details struck through and marked **held back until intro
  approval**), **LinkedIn · linkedin.com/in/danafox** — or **No LinkedIn on
  file** when the profile has none; Submit proceeds either way — and if the
  Role has client review off: **Client review is off for this Role: this will be
  introduced without a client decision.**
- Footer: **Cancel**, **Submit** (primary; the label is **Submit** because
  nothing is sent to Slack yet). Disabled while the note is empty or drafting;
  while drafting, the muted line under it reads **Submit turns on when the
  note is ready.** Otherwise, under the button, muted: **This is recorded now, and delivered to the
  client's Slack once that connection is set up.**
- After success: dialog closes, thread shows TS26 and TS35 with Submitted, row
  leaves the open list. The Role overview's Submissions card gains a row.

| Id   | State                                                                     |
| ---- | ------------------------------------------------------------------------- |
| TS39 | Submit, drafting: Submit off, **Submit turns on when the note is ready.** |
| TS40 | Submit, draft ready with grounded line and included items expanded        |
| TS41 | Submit, regenerate panel open                                             |
| TS42 | Submit, draft failed                                                      |

---

## J · Reply composer

Inline, expanding below the message history and above the action row; the
action row stays visible.

- Header line: **Reply as Sarah Chen · sarah@warpcareers.com** with a muted
  **Sender cannot be changed**. Subject is fixed and shown muted: **Re:
  Founding sales at Warp**.
- A plain text area labelled **Your reply**. On open it is read-only with
  shimmer and placeholder **Drafting a reply…** until the suggestion arrives,
  then editable and prefilled; a small info pill **Assistant draft** sits
  above it until the CPL edits, then disappears. **Write it myself** clears
  and unlocks immediately.
- Under the text area, muted: **Signs off as Sarah Chen, Head of Talent @
  Warp.** The closing is composed by Provena and is not part of the editable
  text.
- **Regenerate** opens the same inline panel as the submit note, with chips
  **Inaccurate**, **Wrong tone**, **Too long**, **Does not answer their
  question**, **Wrong emphasis**.
- Draft failed: warning line as in the submit composer, same six reasons,
  and **Could not draft the reply. Write it yourself or try again.** for
  anything else; composer stays usable by hand.
- Footer: **Discard**, **Send reply** (primary). Send disabled while empty or
  drafting. Before sending, the muted line under the button reads **This does
  not restart the sequence. Suppression is checked again before this goes
  out.** Both sentences describe the press, so they sit here rather than in
  the caption about the composed closing.
- Pressing Send queues the send; nothing has gone out when the server
  answers. The composer collapses and the thread shows an info banner
  **Sending your reply…** with Reply off and its reason line **Reply is off
  while we confirm the last one.** (TS57). The worker sends and confirms.
- Once the send is confirmed the banner clears, the message appears in the
  history with the "Reply sent by Hayk" sender line, Reply turns back on, and
  the thread stays open in its tab.
- If the worker refuses or fails the send — the person turned out to be
  suppressed at send time, the mailbox was unusable, the provider said no —
  a warning banner reads **Your reply was not sent: {reason}. Your text is
  kept below.** and the composer reopens holding the text (TS58). For
  suppression, {reason} is **Dana is suppressed at Warp**. On a thread the CPL
  closed while the send waited, {reason} is **you closed the thread before it
  went out** and the line drops its second sentence -- a closed thread draws no
  composer, so there is no kept text to reopen.
- Ambiguous provider answer: the TS57 banner is replaced by TS29, the
  composer stays collapsed and Reply stays off with the same reason line
  until the next reconcile settles it.
- A candidate message arriving while the composer is open shows a small line
  above the text area **Dana wrote again while you were typing. Read it before
  sending.** Send stays enabled.

| Id   | State                                                                       |
| ---- | --------------------------------------------------------------------------- |
| TS43 | Reply composer, draft ready                                                 |
| TS44 | Reply composer, ambiguous after send                                        |
| TS57 | Reply queued: composer collapsed, banner **Sending your reply…**, Reply off |
| TS58 | Reply refused or failed: warning banner, composer reopened with the text    |

---

## K · Unmatched workspace

The thread pane in the Unmatched tab has its own header and footer; the
message history and banners are the same components.

- Header: **“J. Patel” · jpatel.personal@gmail.com**, then muted **Replied to
  sarah@warpcareers.com · Warp, Sr SDR · 6 Sep**. A warning pill
  **Unmatched**. No label control.
- A warning banner: **Instantly could not tie this reply to anyone we wrote
  to. Link it to the right candidate, or mark it as not a candidate.**
- Message history shows the reply (and the subject as its first line). We
  cannot show the outbound step because we do not know which thread it
  answers.
- **Link card** titled **Link to a candidate**, description **Searching
  published candidates on Sr SDR at Warp.** A search input with placeholder
  **Search by name or email**, results as rows: name, current title, the
  address we wrote to, and a **Link** button per row. Empty results: **No
  published candidate on this Role matches “patel”.** Rows whose address
  exactly matches the sender's address are listed first with a pill **Same
  address**.
- Pressing Link opens a small confirm: **Link this reply to Jay Patel?**
  **Jay's sequence will be marked replied and stopped, the reply will be
  labelled, and this address is kept as evidence. This cannot be undone.**
  Buttons **Cancel**, **Link**.
- After linking, the thread leaves Unmatched, appears in Other with
  Classifying…, then in its labelled tab. A success toast is not available in
  this app; instead the pane shows a one-line confirmation **Linked to Jay
  Patel. Now classifying.** with a link **Open thread**.
- Footer: a single outline button **Not a candidate**, opening a small dialog
  titled **Not a candidate**, with no description, a text area **Why
  (optional)** and buttons **Cancel**, **Dismiss**. Dismissed replies are
  closed with pill **Dismissed** and visible under Show closed.
- Until linking and dismissal ship (phase 2), the workspace draws the link
  card and the Not a candidate button disabled, with a muted line under the
  link card: **Linking is not available yet.** (TS59). The header, the banner
  and the message history are unchanged.

| Id   | State                                                                        |
| ---- | ---------------------------------------------------------------------------- |
| TS45 | Unmatched thread with link card, results shown                               |
| TS46 | Link confirm                                                                 |
| TS47 | Not a candidate dialog                                                       |
| TS59 | Unmatched, linking not yet available: link card and Not a candidate disabled |

---

## L · Edge-case tag

- From the header overflow menu, **Add a tag** opens a small popover with
  radio options: **Alternate address**, **Referral**, **Third party replied**,
  **Machine reply**, **Other**; a text input **Detail (optional)**; buttons
  **Cancel**, **Save tag**.
- Alternate address shows an extra input **Address they gave**, prefilled when
  the reply came from a different address.
- A saved tag shows the TS30 banner and, in the list, the **Tagged: {tag}**
  row badge — only when no higher-priority badge from the §B table applies,
  since a row carries one badge at most.
- Tags never change the label, the tab, or sending. They are a log.

| Id   | State                                   |
| ---- | --------------------------------------- |
| TS48 | Tag popover, Alternate address selected |

---

## M · Empty, loading and unavailable states

The list and the thread are independent reads. One can fail while the other
works. Draw each.

| Id   | State              | Draw                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---- | ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| TS49 | Tab empty          | List pane centred: **Nothing in Interested.** then muted **Replies the assistant labels Interested land here.** Per tab: Not interested **Nothing in Not interested.**; Other **Nothing in Other.** / **Replies that need a human read or help getting a label land here.**; Unmatched **Nothing to match.** / **Email replies Instantly could not tie to a candidate land here.** Thread pane shows **Select a thread** muted, centred. |
| TS50 | Whole inbox empty  | All tabs zero: **No replies yet.** / **When a candidate replies to a sequence, the thread appears here.**                                                                                                                                                                                                                                                                                                                                |
| TS51 | Loading            | Skeleton rows in the list (six), skeleton lines in the thread; the tab bar shows tabs without counts. Marked busy for screen readers.                                                                                                                                                                                                                                                                                                    |
| TS52 | List unavailable   | Warning alert in the list pane: **The reply list could not be loaded.** with **Try again**. Tabs show no counts. Thread pane, if a thread was open by link, still loads independently.                                                                                                                                                                                                                                                   |
| TS53 | Thread unavailable | Warning alert in the thread pane: **This thread could not be loaded.** with **Try again**. List unaffected.                                                                                                                                                                                                                                                                                                                              |
| TS54 | Thread not found   | Deep link to a thread that does not exist or the Member cannot see: **That thread does not exist, or it is not one you can see.** with **Back to Triage**.                                                                                                                                                                                                                                                                               |
| TS55 | Counts unavailable | If only the counts read fails, tabs show names without numbers and the badge shows no number. Never a zero.                                                                                                                                                                                                                                                                                                                              |
| TS56 | Unknown state      | A thread in a state the screen does not recognise shows a neutral pill **Status unavailable** with the raw code in a muted monospace line. Never a guess. All four action-row buttons are off with the reason line **Decisions are off until this thread's state is known.**                                                                                                                                                             |

Refresh: the list and the open thread refresh every twenty seconds while the
tab is visible. While any dialog, sheet or composer is open, the list and the
counts pause, but the open thread's messages keep polling. A refresh never
moves the selected thread or steals focus; new rows appear above with the
unread dot, and a new message in the open thread appends at the bottom with a
subtle highlight — which is how the composer's **Dana wrote again while you
were typing. Read it before sending.** line (§J, flow R10) can fire.

---

## N · Elsewhere in the app

**Sidebar badge.**

- On the Triage item: a small count pill, primary fill, showing unread open
  threads plus unmatched replies, over the Member's My roles scope (All roles
  if they own none). Absent at zero. Absent, not zero, when the count cannot
  be read. It updates on navigation and, while the Member is on `/triage`,
  on that page's twenty-second refresh; the shell has no refresher of its
  own.
- Accessible name: **Triage, 5 unread**. In the sample story that is four
  unread open threads — Dana, Marcus reopened, Ken and Lena — plus the one
  unmatched reply.

**Outreach tab, Members card.**

- Header line, under the Publish summary, only when the count is above zero:
  **2 unmatched replies → Triage** as a link to the Unmatched tab filtered to
  this Role.
- A row whose person replied: status **Replied** · **in Triage** as a link to
  that exact thread, and the row's detail line says where the thread got to:
  **Reply recorded {date} UTC.** while it is open, then **Submitted {date} ·
  awaiting client delivery.** or **Declined {date} · {reason}.** once it
  closes (T29). The status badge itself never moves for those two — only Not
  interested changes it, and it does so through the existing Company
  suppression command, which blocks the membership and stops its enrollments
  with a suppression hold (T30). That detail line is Sending's to render, read
  from the Triage thread; Triage writes nothing into their projection.
- Until Triage is live, these keep their current "Triage unavailable" wording.

**Settings, Instantly card.**

- The existing **unmatched replies** line becomes a link to the Unmatched tab
  with All roles.

**Role overview, Submissions card.**

- Rows for submissions awaiting delivery: candidate name, **Awaiting client
  delivery** pill, submitted by and when, and a link back to the Triage
  thread.

**Candidates tab drawer.**

- Out of scope for this project, but when built its message history reads the
  same stored thread. Nothing to draw here.

---

## Keyboard, focus, landmarks, motion

- Landmarks: the list is a complementary region named **Reply list**; the
  thread is the main region named after the candidate; the action row is a
  contentinfo region named **Decisions**; the tab bar is a tablist.
- Tab order: tabs, list controls, rows, then thread header, label control,
  overflow, message history (focusable as a scroll region), banners' inline
  actions, action row.
- Arrow keys move between tabs. Rows are buttons: Enter opens. No other
  shortcuts.
- Opening a thread moves focus to the thread heading. Closing a dialog returns
  focus to the button that opened it. After a successful Decline or Not
  interested, focus moves to the next row in the list; if none, to the tab.
- Every pill has its text; colour is never the only signal. Contrast follows
  the product tokens in both themes.
- Relative times carry the absolute time in their accessible name.
- Motion: the only animations are the drafting shimmer and the new-message
  highlight. Both are disabled under reduced motion.
- Viewports to draw: 1440, 1024, 768 and 390 wide; 100% and 200% text size at 1440.

---

## Deliberately not screens

- **No LinkedIn channel, no HeyReach thread, no Copy reply button.** The
  channel pill only ever reads Email in V1.
- **No Auto-reply tab, no out-of-office requeue banner.**
- **No "Update address and resume" banner or button.** Alternate address is a
  tag with a hand-typed reply.
- **No Slack card preview, no "Approved by client" state, no intro-email
  composer.** Submitted stops at "Awaiting client delivery".
- **No bulk selection or bulk actions.** No drag to reorder. No per-Member
  read state. No keyboard shortcuts. No toasts (the app has none).
- **No sender picker on Reply.** No rich-text toolbar on Reply or the note;
  both are plain text.

---

## Screen decisions taken by this draft

Numbered so the product owner can accept or change each in one place. None is
settled by `requirements.md`; each has a stated reason above.

1. **Recoverable unlabelled threads live in Other.** Threads awaiting content,
   failed or not enabled sit in Other with a state pill. Unlabelled replies still
   waiting for intake or classification are hidden from lists/counts/badges;
   existing labels and Unmatched remain visible (product-owner amendment,
   2026-09-22).
2. **Unmatched is separated from the three label tabs by a gap or divider**,
   not a different colour.
3. **One state badge per row**, in front of the snippet, by the priority
   table in §B.
4. **Relabel confirmation and its optional note appear inline** under the
   label control, not in a dialog.
5. **The classifier's rationale is a banner sentence** starting "Labelled … by
   the assistant:", not a hover.
6. **Decline and Not interested are dialogs; Reply is inline; Submit is a
   dialog on desktop and a sheet on mobile.**
7. **Regenerate is an inline panel inside the composer**, not a second dialog.
8. **The Reply composer's closing line is composed by Provena** and shown
   muted, not editable.
9. **Closed threads replace the action row with an outcome line** rather than
   greying the buttons.
10. **At 768px and below the panes stack** and the list controls collapse
    into one Filter sheet.
11. **The Submit primary button reads "Submit"**, with the "recorded now,
    delivered later" line under it, rather than "Send to client Slack" while
    Slack is not connected.
12. **Unmatched dismissal is "Not a candidate"**, kept under Show closed as
    Dismissed.

## Flow states

The 59 states above are what the screen can look like. These are the journeys:
what a press does, step by step, including how each one fails. They are drawn
as whole screens on the mockup canvas, one page per flow, and are named here so
the architecture and the tests can point at the same step. A flow id is always
cited with the word "flow" — flow C1, flow R7 — because requirements rows,
architecture systems and audit items reuse the same letters.

| Ids    | Flow             | Steps                                                                                                                                                                                                                                                            |
| ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1–C6  | List controls    | Scope switch open · All roles · Company-or-Role combobox open · filtered to a Company · searching · Show closed                                                                                                                                                  |
| L1–L6  | Relabel and tags | Label select open · relabelled, with the inline confirmation and optional note · overflow menu open · Add a tag · tag saved · Classify again on a needs-a-label thread                                                                                           |
| R1–R11 | Reply            | Before · composer opens drafting · draft arrives · CPL edits · Regenerate asks what was wrong · regenerating · queued, Sending your reply… · confirmed, the reply in history · refused or failed, text kept · they wrote again mid-typing · provider answer lost |
| S1–S10 | Submit           | Dialog opens drafting · draft with its grounded line · included items expanded · Regenerate panel · Write it myself · grounding failure · Submitting… · refused on conflict · thread closed awaiting delivery · Submit off, one already sent                     |
| D1–D5  | Decline          | Dialog opens · reason given · Declining… · refused on conflict · closed with the reason, nobody suppressed                                                                                                                                                       |
| N1–N6  | Not interested   | Dialog opens · their words recorded · Closing and suppressing… · closed, stopping at the provider · provider confirms · still unconfirmed after two checks                                                                                                       |
| U1–U6  | Unmatched        | Unmatched reply · confirm who this is · Linking… · linked and classifying · Not a candidate · dismissed                                                                                                                                                          |

## Amendments from the mockup session

Drawing the screens found five things this document had wrong or unstated.
Each is already corrected above; they are listed together so a reader of an
earlier copy can see the delta.

1. **§D is an email thread, not chat bubbles.** The original left-and-right
   alignment with a card fill read as a chatbot. Replaced by full-width
   messages on hairlines with sender, address, date, recipient line, a subject
   and count above, and earlier steps collapsed to one line.
2. **§B rows are two lines and the state badge sits in front of the snippet.**
   A third line of its own turned the list into a column of loose chips.
3. **The per-row Email pill is gone** while email is the only channel.
4. **TS6: a reopened thread comes back unread**, which is what requirements
   T21 says; the earlier "read weight" contradicted it and would have kept the
   sidebar badge from counting a reply that arrived while the CPL was away.
5. **TS34: the pending label lives where the press resolves** — on the
   confirming dialog for Submit, Decline and Not interested; in the composer
   for Reply.

Two smaller fixes: the §C conflict string named a Member "Priya", which is
also a sample candidate's name and would read as her on screen (now "Omar");
and the workspace fills the page rather than floating as a rounded card.

The mockups also settle presentation the app already owns, so Triage matches
it rather than inventing: **Regenerate** is the Sequence card's `Redraft all`
control (small outline button, sparkles icon) with **Write it myself** beside
it; a failed draft is a warning `Alert` holding those two actions; empty states
use the `Empty` primitive; banner actions are small outline buttons; statuses
are `Badge` variants.

## Amendments from the audit (2026-09-16)

The cross-document audit of 2026-09-16 found places where this document, the
requirements and the architecture disagreed. The owner's decisions are applied
above; this list is the delta, so the mockup source can be rebuilt against it.

1. **Three new states.** TS57 "Reply queued", TS58 "Reply refused or failed"
   and TS59 "Unmatched, linking not yet available". The count is TS1–TS59.
2. **Reply send is asynchronous (§J, §F, flow R7–R9).** Send queues; the
   composer collapses behind **Sending your reply…** with Reply off; the
   worker confirms; a refused or failed send reopens the composer with the
   text under **Your reply was not sent: {reason}. Your text is kept below.**
   The §F table has the queued row and TS34's **Sending…** is momentary.
3. **§B badge table.** Pill 1 reads **Content not yet available**; the
   pending stop reads **Stopping at Instantly…** everywhere and sits above
   the closed pills; **Dismissed** joins the closed pills; **Tagged: {tag}** is
   the lowest priority, and §L points at it instead of a third row line.
4. **Conflict strings name the actor** in §F (**Changed by Omar just now.
   Reload to continue.**) and in the Decline and Not interested dialogs.
5. **§C.** Classify again is offered only while no Member has set the label;
   a human label is final. The optional note after a relabel is saved by a
   separate follow-up; the inline input is unchanged.
6. **§A.** Scope does not persist: My roles on every entry. The Company/Role
   combobox lists names only, without per-Role counts.
7. **§D.** Quoted text is the tail from the first "On … wrote:" line or run of
   ">" lines, by a domain rule.
8. **§I.** An eighth draft-failure line of its own, **Could not draft the note:
   there is no stored profile to ground it in. Write it yourself.**, with no
   Try again, because nothing in V1 produces a snapshot and a retry could never
   succeed; **No LinkedIn on file** when the profile has none, and Submit
   proceeds; the 390 sheet's chrome is stated.
9. **§K.** Phase 1 draws the link card and Not a candidate disabled with
   **Linking is not available yet.**; the dialog is titled **Not a candidate**.
10. **§M and §N.** While a dialog or composer is open the list and counts
    pause but the open thread keeps polling, so the "wrote again" line can
    fire. The sidebar badge updates on navigation and on the page's
    twenty-second refresh while on `/triage`.
11. **Sample data.** Marcus and Ken are unread; the badge is 5. TS30 uses
    Amira's alternate address.
12. **W1–W5 folded in verbatim**: TS39, TS56, TS47's title, the Submitted and
    Not interested closed footers, and the 390 Submit sheet.
13. **Wording.** Narrow is "at 768px and below"; flow ids are always cited
    with the word "flow"; the audit lists 52 choices.

Verified read-only against `origin/main` at `df7561e1` on 15 September 2026.
No code written; nothing in the repository changed by that verification. The
mockup session should treat this document and `requirements.md` as the
complete brief; the audit amendments above are what the mockup source is
rebuilt against.
