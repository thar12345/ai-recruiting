# Triage — requirements

| Field                    | Value                                                                                                                                                    |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Draft — reviewed with the product owner 2026-09-16; decisions T1–T35 accepted; audit reconciled`                                                        |
| Owner                    | Tharsihan                                                                                                                                                |
| Target                   | V1 — PRD §3.5 "Triage", email channel only                                                                                                               |
| Amends                   | V1-TRI-1, 2, 4, 5, 6, 7, 8, 9, 10, 11, 13, 14, 15, 22, 23, 24; clarifies V1-OUT-22 (Sending rev 4 wording stands); supersedes PRD §3.5 where they differ |
| Defers                   | V1-TRI-16, 17, 18, 19, 20, 21 (LinkedIn / HeyReach) to a later project; IDs are kept, not reused                                                         |
| Adds                     | V1-TRI-25…41                                                                                                                                             |
| Bakes in                 | Decisions T1–T35 (§0); `docs/plans/outreach/decisions.md` D3, D8/S4, S6, S7, M4, M7, A5; Sending V1-OUT-21, 82, 87, 96 and §4·F                          |
| Companions               | [`understanding.md`](./understanding.md) (evidence), [`screens.md`](./screens.md) (screen states), [`outreach-handoff.md`](./outreach-handoff.md)        |
| Verified repository base | `df7561e1acb37fc4549e746b0044e698f77855f1`                                                                                                               |
| Last verified            | `2026-09-15`                                                                                                                                             |

This document is the requirements input for the Triage slice. It defines
behaviour precisely enough that screens, an architecture and a delivery graph
can be written; it prescribes no SQL and no code. It names existing tables,
functions and events only as constraints on what a design must fit.
`understanding.md` is the evidence for every "today" claim below and is not
repeated here.

Some older documents still say "nothing sends" or describe a fixture Triage
screen. Both are stale: Sending records every inbound reply and stops the
sequence today, and the production `/triage` route renders an authenticated
"unavailable" screen. Nothing past that screen exists.

**Vocabulary.** A **thread** is one conversation between one candidate and one
Role. A **reply** is one inbound message on a thread. A **label** is what the
reply means (Interested, Not interested, Other) and is a guess until a person
confirms it. A **decision** is one of the four buttons. A **Member** is a
signed-in Provena operator, the CPL; the lowercase word "member" belongs to the
Outreach tab's campaign memberships and does not appear on Triage. "Paused" is
the campaign's word; a candidate-level hold is "Waiting".

---

## 0. Decisions this document bakes in

T1–T30 were taken with the product owner on 2026-09-15; T31–T35 on
2026-09-16, when the audit of the four documents was reconciled with him. This
document supersedes PRD §3.5 where they differ; the PRD carries amendment
pointers on V1-OUT-22, V1-TRI-13 and V1-TRI-24 only, and §3 below is the
amended text for every other ID.

| Id  | Decision                                                                                                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | The inbox unit is the thread (candidate × Role), not the reply. Label, unread, opened, handled and the action row are thread facts; a new inbound message reopens a handled thread.                                                                                                                                                                                                                                    |
| T2  | An AI label never suppresses. Only the Not interested button writes Company-wide suppression and the candidate-sourced reason.                                                                                                                                                                                                                                                                                         |
| T3  | Sending a manual email reply from Triage is in scope: Instantly's reply-to-email endpoint, from the thread's original mailbox, behind its own gate.                                                                                                                                                                                                                                                                    |
| T4  | Submit records the Submission and holds delivery. The candidacy stays `replied` until the future Slack slice posts the card and moves it to `submitted`.                                                                                                                                                                                                                                                               |
| T5  | Email only. No HeyReach or LinkedIn work in this project. The Unmatched tab stays because email replies arrive unmatched (Sending V1-OUT-96).                                                                                                                                                                                                                                                                          |
| T6  | "Use my other email and resume" (V1-TRI-13) is logged as an edge case, not automated.                                                                                                                                                                                                                                                                                                                                  |
| T7  | One Triage project, three phases: (1) inbox, classifier, relabel, with Unmatched replies visible but linking not yet available; (2) decisions, feedback, and Unmatched link and dismiss; (3) reply drafting and sending.                                                                                                                                                                                               |
| T8  | One shared queue: unread, opened and handled are shared thread facts with the acting Member recorded.                                                                                                                                                                                                                                                                                                                  |
| T9  | Classification is automatic; drafting is on demand (Reply and Submit each trigger one draft).                                                                                                                                                                                                                                                                                                                          |
| T10 | Unmatched linking searches the receiving mailbox's Role. Linking is audited, idempotent, keeps the observed address as evidence, moves the enrollment to replied through the cascade helper Sending extracts (architecture X1), then classifies.                                                                                                                                                                       |
| T11 | A reply whose body has not arrived is held unclassified and visible; classification runs when the body lands.                                                                                                                                                                                                                                                                                                          |
| T12 | Closed threads stay in their label tab, hidden by default behind "Show closed"; the outcome and reason replace the action row.                                                                                                                                                                                                                                                                                         |
| T13 | A reply goes out from the thread's original mailbox, no choice.                                                                                                                                                                                                                                                                                                                                                        |
| T14 | The sidebar carries a live unread badge.                                                                                                                                                                                                                                                                                                                                                                               |
| T15 | No Auto-reply tab or label: Interested, Not interested, Other, Unmatched only.                                                                                                                                                                                                                                                                                                                                         |
| T16 | Triage intake owns the candidacy `replied` transition, once per candidacy, as a system action. Sending's `record_reply` is not edited.                                                                                                                                                                                                                                                                                 |
| T17 | Three exact-`1` gates: `TRIAGE_INBOX_ENABLED` on the web app shows the inbox; `TRIAGE_CLASSIFIER_ENABLED` plus the OpenAI key runs the classifier; `TRIAGE_REPLY_SEND_ENABLED`, declared on both the web and workflows runtimes, allows reply sending on top of Instantly's own connection.                                                                                                                            |
| T18 | The inbox opens on "My roles" (the Role's assigned CPL), switchable to "All roles". A filter, not an authorization boundary.                                                                                                                                                                                                                                                                                           |
| T19 | Every regenerated draft first records what was wrong: chips and/or free text, optional "what I want instead", stored as a feedback event against the exact draft.                                                                                                                                                                                                                                                      |
| T20 | Submit snapshots the final note, the exact set of thread messages, and the candidate's LinkedIn URL. The client transcript withholds contact details until intro approval.                                                                                                                                                                                                                                             |
| T21 | A closed thread reopens when the candidate writes again, with the earlier outcome kept visible; suppression keeps Reply off; an in-flight submission keeps Submit off.                                                                                                                                                                                                                                                 |
| T22 | Decline chips: too senior, too junior, wrong domain or industry, location does not work, comp expectations too far apart, not a fit for this Role; plus the Role Brain's anti-patterns; plus free text.                                                                                                                                                                                                                |
| T23 | Edge-case tags for email: alternate address, referral, third party, machine reply, other. Referral, third party and machine reply are added; out-of-office and restart stay unused.                                                                                                                                                                                                                                    |
| T24 | A manual reply is allowed while a mailbox is health-halted or the campaign is paused, and does not count against the daily allowance. Blocked only for a retired or unusable mailbox, a disconnected provider, or a suppressed person.                                                                                                                                                                                 |
| T25 | Relabel is one click with an optional note afterwards. The note is its own follow-up command that annotates the Member's latest correction; the relabel itself takes no note.                                                                                                                                                                                                                                          |
| T26 | Pressing Reply opens the composer already drafting.                                                                                                                                                                                                                                                                                                                                                                    |
| T27 | List controls: Company or Role filter, search by name or email; sort by most recent activity, unread first.                                                                                                                                                                                                                                                                                                            |
| T28 | The classifier reads the whole thread with the latest reply marked, plus the Role title and Company name; no profile or Brain content; it returns a one-line rationale shown to the CPL.                                                                                                                                                                                                                               |
| T29 | A Triage outcome shows on the Outreach Members row as a detail line, not a new status: the badge stays **Replied** and the line reads **Submitted 4 Sep · awaiting client delivery.** or **Declined 4 Sep · too senior.** Sending owns that line and reads it from the Triage thread; Triage writes nothing into Sending's projection. Taken 2026-09-15 after the mockup review, and deliverable after Triage phase 2. |
| T30 | Only Not interested changes a Members **status**, and it does so through the existing Company suppression command: the membership becomes `blocked` and every active enrollment at that Company stops with a suppression hold. Submit, Decline, Reply, relabel and tags change no Sending state.                                                                                                                       |
| T31 | A human label is final. "Classify again" is offered only while no Member has set the label; a relabelled thread is never re-queried. Taken 2026-09-16 (audit 4): the correction is the record of where the classifier errs, and asking the machine again would invite it to overwrite the person.                                                                                                                      |
| T32 | While a dialog, sheet or composer is open, the list and counts pause but the open thread's message list keeps polling; a new message appends with a highlight and the composer warns before sending. Taken 2026-09-16 (audit 10): a CPL must not send a reply to a message the candidate has since followed up.                                                                                                        |
| T33 | Scope does not persist. Every entry opens on "My roles"; the switch to "All roles" lasts for the visit. Taken 2026-09-16 (audit 15): per-Member state is a non-goal (§6) and nothing stores it.                                                                                                                                                                                                                        |
| T34 | Phase 1 shows Unmatched replies with the link card and the Not-a-candidate button disabled and the line "Linking is not available yet."; link and dismiss ship in phase 2. Taken 2026-09-16 (audit 29): unmatched replies exist from the first day and must be visible before they can be acted on.                                                                                                                    |
| T35 | Submit proceeds without a LinkedIn URL. The Submission's LinkedIn URL is nullable, and the Included section and the future client card read "No LinkedIn on file". Taken 2026-09-16 (audit 34): a candidate imported without a profile URL must not be unsubmittable.                                                                                                                                                  |

---

## 1. What Triage is, in plain English

Everything before Triage gets a message _to_ a candidate. Triage is what
happens when the candidate writes _back_.

The reply's life, start to finish:

1. **The candidate replies.** Instantly stops the sequence natively and sends a
   webhook. In practice the webhook carries no body; the five-minute history
   poll sees the same reply and brings the text. Both routes collapse into one
   stored fact.
2. **Sending records the reply and stops what should stop.** In one
   transaction it writes the inbound message (plain text, or explicitly
   "content unavailable"), the reply row, the conversation, the observed
   sender address (flagged when it differs from the one written to), and a
   durable "classify this" handoff plus an IDs-only event. It marks the
   enrollment replied, completes the membership, cancels remaining steps,
   queues the provider stop, and puts the person's other outreach at the same
   Company on hold (Sending V1-OUT-21, 87; §4·F). A reply Instantly could not
   tie to any lead is stored unmatched, linked to the receiving mailbox and
   Role but to no candidate (V1-OUT-96). **This all exists today.**
3. **Triage accepts the reply.** A worker consumes the handoff, records that
   Triage owns it, moves the candidacy to Replied, and acknowledges the exact
   delivery. Cheap, idempotent, independent of the AI. _(V1-TRI-25, 26)_
4. **The reply is classified.** If the body is present and the switch is on,
   the AI labels it Interested, Not interested or Other and stores the
   prediction and a one-line rationale. A missing body waits, visibly.
   _(V1-TRI-2, 28, 29)_
5. **The thread appears in the inbox, unread,** under its Company and Role, in
   the tab matching its label; the sidebar badge increments; the Outreach
   tab's row becomes "Replied · in Triage" with a link. The channel is stated
   on the thread, not on every row, while email is the only one (`screens.md`
   §B). _(V1-TRI-3, 27, 37)_
6. **The CPL opens it** and reads the whole history: every email we sent (the
   exact words that went out, from stored history) and every reply. Opening
   marks it read and records who opened it, and changes nothing about
   sending. _(V1-TRI-5)_
7. **The CPL corrects the label if the AI got it wrong.** One control; the
   thread moves tab; the correction is stored. _(V1-TRI-4, 30)_
8. **The CPL decides: Submit, Decline, Reply or Not interested.** Every
   closing decision carries a required reason; every decision is one
   transaction. _(V1-TRI-6, 7, 22, 23, 32, 34)_
9. **The thread closes, or the conversation continues.** A closed thread keeps
   its label and shows how and why it closed. If the candidate writes again,
   it reopens. _(V1-TRI-31)_

The rule that runs through all of it: **labels are guesses, buttons are
decisions.** The AI sorts. Only a person closes, submits or suppresses.

**Two things Triage is not.** It is not Sending: it never restarts a sequence,
never resumes an enrollment and never clears a hold; the reply already stopped
everything before Triage saw it. And it is not the client approval step: Submit
records a Submission and holds it for delivery; the Slack card, the client's
Approve and Pass, and the intro email are later slices.

---

## 2. The objects, in plain words

**Thread.** One conversation between one candidate and one Role, recorded in
the precreated `app.conversations` (Company, Role, candidacy, campaign, channel,
provider thread id, status `open | closed | unmatched`). Sending creates it;
Triage owns its status from the moment of intake. A matched thread's status
stays `open` for the life of the thread; closure is carried by the Triage state
`handled` together with the close outcome, and `closed` is reserved and never
written by Triage. An unmatched thread has no Company, Role or candidacy until
a Member links it, and linking moves its status from `unmatched` to `open`.

**Reply.** One inbound message (`app.messages`, direction inbound, body as
plain text or `content_availability = 'unavailable'`) plus its Triage
projection (`app.replies`): match status (`matched | unmatched |
manually_matched`), the AI's predicted label, the current label, the Triage
status (`unread | open | handled`), who first opened and who handled it, the
close outcome (`submitted | declined | not_interested | dismissed`), a lock
version, and
`address_differs`. Sending writes the identity columns and `unread`; Triage
writes everything else.

**Thread label and state.** A thread's label is the current label of its
latest reply. Its state is derived: unread if its latest reply is unread; open
if opened and not handled; closed if handled with a close outcome; reopened if
a reply arrived after it was handled. Counts and tabs read the thread, never
the individual reply.

**Label history.** Append-only `app.reply_label_events`: the AI's prediction
(source `ai`, with the AI run) and every Member correction (source `member`,
with the Member). An optional note is attached afterwards to the Member's
latest correction by its own command, never by the relabel. A correction also
writes a `reply_label_correction` feedback event. This is the record of where the
classifier errs.

**Classification.** One AI run per reply attempt, pinned to the active
prompt version, with its named outcome. A failed attempt leaves the thread
labelled "needs a label" and retriable; it never deletes or hides the reply.

**Edge case.** A CPL-assigned type tag on a thread (`app.triage_edge_cases`):
`alternate_email`, `referral`, `third_party`, `machine_reply`, `other`, with
detail. A log, not a state: tags change no label, tab or sending. The log is
append-only; changing a tag appends a new entry, and the thread points at the
latest.

**Draft.** An AI-suggested or hand-written text in `app.message_drafts`, kind
`candidate_reply` or `submission_note`, with its grounding sources in
`app.message_draft_sources` and status `suggested → edited → approved → sent |
discarded`. A regeneration creates a new draft and a `draft_regenerate`
feedback event naming the complaint against the previous one.

**Submission.** One row in `app.submissions` per Submit: the final note, the
draft it came from, the Role Brain version, the review mode snapshotted from
the Role, and — new to this slice — the snapshot of thread message ids and the
LinkedIn URL that go with it. Its status after Submit is "awaiting client
delivery"; the Slack slice moves it on. One in-flight submission per candidacy.

**Feedback event.** The learning corpus. Triage writes four kinds:
`reply_label_correction` (Member), `triage_decline` (Member; CPL judgment),
`candidate_not_interested` (person actor; the candidate's own words), and
`draft_regenerate` (Member; the complaint against a draft). Keeping the sources apart is the point:
"too senior for this Role" and "the comp is below my band" teach opposite
lessons.

**Handoff.** Sending's durable record that a reply awaits Triage
(`app.reply_classification_handoffs` with its dispatch generations). Triage
accepts an exact generation; publisher success is not acceptance.

**Suppression.** The Company-wide list and its provider-stop cascade, owned by
Sending and the Company page. Not interested calls the existing Member-actor
command with reason `not_interested`; Triage adds no suppression path of its
own.

---

## 3. Requirements

Each requirement is a heading, a rule, then **What changed**, **Rationale**
and **Failure** as the sibling projects do. "Today" claims are evidenced in
`understanding.md`.

### V1-TRI-1 (amended) — every email reply flows into Triage

Every inbound email reply that Sending records — matched or unmatched, with or
without a body — reaches the Triage inbox through the durable handoff. No reply
is dropped, deduplicated away, or shown twice.

**What changed.** The PRD says "via Instantly webhooks". Today the body arrives
through the five-minute history poll, not the webhook, and both routes reduce
to one stored fact. Triage reads stored replies and never calls Instantly to
show a thread.

**Rationale.** The reply is the most expensive fact the machine produces. It
must survive every transport failure and must appear exactly once.

**Failure.** A reply Sending recorded that Triage has not yet accepted shows on
the Outreach tab as "Waiting for Triage"; nothing pretends it was read.

### V1-TRI-2 (amended) — three labels, no Auto-reply

Every reply with a body is labelled Interested, Not interested or Other by the
AI. There is no Auto-reply label and no out-of-office handling.

**What changed.** Confirms the PRD against the wireframe, which still draws a
fifth tab. The stored label enum is already the three values.

**Rationale.** We send to personal addresses, which do not send out-of-office
replies; the category would sit empty. A machine reply is labelled Other and
tagged by the CPL (V1-TRI-15).

**Failure.** A reply the AI cannot label shows "Needs a label" in Other with a
retry, and the CPL sets the label by hand (V1-TRI-29).

### V1-TRI-3 (unchanged) — grouped by Company, then Role

The list is grouped Company → Role, groups ordered by most recent activity,
rows within a group unread first then by most recent activity.

### V1-TRI-4 (amended) — a visible relabel control; one click; optional note

A select on the thread header with the three labels moves the thread to the
other tab at once, stores the correction in the label history with the
Member, and writes a `reply_label_correction` feedback event. An optional
one-line note can be added afterwards through a separate follow-up command
that annotates that correction; the relabel itself takes no note. Unmatched is
never an option.

**What changed.** The optional note (T25). The requirement that a correction
made by a person cannot be overwritten by a classification that finishes
later (V1-TRI-30), and that a human label is never re-queried (T31).

**Rationale.** Corrections are the record of where the classifier errs; friction
on the most frequent action would suppress them.

**Failure.** A relabel against a thread another Member changed since it loaded
is refused as a named conflict; nothing is overwritten.

### V1-TRI-5 (amended) — the full history, from stored words

Opening a thread shows every message in order: outbound steps with the mailbox
they left from, the step number and the exact words that went out, from stored
history; inbound replies with their time and, where it differs, the address
they came from; a manual reply sent from Triage attributed to the Member who
sent it.

**What changed.** "Full thread history" now names its source. Today's sequence
editor is never used to reconstruct what an earlier email said.

**Rationale.** The client and the CPL decide on what was actually said.

**Failure.** A message whose body has not arrived says so in place of text
(V1-TRI-28). A reply that may belong to the thread but could not be attached
with certainty is disclosed as such; it is never merged across owners.

### V1-TRI-6 (amended) — four decisions on every open thread

Submit, Decline, Reply and Not interested appear on every open thread on every
tab. Decline is _we_ said no: it closes quietly with a CPL-judgment reason and
suppresses nobody. Not interested is _they_ said no: it closes and suppresses
the person across the Company with their own reason. The two are visually
distinct and never rendered as an adjacent identical pair.

**What changed.** Adds the pending states both asynchronous decisions need: Not
interested reads "Stopping at Instantly…" until Instantly's read-back confirms
the stop, but only when the suppression had outreach left to stop — the replied
enrollment is already terminal, so the pending stop belongs to the person's
other live work at the Company (screens §H); Submit reads "Awaiting client
delivery" until the Slack slice posts. Adds the disabled reasons (screens §F).

**Rationale.** Suppression is the whole difference and the consequential
direction to get wrong.

**Failure.** A decision on a thread that changed since it loaded is refused by
name; the dialog keeps the typed text. A stop Instantly does not confirm within
two reconcile runs raises an operator task and stays visible on the thread.

### V1-TRI-7 (amended) — Reply sends from the thread's original mailbox

Reply opens a plain-text composer that sends an email in the existing thread
through Instantly, from the mailbox the candidate has been talking to. There is
no sender picker. The closing is composed by Provena from that mailbox's person
and is not part of the editable text.

**What changed.** "The Role's sending mailbox" becomes "the thread's original
mailbox" (T13). Sending is asynchronous: the send is queued and a worker
confirms it as a claimed provider effect with lost-response handling
(V1-TRI-34). It is allowed during health halts and campaign pauses
(V1-TRI-35).

**Rationale.** A candidate who replies to Sarah and is answered by Mike has
been shown the machinery.

**Failure.** Reply is disabled, with the reason shown, when the mailbox is
retired or unusable, Instantly is disconnected, reply sending is not enabled,
or the person is suppressed at the Company. A send the worker refuses or fails
keeps the CPL's text and says why (§4·F6).

### V1-TRI-8 (amended) — the assistant drafts a reply when Reply is pressed

Pressing Reply opens the composer already drafting; the suggestion fills in,
editable, and the CPL can type over it at any point. Regenerate asks what was
wrong first (V1-TRI-33). The same drafting rules as campaign copy apply: no
invented link, no compensation figure, no claim to know the person; a draft
that fails them is refused and the composer stays usable by hand.

**What changed.** On-demand, one call per Reply press (T9, T26). The LinkedIn
half of the original requirement is deferred with V1-TRI-20.

**Rationale.** Cost follows use; a draft nobody asked for goes stale as soon as
another message arrives.

**Failure.** Six named failure states plus "could not finish", each keeping
the composer writable (V1-TRI-29).

### V1-TRI-9 and V1-TRI-10 (amended) — the submit note, grounded in two sources

Pressing Submit drafts two or three client-facing sentences from exactly the
candidate's stored profile snapshot and their actual replies, and shows
"Grounded in: profile, reply". Every claim must trace to one of the two; a
draft that does not is refused, and the CPL writes by hand.

**What changed.** The reply source is the whole set of the candidate's messages
on the thread, not one message. Regenerate captures a complaint (V1-TRI-33).

**Rationale.** A hiring manager who spots an invented claim stops trusting
every card after it.

**Failure.** As V1-TRI-8. A refusal for grounding says so in its own words.

### V1-TRI-11 (amended) — Submit records, and holds delivery

Confirming the note creates one Submission with the final note, the draft it
came from, the snapshot of the thread's message ids, the candidate's LinkedIn
URL when one is on file (T35) and the Role's review mode; closes the thread as
submitted; and leaves the
Submission awaiting client delivery. The candidacy stays `replied`. Nothing is
posted anywhere.

The Outreach Members row keeps the status **Replied** and its detail line
becomes **Submitted {date} · awaiting client delivery.**, still linking to the
thread (T29). That line is Sending's to render, read from the Triage thread; it
lands as its own Sending-owned change after phase 2, and Triage writes nothing
into the Members projection.

**What changed.** The PRD's "posts the card to the client's Slack" is split:
recording now, delivery when the Slack slice lands (T4, T20).

**Rationale.** "Submitted" must mean the client has seen it. Recording early
and delivering later keeps the word honest and keeps the CPL's work.

**Failure.** A second Submit while one is in flight is refused; a Submit on a
thread that changed since it loaded is refused by name; a lost response is
safe to retry under the same idempotency key without creating a second
Submission.

### V1-TRI-13 (amended) — "use my other email" is logged, not automated

A candidate who asks to be written to at another address is tagged
`alternate_email` with the address as detail; the observed address is kept as
evidence; no contact method is created, nothing resumes, and the CPL replies by
hand if they want to continue.

**What changed.** The one-click "update address and resume" is deferred until
Sending defines a successor enrollment for a new address (Q12 in
`docs/plans/outreach/understanding/prd-screens-and-gaps.md`).

**Rationale.** Re-enrolling someone at a new address touches every sending
safety rule and has no provider path today. A faked "resumed" state is worse
than an honest tag.

**Failure.** None beyond the tag; the thread stays open with the action row.

### V1-TRI-14 and V1-TRI-15 (amended) — Other is a label, not a dead end; tags are a log

Other holds replies the AI could not place, replies relabelled into it, and
replies awaiting a label. It has the same thread view and the same action row.
A Member may tag a thread with one of `alternate_email`, `referral`,
`third_party`, `machine_reply`, `other` and a detail; every tag is logged with
the Member and time, and the log is append-only: changing a tag appends a new
entry and the thread points at the latest.

**What changed.** The tag set (T23). Tags are Member-assigned, never
AI-detected.

**Rationale.** The log of edge cases is what decides what V3 automates.

**Failure.** None; a tag can be changed, and the earlier tag stays in the log.

### V1-TRI-22 (amended) — Decline requires a CPL-judgment reason

The picker offers six standard chips (too senior, too junior, wrong domain or
industry, location does not work, comp expectations too far apart, not a fit
for this Role), then the Role Brain's anti-patterns as further chips, then free
text. At least one chip or non-blank text. It writes one `triage_decline`
feedback event with the Member as actor; the first chip becomes the reason
code and all chips are kept structured. The candidacy stays `replied`: declined
is a thread outcome, not a pipeline state. The Outreach Members row keeps the
status **Replied** and its detail line becomes **Declined {date} · {reason}.**
under the same Sending-owned change as T29.

**What changed.** The standard set is named here (T22) because the review
queue that was meant to define it is not built; the review queue adopts the
same set later.

**Rationale.** Two clicks at most, and a reason that reads as a targeting
correction, not as the candidate's opinion.

### V1-TRI-23 (amended) — Not interested requires the candidate's reason

Chips are the reasons people give (comp too low, happy where they are, not
looking, wrong location, wrong seniority, bad timing) plus free text "in their
words". It writes one `candidate_not_interested` feedback event with the
candidate (person) as actor, then calls the existing Member-actor suppression
command with reason `not_interested`, which stops every active enrollment of
the person at the Company and asks Instantly to stop the lead.

**What changed.** The pending state until provider read-back (Sending A5,
V1-OUT-82). The explicit rule that the AI label never triggers this
(V1-TRI-2, T2).

**Rationale.** The market telling the client something must never be averaged
with our own targeting errors.

**Failure.** The suppression row exists and the thread is closed even while
the provider stop is unconfirmed; the thread says so; an unconfirmed stop
raises an operator task.

### V1-TRI-24 (amended) — Unmatched holds email replies, grouped by the receiving mailbox's Role

A reply Instantly could not tie to any lead appears in the Unmatched tab under
the Role that owns the receiving mailbox, with the observed sender address,
subject, mailbox and time. A Member links it to one of that Role's published
candidates, or dismisses it as not a candidate.

**What changed.** The PRD's "only LinkedIn replies land here" is replaced:
email replies land here (Sending V1-OUT-96), and LinkedIn is deferred.
Linking is scoped to the Role, not the Company (T10).

**Rationale.** Instantly attaches a reply by the replying address, so a
candidate writing from another address arrives attached to nobody. Sending's
own rules forbid attributing across Roles without evidence.

**Failure.** A link whose target candidate is no longer published on that Role,
or whose reply was linked by someone else meanwhile, is refused by name.

### V1-TRI-25 (new) — durable intake and exact acknowledgement

Triage registers the consumer of `provena/reply.classify.requested.v1`. On
delivery it reloads ownership and content from the database (never from the
event), records that Triage owns the reply, and acknowledges the exact
`dispatchGeneration` it received. Acknowledgement means durable intake, not
completed classification. Intake is idempotent: a redelivered or recovered
generation converges without a second thread, label, event or transition.

**Rationale.** Sending's contract (V1-OUT-87) requires acceptance from the
consumer, and its acknowledgement accepts only an exact published generation.
Tying acceptance to the AI would lose replies whenever the model is down.

**Failure.** A generation the database refuses (stale, unknown) is logged and
the reply is retried on the next recovery; nothing is dropped.

### V1-TRI-26 (new) — the candidacy moves to Replied at intake

When Triage accepts a matched reply, or when a Member links an unmatched one,
the candidacy transitions to `replied` exactly once, through the single
pipeline transition command, with the reply message as source. The intake
transition is a system action; the manual link is a Member action. A second
reply on the same candidacy transitions nothing.

**Rationale.** The PRD's pipeline has a Replied stage and nothing writes it
today; `replied → submitted` is the only exit, so the whole downstream
pipeline is unreachable until this lands. Sending's reply command is under
QA and stays untouched (T16); this is recorded as a note to Sending.

**Failure.** An illegal transition (a candidacy already past Replied) is
recorded as already applied and the reply still lands in the inbox.

### V1-TRI-27 (new) — the thread is the unit; state is shared

Rows, counts, labels, unread, opened, handled and the action row apply to the
thread. Unread, opened and handled are shared facts with the acting Member and
time recorded; there is no per-Member read state. Opening a thread marks it
read and records the first opener. A new inbound message on a handled thread
reopens it as unread and keeps the earlier outcome visible.

### V1-TRI-28 (new) — a missing body waits, visibly

A reply whose body has not arrived is shown as "content not yet available",
carries no label, sits in Other with its own pill, and keeps the action row
enabled for a human decision. Classification runs once when the body arrives.
An empty body is never classified as if the candidate said nothing.

**Failure.** If the later body is refused by Sending as a mismatch (a Sending
verification, architecture X4), the thread stays in this state and an operator
task is visible; it is never silently dropped.

### V1-TRI-29 (new) — AI gates and named failure states

The classifier runs only when the OpenAI key is present and the Triage
classifier flag is exactly `1`; reply-draft and submit-note drafting share
that gate. Without it, intake still happens and threads read "Classification
is not enabled". Every AI failure is one of six named states — not configured,
out of credit, refused, timed out, invalid output, retries exhausted — or one
"could not finish"; each keeps the human path open and offers a retry.
"Classify again" is a Triage-owned job and does not spend Sending's handoff
recovery budget.

### V1-TRI-30 (new) — a human label wins

A classification that completes after a Member has set the label is recorded
in the label history and does not change the current label. Two Members
acting on one thread get a named conflict that says who acted first; nothing
is silently overwritten.

### V1-TRI-31 (new) — closed threads stay findable and reopen honestly

A closed thread keeps its label and is hidden from its tab unless "Show
closed" is on; its outcome, actor, time and reason replace the action row. A
new inbound message reopens it unread with that outcome kept in a banner.
After Not interested the person is suppressed, so Reply stays off until the
suppression is revoked on the Company page. After Submit, a second Submit is
off while one is in flight.

### V1-TRI-32 (new) — one submission in flight, and what goes with it

At most one Submission per candidacy may be awaiting delivery or pending with
the client. A Submission carries the note, the draft lineage, the exact thread
message ids at Submit time, the LinkedIn URL when one is on file (nullable;
"No LinkedIn on file" otherwise, T35) and the review mode. The
transcript delivered later carries every message in both directions with
sender name, time and body, and withholds the candidate's email address, phone
number and any contact detail they typed until the intro is approved.

### V1-TRI-33 (new) — every regeneration records what was wrong

Regenerating a suggested reply or a submit note requires a complaint first: for
a reply draft one of inaccurate, wrong tone, too long, does not answer their
question, wrong emphasis; for a note one of inaccurate, too generic, wrong
emphasis, misses what they said, too long; each with free text and an optional
"what I want instead". At least one chip or non-blank text. The complaint is
stored as a feedback event against the exact draft and is included in the
regeneration request. A hand-edited text is never replaced by a regeneration.

### V1-TRI-34 (new) — a reply send is a claimed provider effect

Send persists the intent first and returns; the thread shows the reply as
queued, with Reply off, until the worker confirms it. The worker re-checks
suppression for that person at that Company, then calls Instantly's
reply-to-email endpoint in the existing thread as a claimed effect reconciled
by thread, subject, body hash and time window; no marker is embedded in the
email. Success stores the outbound message on the thread attributed to the
Member. A send the worker refuses or fails keeps the CPL's text and says why
(§4·F6). A lost or ambiguous answer
shows "may have sent, checking", disables Reply on that thread, and is settled
by the next history reconcile; it is never resent blind. Sending a reply never
restarts the sequence, resumes an enrollment or clears a hold.

### V1-TRI-35 (new) — replies are not cold mail

A manual reply is allowed while the mailbox is halted for bounce or complaint
rate and while the Role's campaign is paused, and does not count against the
mailbox's daily allowance. It is blocked only when the mailbox is retired or
unusable, Instantly is disconnected, reply sending is not enabled, or the
person is suppressed.

### V1-TRI-36 (new) — linking and dismissing an unmatched reply

Linking is one transaction: the conversation and message gain their owner, the
observed address is kept as evidence, the enrollment moves to replied through
the cascade helper Sending extracts (architecture X1), which stops it and holds
the person's other outreach at the Company, the candidacy moves to Replied
(V1-TRI-26), and classification is requested. It is audited (Member, time,
reply, candidate) and idempotent. Dismissing marks the reply "not a candidate"
with an optional note and closes it with outcome `dismissed`; a dismissed reply
stays findable under Show closed. Both close the operator task Sending raised
for it. In phase 1 the tab shows the reply with both controls disabled and the
line "Linking is not available yet." (T34).

### V1-TRI-37 (new) — scope, filters, counts and the badge

The inbox opens on "My roles" (Roles whose assigned CPL is the signed-in
Member; All roles when they own none), switchable to "All roles" for the visit;
the choice is not persisted and every entry opens on My roles (T33). A Company or
Role filter and a search over candidate name and observed addresses narrow it.
Tab counts are open threads under the current scope and filters; closed
threads are never counted; zero renders nothing; an unavailable count renders
no number. The sidebar badge is unread open threads plus unmatched replies
under the Member's scope, refreshed on the app's existing cadence. Counts and
deep links survive reload and update while the page is open without moving
the selected thread or stealing focus.

### V1-TRI-38 (new) — concurrency

Every write carries the thread's version it was made against. A stale write is
refused as a named conflict that says who acted first; the dialog keeps the
typed text; nothing is overwritten. Idempotency keys are minted per attempt so
a lost response is safe to retry.

### V1-TRI-39 (new) — authorization and data scope

Any active Member may read and act on any thread; a revoked Member is blocked
on the next request. Every read and command is active-pair-checked and scoped
by Company through the thread's owner; an unmatched reply is scoped by the
receiving mailbox's Role and is never attributed across Companies. No reply
body, address or draft travels in an event, a log, a URL or a client error.

### V1-TRI-40 (new) — rollout, backfill and phases

Before the inbox is enabled, intake sweeps existing pending and failed
handoffs in bounded batches, accepting them under the same rules, so replies
recorded before Triage shipped are not lost to Sending's per-message backfill
cap. The three phases (T7) ship behind three exact-`1` gates in order:
`TRIAGE_INBOX_ENABLED` (web) shows the inbox and its Unmatched tab, with
linking disabled until phase 2 (T34), and `TRIAGE_CLASSIFIER_ENABLED` runs the
classifier; decisions, feedback and Unmatched link and dismiss; then
`TRIAGE_REPLY_SEND_ENABLED`, declared on both the web and workflows runtimes,
allows reply drafting and sending. Until phase 1 is enabled in an environment,
the Outreach tab keeps its "Triage unavailable" wording.

### V1-TRI-41 (new) — observability

Every AI attempt, decision, link, dismissal and send is audited with Member or
system actor, time and correlation id. Operator tasks are raised for an
unconfirmed provider stop, an ambiguous reply send that reconcile cannot
settle, a thread-binding conflict, and a handoff the database refuses; each
is visible on the thread it concerns, not only in an operator list.

### V1-OUT-22 (clarification) — the label never suppresses

Sending's amended V1-OUT-22 stands: the only stop signals are a reply and a
spam complaint. This document clarifies the Triage half: the AI label
"Not interested" sorts the thread and does nothing else; suppression is
written only by the Not interested button (V1-TRI-23). The PRD's "an
unsubscribe or 'not interested' suppresses … automatically" is amended to say
so.

### V1-TRI-16 to 21 (deferred) — LinkedIn and HeyReach

Read-only HeyReach sync, LinkedIn URL matching, the LinkedIn channel tag,
LinkedIn reply drafting and Copy reply are deferred to a later project. The
IDs are kept. Nothing in this document prevents them: the thread model is
channel-typed, the Unmatched tab already accepts a second channel, and the
drafting agent is one component.

---

## 4. Behaviour, without gaps

### A · Intake and acknowledgement

| Id  | Rule                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | The consumer of `provena/reply.classify.requested.v1` reloads the reply, its conversation and ownership from the database inside its sensitive step; the event carries identifiers only.                                                                       |
| A2  | Intake is one transaction: mark Triage ownership, set the thread open-for-triage state, transition the candidacy to `replied` if legal and not already applied (matched replies only), request classification, and acknowledge the exact `dispatchGeneration`. |
| A3  | Intake converges on redelivery: a second delivery of any generation for an already-accepted reply changes nothing and answers accepted.                                                                                                                        |
| A4  | A `stale_generation` or `not_found` from acknowledgement is recorded on the reply and left for the next recovery pass; the reply is still shown in the inbox if intake otherwise succeeded.                                                                    |
| A5  | Before the inbox is enabled, a bounded backfill accepts existing `pending` and `failed` handoffs in batches, oldest first, under the same rules; it never exceeds Sending's per-message backfill cap because it does not use it.                               |
| A6  | Intake never contacts a provider and never touches enrollments, holds, memberships or suppression.                                                                                                                                                             |

### B · Classification and labels

| Id  | Rule                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Classification is a separate fenced job per reply with its own lease, claim token and retry budget; it is requested at intake when the body is available and the gate is on, and again when a body arrives later.                                                                                         |
| B2  | Input is the whole thread in order with the latest reply marked, the Role title and the Company name. No profile, Brain, address or provider header is sent.                                                                                                                                              |
| B3  | Output is strict: one of the three labels and a one-line rationale. Output the schema rejects is invalid output; a refusal, timeout, credit or configuration failure is its own named state.                                                                                                              |
| B4  | The prediction is written to the reply, to the label history (source `ai`, AI run) and the rationale to the thread; the current label is set only if no Member has set one.                                                                                                                               |
| B5  | The thread's label is the current label of its latest reply. A new reply is classified on its own; its label becomes the thread's.                                                                                                                                                                        |
| B6  | Without the gate, intake still completes, the reply is recorded as not enabled and the thread reads "Classification is not enabled"; the Member sets the label. Once the gate is on, the reconcile sweep re-requests classification for those replies, fifty per run, skipping any a Member has labelled. |
| B7  | "Classify again" appends a new job for the same reply; it is available only while the reply has no current label from a Member. A human label is final (T31).                                                                                                                                             |

### C · Thread state, scope and counts

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Unread: latest reply unread. Open: opened and not handled. Closed: handled with a close outcome. Reopened: a reply arrived after handling; the earlier outcome is kept.                                                                                                                                                                                                                                                                                  |
| C2  | Opening writes first-opened Member and time once and marks the latest reply read; it changes nothing else.                                                                                                                                                                                                                                                                                                                                               |
| C3  | Tabs: Interested, Not interested, Other (including failed, not-enabled and awaiting-content threads), Unmatched. Unlabelled not-requested/requested classification is excluded from lists, tab counts and the navigation badge until settled; existing labels and Unmatched remain visible (2026-09-22 product-owner amendment). Counts are open threads under scope and filters; closed never counted; zero draws nothing; unavailable draws no number. |
| C4  | Scope "My roles" = Roles whose assigned CPL is the Member; "All roles" otherwise. Scope and filters are a projection, not authorization: any active Member may open any thread by link.                                                                                                                                                                                                                                                                  |
| C5  | Sort: groups by latest activity; within a group unread first, then latest activity, newest first. Lists page fifty at a time.                                                                                                                                                                                                                                                                                                                            |
| C6  | Badge = unread open threads + unmatched replies under the Member's scope; absent at zero and absent when unavailable.                                                                                                                                                                                                                                                                                                                                    |
| C7  | Refresh every twenty seconds while visible. While a dialog, sheet or composer is open the list and counts pause but the open thread's message list keeps polling; a new message appends with a highlight and the composer warns before sending (T32). A refresh never moves the selection or focus.                                                                                                                                                      |
| C8  | An unmatched reply's Role is the Role that owns the receiving mailbox; the Outreach tab's per-Role unmatched count and link are derived the same way.                                                                                                                                                                                                                                                                                                    |

### D · Decline and Not interested

| Id  | Rule                                                                                                                                                                                                                                                       |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Decline: one transaction writing the `triage_decline` feedback event (Member actor, first chip as reason code, all chips structured, free text), the reply handled with outcome `declined`, the thread closed. No suppression; no pipeline change.         |
| D2  | Not interested: one transaction writing the `candidate_not_interested` feedback event (person actor), the reply handled with outcome `not_interested`, the thread closed, then the existing Member-actor suppression command with reason `not_interested`. |
| D3  | The suppression command's cascade (stop intents, holds, provider stop) is Sending's; Triage reads its confirmation state back for the pending banner and never issues a provider call of its own here.                                                     |
| D4  | Both require at least one chip or non-blank text; both refuse a stale version by name and keep the typed text.                                                                                                                                             |
| D5  | The Decline chip set is the six standard reasons plus the Role Brain's current anti-pattern items; the Not interested set is the PRD's six.                                                                                                                |

### E · Submit

| Id  | Rule                                                                                                                                                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Pressing Submit requests one `submission_note` draft grounded in the profile snapshot and the candidate's replies on the thread; the draft records its sources.                                                                                                             |
| E2  | Confirm is one transaction: Submission (note, draft, Brain version, review mode, thread message snapshot, LinkedIn URL when on file, else null and shown as "No LinkedIn on file", T35) in awaiting-delivery status; reply handled with outcome `submitted`; thread closed. |
| E3  | One in-flight Submission per candidacy; a second is refused. The candidacy stays `replied`.                                                                                                                                                                                 |
| E4  | The Role overview's Submissions card lists awaiting-delivery submissions with a link to the thread.                                                                                                                                                                         |
| E5  | The transcript boundary for later delivery: full thread both directions; candidate email address, phone and typed contact details withheld until intro approval.                                                                                                            |

### F · Reply

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | Pressing Reply requests one `candidate_reply` draft; the composer is writable by hand at any time.                                                                                                                                                                                                                                                   |
| F2  | Send: persist intent with the draft lineage and the exact thread and return; the thread shows the reply as queued with Reply off. The worker re-checks suppression, claims the provider effect, calls Instantly's reply-to-email in the existing thread from the thread's mailbox, and confirms the send; on success it stores the outbound message. |
| F3  | Ambiguous answer: intent stays claimed, thread shows "may have sent, checking", Reply disabled on the thread, settled by the next history reconcile; never resent blind. The operator task is raised at ambiguity and closed when reconcile settles it.                                                                                              |
| F4  | Allowed under mailbox health halts and campaign pause; not counted against the allowance. Blocked for retired or unusable mailbox, disconnected provider, gate off, or suppressed person.                                                                                                                                                            |
| F5  | Sending a reply keeps the thread open and never restarts, resumes or clears anything.                                                                                                                                                                                                                                                                |
| F6  | A send the worker refuses (the person is suppressed) or fails: the thread says why, the CPL's text is kept and the composer reopens holding it; Reply is on again and nothing is resent blind.                                                                                                                                                       |

### G · Unmatched

| Id  | Rule                                                                                                                                                                                                                                                  |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | Search is over the receiving mailbox's Role's published candidates (email-eligible, enrolled or completed); candidates whose address equals the sender's are listed first.                                                                            |
| G2  | Link is one transaction as V1-TRI-36, stopping the enrollment through the cascade helper Sending extracts (architecture X1); it is refused by name if the reply was already linked or dismissed, or the candidate is no longer published on the Role. |
| G3  | Dismiss closes the reply as not a candidate with an optional note and outcome `dismissed`; it is reversible by an operator through the runbook.                                                                                                       |
| G4  | Both close the `manual_triage` operator task Sending raised for the reply.                                                                                                                                                                            |

### H · Late messages, multiple replies, addresses

| Id  | Rule                                                                                                                                                                  |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | A reply arriving after the thread was handled reopens it (C1); after a completed or stopped sequence it appears in history and never reactivates anything.            |
| H2  | Each reply is classified on its own; the thread label follows the latest.                                                                                             |
| H3  | A reply from a different address is shown with that address and a mark; no contact method is created; the tag `alternate_email` may be applied.                       |
| H4  | A thread-binding conflict Sending raised is disclosed on the thread as "a message may belong here but could not be attached"; threads are never merged across owners. |
| H5  | A reply from a suppressed person still lands and reopens the thread; Reply stays off until the suppression is revoked.                                                |

### I · AI failure states

| Id  | Rule                                                                                                                                                        |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | Named states: configuration unavailable, provider out of credit, refused, timed out, invalid output, retries exhausted; everything else "could not finish". |
| I2  | Every state is shown on the thread or in the composer with a retry, and keeps the human path open.                                                          |
| I3  | Every attempt is an AI run with its named outcome; a failed attempt never deletes, hides or relabels the reply.                                             |

### J · Observability and operator tasks

| Id  | Rule                                                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | Audit every decision, link, dismissal, relabel, regeneration and send with actor, time and correlation id.                                                                                                                 |
| J2  | Operator tasks: unconfirmed provider stop after two reconciles; ambiguous send, raised at ambiguity and closed when reconcile settles it; thread-binding conflict; refused acknowledgement. Each is visible on its thread. |
| J3  | Logs, events and step results carry identifiers only.                                                                                                                                                                      |

---

## 5. Contract with sibling projects

**Consumes from Sending.** The durable handoff and its event; the stored
inbound messages, replies, conversations and observed addresses; the
enrollment and membership effects of a reply (already applied); the
suppression command and its cascade; the stop read-back state for the pending
banner; the cascade helper Sending extracts from its reply command
(architecture X1), which linking an unmatched reply calls to stop the
enrollment and hold the person's other outreach.

**Requests of Sending.** (1) Note: Triage owns the candidacy `replied`
transition at intake (V1-TRI-26); Sending's reply command is not changed. (2)
Verify whether a later body arriving for a body-less reply is refused as a
mismatch, and if so define the path by which the body lands (architecture
X4).
(3) The Outreach tab's "unmatched replies" count and "Replied · in Triage" row
become links when phase 1 is enabled; the Role for an unmatched reply is
derived from the receiving mailbox (C8). (4) After Triage phase 2, the Members
row's detail line reads the thread's outcome (T29): **Submitted {date} ·
awaiting client delivery.** or **Declined {date} · {reason}.** That line is
Sending's projection to render from Triage's stored outcome; Triage writes
nothing into Sending's tables, and only Not interested changes a Members
status, through the existing suppression command (T30).

**Hands to the future Slack / client-approval slice.** A Submission in
awaiting-delivery status with its note, draft lineage, thread message snapshot,
LinkedIn URL and review mode; the transcript boundary (E5); the rule that only
that slice moves the candidacy to `submitted`.

**Hands to the Candidates tab drawer.** The stored thread it will read; nothing
to build here.

**Hands to the deferred LinkedIn project.** A channel-typed thread model, an
Unmatched tab that accepts a second channel, and one drafting agent.

---

## 6. Deliberately not in scope

- **HeyReach and LinkedIn** — sync, matching, channel tag, Copy reply
  (V1-TRI-16–21).
- **Slack** — posting the card, Approve and Pass, thread sync; the intro email
  (V1-SCH-2).
- **One-click "update address and resume"** (V1-TRI-13 original wording).
- **Auto-reply tab and out-of-office requeue** (cut by the PRD).
- **Per-Member read state, keyboard shortcuts, bulk actions, analytics.**
- **The Candidates tab drawer** and its message history.
- **Changing the candidate's pipeline beyond Replied.** `submitted` and later
  belong to the client-approval slice.
- **Any change to Sending's reply command, identity matching, holds or
  suppression cascade.**

---

## 7. Open items for the architecture

The five items this section once carried were settled with the owner on
2026-09-16 and are recorded in `architecture.md` §10. The one that remains a
verification rather than a decision, the late body after a body-less webhook
(V1-TRI-28, §4·H), is Sending's cross-lane request X4 in `architecture.md` §4.
