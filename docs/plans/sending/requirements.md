# Sending — requirements

| Field                    | Value                                                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| Status                   | `Final — requirements signed off by the product owner 2026-09-06 (revision 4; Instantly spike folded and complete)` |
| Spike evidence           | `docs/plans/outreach/instantly-spike-findings.md` — live observations 2026-09-06 against an operator-owned mailbox  |
| Owner                    | Tharsihan (Engineer B)                                                                                              |
| Target                   | V1 — PRD §3.4 "Publishing & sending", §3.2 V1-SRC-19/20, §3.5 V1-TRI-1 as the boundary only                         |
| Amends                   | V1-OUT-4, 5, 20, 21, 22, 23, 24, 26, 27; V1-SRC-19, V1-SRC-20                                                       |
| Cross-references         | V1-OUT-32, 34, 35 (owned by `docs/plans/campaign-sequences/requirements.md`; Sending's side is V1-OUT-93, 94, 95)   |
| Adds                     | V1-OUT-70…95                                                                                                        |
| Bakes in                 | `docs/plans/outreach/decisions.md` D1 (revised), D2, D3, D5 (clarified), D6, D7, D8 (clarified), P12, E14, S0–S12   |
| Siblings                 | Publish rev 2 (V1-OUT-40–54) and Contact Enrichment rev 2 (V1-OUT-55–69); this document consumes what they produce  |
| Review                   | `docs/plans/outreach/review-round-1.md` — every Sending blocker, should-fix and nit is addressed in this revision   |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                                                          |
| Last verified            | `2026-09-05`                                                                                                        |

This document is the requirements input for the Sending slice. It is not a
delivery plan: it defines behaviour precisely enough that an architecture and a
delivery graph can be written from it without a further conversation. It names
existing tables, ports and functions only as constraints on what a design must
fit; it prescribes no SQL and no code.

A live verification spike ran on 2026-09-06 against an operator-owned mailbox
(campaigns, leads, sends, webhooks, replies, bounces, stops, pause and edit).
Where this document says **observed**, that spike saw it; where it still says
**documented**, no one has. The pilot order R1 has not been placed, and no
campaign, lead, send, webhook or reply call exists in the repository. §7 lists
what the spike answered and what remains to observe.

**Vocabulary** (shared with Publish and Enrichment, from the round-1 review):
a **member** is a `campaign_memberships` row; **queued** is an `email_eligible`
member on a launched or paused campaign with no enrollment; **release** is
Provena pushing a member to the provider; an **enrollment** is the released
member on Provena's side; a **lead** is the provider's copy, used only in
sentences about Instantly; a **provider campaign** is the per-mailbox Instantly
campaign, and "campaign" unqualified is Provena's; a mailbox is **ready** when
`warmup_status = ready` and **releasable** when it is ready, at or above the
health floor, free of provider error, its provider campaign is live, and no
rate threshold has halted it; **blocked** is a member's status after suppression
or a rejected lead; **stopped** is an enrollment ended by an operator or an
archive (a reply on another Role _pauses_, S6).

---

## 1. What Sending is, in plain English

Everything the repository has built for outreach stops one step short of a
person receiving an email. A Role can order a domain and up to three mailboxes,
watch them warm, write and client-review a sequence, and — once Publish and
Contact Enrichment land — hold members with verified personal addresses, every
one of them published against copy the client had already reviewed (D1,
revised). The Launch button flips a status. Nothing leaves.

Sending is that last step, and the step after it: **emails actually go out, and
replies actually come back.**

### 1.1 The life of a launched campaign

A CPL presses Launch on a Role whose four gates are green. From that click to
the last breakup, this is what happens and who does it:

1. **Launch is recorded before anything is asked of the provider.** The
   campaign becomes `launched` in Provena's database and an intent row is
   written in the same transaction. The CPL sees "Launching…" immediately; the
   editor locks; nothing has reached Instantly yet.
2. **A worker creates the provider side.** For each of the Role's ready
   mailboxes it creates one Instantly campaign — a provider campaign — carrying
   the launched version's copy serialised for that mailbox: that person's name
   resolved into `{sender_first_name}`, that person's composed closing under
   the body, stop-on-reply on, every tracking switch off, no unsubscribe header
   and no footer. Each creation is a separately recorded provider effect, so a
   retry cannot create twice. Then it activates each. If any step fails, the
   card says exactly where: "Launching — failed at creating campaign for
   sarah@" with a Retry.
3. **Provena releases members to the provider a day at a time.** Every
   email-eligible member is queued. A release worker runs every thirty minutes
   inside the send window; for each releasable mailbox it works out how many
   emails that mailbox may still send today under Provena's cap and ramp —
   counting the follow-ups Instantly is already going to send from it — re-runs
   the suppression check per member, and pushes exactly that many queued
   members into that mailbox's provider campaign as leads. A member's mailbox is
   chosen at that moment and does not change unless a Member explicitly
   reassigns it. The rest of the queue waits.
4. **Instantly sends.** Step 1 goes out inside the window; steps 2 and 3 go out
   as replies in the same thread on the days the sequence says. Instantly tells
   Provena about every send through a webhook, and Provena polls it as well,
   because callbacks are never trusted as complete. Each send is recorded with
   the version and step it came from. The first confirmed send from a mailbox
   freezes that mailbox's identity everywhere in the product and is the moment
   a person counts as contacted.
5. **A reply stops that person's sequence.** Instantly stops natively; Provena
   records the reply, confirms the stop, moves the candidacy to `replied`, and
   hands the reply to Triage's boundary. From that moment the person belongs to
   Triage, not the campaign. Any other sequence the same person is in at that
   Company is paused and shown to the CPL.
6. **A hard bounce invalidates the address, not the person.** Sending calls
   Enrichment's invalidation command; the address is marked invalid, the member
   becomes "Email bounced — no deliverable address", nothing is suppressed and
   nobody is exported anywhere automatically. A soft bounce changes nothing:
   the provider retries.
7. **There are exactly two stop signals from the outside world: a reply and a
   spam complaint.** There is no unsubscribe link, footer or header, so there
   is no unsubscribe event. A complaint suppresses the person across the whole
   Company, stops every other sequence they are in — immediately, at the
   provider, and confirmed — and counts against the mailbox's health. A reply
   that says "not interested" or "stop" is a reply: it stops the sequence here,
   and the CPL's Not Interested button in Triage does the suppressing.
8. **A member who receives every step and never answers is "completed — no
   response"** the moment the last step is confirmed sent. It is a disposition
   on the enrollment, not a pipeline state, and it counts against the Role's
   runway, which is what tells the CPL to publish more.
9. **Publishing more never relaunches.** New members who finish enrichment
   while the campaign is live simply join the queue.
10. **Pause stops the provider.** Pause to edit pauses every provider campaign;
    the card reads "nothing is sending". Resume re-serialises the new version
    into every provider campaign and activates them again.

### 1.2 Who decides and who transports

**Provena decides; Instantly transports.** The campaign — its copy, its
members, its gates, who sends to whom, how many go today, who may never be
contacted — lives in PostgreSQL. Instantly holds a projection of it: a provider
campaign per mailbox, the leads Provena has released so far, and the schedule
for their remaining steps. Instantly's job is to press send inside the window,
thread the follow-ups, stop on reply, and report back. It is never the source of
truth for anything, and the CPL never opens its dashboard.

Two things Provena never delegates, and the reasons are structural:

- **The cap.** Thirty a day per mailbox is Provena's number, stored in
  `sending_policy`, and it governs by controlling what Provena _releases_ — not
  by asking the provider to hold back. Provena never writes a mailbox's
  `daily_limit`. The provider campaign's own limit fields are set explicitly to
  the provider's standard ceiling so they can never bind below Provena's
  release, and are recorded as non-governing (S2). A cap the provider enforces
  is a cap Provena can only hope is being honoured; a cap Provena enforces by
  not handing over the lead is one it can prove.
- **Suppression.** The suppression list is checked in Provena immediately before
  every release, and a suppression applied while the provider holds a member's
  schedule is pushed to the provider as a stop and confirmed by reading the
  provider back. Provena does not write Instantly's workspace blocklist: it is
  cross-Company and suppression is per Company (S5). Provena's send-time check
  is the barrier.

---

## 2. The objects

Each is a concept the CPL can see or a fact a test can assert. Existing tables
are named as constraints; nothing here is a schema.

### 2.1 Campaign status, and the provider launch beside it

`app.campaigns.status` keeps its five values — `draft`, `ready`, `launched`,
`paused`, `archived` — and its meaning: `launched` means the CPL has launched
and the gates were green at that moment; the editor is locked and the tick is
frozen. It is set at the click and does **not** wait for the provider.

Beside it, Sending adds a **provider campaign** per sending mailbox
(V1-OUT-71): the Instantly campaign that mailbox sends from, with its provider
id, the sequence version currently serialised into it and when, and a launch
state — `queued`, `creating`, `created`, `activating`, `live`, `paused`,
`stopped`, `failed at <step>`, `missing at provider`. The Launch card renders the
campaign as launching, live, partially live, paused or failed from these rows,
never from `campaigns.status` alone.

### 2.2 The queue, and an enrollment

A **queued member** is a `campaign_memberships` row in `email_eligible` on a
launched or paused campaign with no enrollment yet. It is not at the provider.
It is visible: "Queued · 27 waiting for today's allowance".

An **enrollment** (`app.sequence_enrollments`) is created at the moment a
member is released: it names the member, the person, the verified contact
method, the campaign version in force, the **sending mailbox** (a required
column this slice adds; set at release and changed only by an explicit Member
Reassign — architecture Q7, amended by S8), the provider connection and, once
the provider accepts the lead, the provider lead id. Its status runs `pending`
(released, awaiting provider acceptance) → `active` → one terminal value:
`completed_no_response`, `replied`, `bounced`, `suppressed`, `stopped`,
`failed`; with `paused` and `stopping` as non-terminal intermediate states, each
carrying a reason. Exactly one non-terminal enrollment per membership and
channel.

### 2.3 A step execution

Each step of each enrollment is a **step execution**
(`app.sequence_step_executions`): which enrollment, which `campaign_version_id`
and `campaign_step_id`, `scheduled_for`, and a status — `scheduled`, `sent`,
`delivered`, `bounced`, `cancelled`, `failed` — with the provider's message id
once known. This is the record campaign-sequences' V1-OUT-35 asks for; which
version it names is V1-OUT-95.

### 2.4 A message and a delivery event

A confirmed send writes an outbound **message** (`app.messages`, direction
outbound, `sender_sending_inbox_id` set — this is what turns on "this mailbox
has sent" for the identity freeze and for `retire_role_sending`'s `has_sent`),
and a **delivery event** (`app.message_delivery_events`) per provider signal:
`accepted`, `sent`, `delivered`, `bounced`, `failed`. The `unsubscribed` status
the table allows is never written, because no unsubscribe signal exists (S4); a
complaint is recorded as a delivery event with a new `complained` status, which
Sending's migration adds to the table's closed list (§5). Delivery events
are unique per provider event id where the provider gives one and per content
fingerprint where it does not.

### 2.5 A webhook inbox item

Every inbound provider callback is a **webhook inbox item**
(`app.webhook_inbox`): raw payload, its SHA-256, the event type as the provider
named it, when it was received, when its authentication was verified, and a
dedupe identity that is exactly one of a provider event id or a content
fingerprint (the table already enforces this). It is written and acknowledged
before it is understood. Processing is a separate, retried, idempotent step.

### 2.6 A reply

An inbound reply is a **message** (direction inbound, sender the person) plus a
**reply** row (`app.replies`) — matched to its enrollment by provider campaign
id and lead id, labelled later by Triage — linked to the candidacy and the
campaign. Sending creates it and stops there; Triage owns everything after.

### 2.7 The release ledger

Per mailbox per calendar day in the send window's timezone: the allowance
(cap, or the ramp value if lower), the follow-ups projected to send today, the
step-1 releases made today, the sends confirmed, and the remaining allowance.
This is the accounting that makes the cap provable and the "Today 18 / 30" line
on the card honest.

### 2.8 The version on send

Each provider campaign records the campaign version serialised into it and the
time of that serialisation; each step execution records the version and step
in force when the send was confirmed. Between the two, every sent email is
attributable to exact words.

### 2.9 The facet the Members table renders

A member's row on the Outreach tab shows one status. Publish owns the rows for
`pending_enrichment`, `linkedin_only` and every `blocked` reason (Publish
V1-OUT-47, 53, 54); **Sending owns the facet for everything from "queued"
onward** and Publish renders it verbatim (V1-OUT-91). The map is one table, in
§4·B, from enrollment state and reason to membership status and row copy.

---

## 3. Requirements

Each requirement is a heading, a rule, its rationale, and what a CPL sees when
it fails. "Observed" marks Instantly behaviour the 2026-09-06 spike saw;
"documented" marks behaviour nobody has.

### V1-OUT-4 (unchanged) — no launch without a warmed mailbox

Campaigns cannot launch until at least one of the Role's mailboxes has finished
warming up. Hard block. Sending adds one consequence: **a mailbox that is not
releasable is never released to.** A mailbox that reaches `ready` after launch
joins the rotation on the next release run; a mailbox that drops below the
health floor stops receiving releases and its provider campaign is paused (§4
K). There is no operator override.

**Fails visibly as:** the Launch button disabled, naming the mailbox closest to
ready; after launch, a mailbox card reading "Not sending — health 61, needs 70"
and the campaign's capacity line falling accordingly.

### V1-OUT-5 (amended, rewritten) — thirty a day, Provena's, a ceiling not a target

A mailbox sends at most **30 emails a day**, and that number is Provena's, not
the provider's. It lives in `sending_policy.inbox_daily_send_cap`, changes by
migration rather than deploy, and governs by release: Provena releases to a
mailbox only what that mailbox may still send today. **A mailbox's `daily_limit`
at the provider is never written** (D5). The provider campaign's own limit
fields are **set explicitly to the provider's documented standard ceiling** so
that they can never bind below Provena's release, and the provider-campaign row
records them as non-governing (S2) — the house rule that critical provider
controls are set, never defaulted, is honoured without making the provider the
enforcer. Where Provena's number and the provider's disagree, the lower
governs, and the lower must be Provena's; if the provider ever reports a lower
mailbox figure, the disagreement is displayed and the release worker honours
the lower number rather than ignoring it.

**Why thirty.** Fifteen was chosen when the model assumed a single shared
mailbox and unmeasured complaint risk. The model is now three named people per
Role, each writing one-to-one about a candidate's own career, with bounce and
complaint rates measured per mailbox from the first send (V1-OUT-27) and stored
thresholds that halt release automatically (V1-OUT-84). Thirty is Instantly's
own guidance for a standard mailbox; Provena holds itself to that figure rather
than under it because the protection has moved from "send less" to "measure,
and stop the moment the measurement says so". The cap still moves only by a
deliberate decision, in either direction.

**Sizing.** A Role's capacity is 30 × the mailboxes that can send today: **90 a
day with all three warm**, 60 with two, 30 the day the first clears warm-up. A
Role starts with whatever is warm and rises as the others come up. The sizing
comes from the batch: fifty published candidates through a three-step sequence
is about 150 sends spread over roughly ten sending days, around 15–20 a
working day once the follow-ups overlap the new step-1s — one warm mailbox
covers it at ceiling, two cover it with room for a bad week, and three leave
headroom for a second batch landing before the first has drained.

**A cap is a ceiling, not a target.** Demand above the day's allowance queues
and drains over the following days. Fifty members published on day one into a
Role with one freshly ready mailbox do not go out in two days; they go out over
about a week and a half while the ramp climbs (§4·C worked example). The CPL
sees the queue and its projected drain, never a refusal.

**Ramp.** A mailbox's first real sending day releases about **10**, rising by a
stored increment each sending day to the 30 ceiling over its first sending week
(V1-OUT-73). Warm-up and ramp protect against different things — provider-network
mail to friendly inboxes versus the rate of change of real mail to strangers —
so both apply in full (S0). Instantly's slow-ramp feature stays enabled on every
account because it protects the provider's own limits; it is not what enforces
Provena's ramp.

**Fails visibly as:** it cannot fail silently — the ledger is stored, so a day
on which a mailbox's confirmed sends exceed its allowance is a defect the
reconcile run raises as an operator task ("mailbox sent 34 against an allowance
of 30"), and the card shows "Today 34 / 30 — over" rather than clipping the
number.

### V1-OUT-20 (amended) — leads, copy and campaigns go to Instantly; the schedule is Provena's

Published members with a verified personal email enter the sequence, and every
send executes through the Instantly API. Provena creates the provider campaign
per mailbox (V1-OUT-71), pushes each mailbox's serialisation of the launched
version's copy (V1-OUT-75), and releases members as leads under the cap
(V1-OUT-72). Instantly schedules each released lead's steps inside the send
window and at the sequence's day offsets; **which day a member is released is
Provena's decision, so how many a mailbox sends on any day is Provena's
decision too.**

**Fails visibly as:** a provider campaign that cannot be created or activated
is "Launching — failed at <step>" with Retry; a lead the provider rejects is a
member `blocked` with reason `lead_rejected` (Publish V1-OUT-53 copy).

### V1-OUT-21 (amended) — a reply stops the sequence; Provena records it and confirms the stop

Any reply from a member stops their remaining steps immediately. Instantly does
this natively (`stop_on_reply`, set explicitly on every provider campaign) and
Provena does not rely on it alone: the reply is recorded from the webhook or
the poll, the enrollment moves to `replied`, the candidacy moves to `replied`,
and the next reconcile reads the lead back from the provider; if the provider
still shows the lead active, Provena issues its own stop as a recorded effect.
The reply is handed to Triage's boundary (V1-OUT-87). Every other active
enrollment of the same person at the same Company is paused as
`replied_on_other_role` and surfaced (S6). A member who finishes every step
with no reply is "completed — no response" (V1-OUT-83).

**Fails visibly as:** a reply whose stop cannot be confirmed within two
reconcile runs raises an operator task and marks the enrollment `stopping`, not
`replied`, until it is.

### V1-OUT-22 (amended) — two stop signals: a reply, and a spam complaint

Provena appends no unsubscribe footer, sets no `List-Unsubscribe` header, and
turns link and open tracking off (S4, clarifying D8): the mail must look like
personal email because it is. It follows that **there is no unsubscribe event**
and the word "unsubscribe" names nothing in this slice. The stop signals from
the outside are exactly two:

- **A reply.** Stops that person's sequence at once (V1-OUT-21). Whether it
  means "not interested" or "stop emailing me" is a human's reading: Triage's
  Not Interested button (another slice) suppresses the person company-wide
  through the existing Member-actor `private.apply_company_suppression` with
  reason `not_interested`, and inherits the provider-stop cascade V1-OUT-82 adds
  to that function's shared body.
- **A spam complaint.** Reported by the provider; suppresses the person across
  the whole Company through the worker-callable command V1-OUT-92 with reason
  `complaint`, stops every other active enrollment of that person at the
  Company (V1-OUT-82), and counts against the mailbox's complaint rate
  (V1-OUT-84).

This is the V1 US-compliance position and belongs in a PRD Open Questions
section the PRD does not yet have (D8).

**Fails visibly as:** the suppression row exists and the Company page shows it
even while the provider stop is `stopping`; the Outreach tab shows "1
suppressed — stopping at provider" until confirmed; a stop that cannot be
confirmed raises an operator task.

### V1-OUT-23 (amended) — a hard bounce invalidates the address, not the person; Enrichment owns the write

A hard bounce moves the enrollment to `bounced`, cancels its remaining step
executions, records the delivery event and the ledger count, and **calls
Enrichment's invalidation command** (Contact Enrichment rev 2 §4·L) with the
contact method id, the membership id, the observation time and the delivery
event reference. That command — not Sending — marks the `contact_methods` row
invalid with reason `bounce`, clears the member's `selected_contact_method_id`,
and sets the member `blocked` with reason `email_bounced` (P12, E14, Publish
V1-OUT-54). The row reads "Email bounced — no deliverable address". **No
suppression row is written** (D7): a bounce says the address is dead, not that
the person declined. The member is not in any automatic HeyReach export. The
candidacy's pipeline state does not move (S7).

A **soft bounce** changes nothing beyond its delivery event: the provider
retries, the enrollment stays `active`, the address stays verified. Every
provider bounce is treated as hard until the provider is observed to
distinguish the two (§7); if it does not, every bounce is hard and this
paragraph is deleted.

**Fails visibly as:** the member row reads the Publish copy above; the
Candidates drawer shows the address struck through with the bounce date; the
mailbox's bounce rate ticks up. An invalidation command that answers
`selection_mismatch` or `status_conflict` still invalidates the address and
raises an operator task, because Sending's view of the member disagreed with
Enrichment's.

### V1-OUT-24 (unchanged) — suppression is one click and honoured everywhere, instantly

Suppression takes one click for the CPL and is honoured everywhere, instantly.
Sending is where "everywhere" now includes the provider: a manual add on the
Company page, a Not Interested in Triage, or a provider complaint all produce
the same cascade — members `blocked` with reason `suppressed`, enrollments
`stopping` → `suppressed` with a confirmed provider stop, releases refused —
with no path that reaches the provider and skips the list. The three entry
points are two functions sharing one cascade body: the existing Member-actor
command and the worker-callable one (V1-OUT-92). Both inherit Publish's fix
that writes `blocked_reason = 'suppressed'` (Publish V1-OUT-53).

### V1-OUT-26 (amended) — the card shows sending, not only warm-up

Each mailbox card shows its warm-up status and safe-to-send date as today, and
once the campaign is launched adds: today's sends against today's allowance,
the ramp day it is on, the members currently on it, and its bounce and
complaint rates since first send (V1-OUT-27). The campaign line shows queued,
in sequence, replied, completed — no response, bounced, suppressed, paused, and
the projected days to drain the queue.

### V1-OUT-27 (amended) — bounce and complaint rates per mailbox from the first send

The warm-up period stays 4–5 days and the reasoning stands. What changes is
that the measurement it depends on is now specified: the OS records per mailbox
the count of confirmed sends, hard bounces, and spam complaints from the first
send, and derives a bounce rate and a complaint rate over the trailing seven
days and all-time (V1-OUT-84). Both are shown on the mailbox card and rolled up
on the Settings Instantly card. When either crosses its stored threshold the
mailbox is halted, its members read "Paused — mailbox health", and Settings and
Outreach show the rate that tripped; a Member resumes (S11). Whether the
warm-up floor "goes back up before a second client is onboarded" is a
migration decided by a human reading that task, never an automatic change.

### V1-SRC-19 (amended) — "bounced" is no longer a suppression population

The Company's one suppression list holds everyone who complained, replied not
interested, was named by the client, or was added by hand. **Bounced addresses
are not on it** (D7): a bounce invalidates one address and leaves the person
contactable at any other. The `bounce` value in `company_suppressions.reason`
is retired — nothing writes it — and `complaint` is added to that closed list by
Sending's migration. The surface-time check (V1-SRC-19's other half) is
sourcing's and is unchanged.

### V1-SRC-20 (amended) — the send-time check runs in Provena before every release, and the provider is made to agree

The suppression list is checked in Provena immediately before every release of
a member to the provider, per member, writing a `contact_safety_checks` row with
`phase = 'send'`. A blocked member is not released; the member moves to
`blocked` with reason `send_check_blocked`, or `send_check_unavailable` when the
check itself could not run (fails closed) — both from Publish's closed list —
and the CPL sees it named. Because the provider holds the schedule for steps 2
and 3 once a member is released, the check for follow-ups is enforced by the
suppression cascade (V1-OUT-82): a suppression applied later stops the lead at
the provider immediately and confirms it, and every reconcile run compares the
provider's active leads for each provider campaign against the Company's active
suppressions and stops any it finds. Two independent mechanisms, on purpose,
matching the PRD's two independent checks. Provena's send-time check is the
barrier; no provider blocklist is written (S5).

**Fails visibly as:** a suppressed person found active at the provider by the
reconcile is stopped and raised as an operator task ("suppressed person was
active at provider for N minutes"), because it means the cascade failed.

### V1-OUT-32, V1-OUT-34, V1-OUT-35 — owned by campaign-sequences; Sending's side is below

These three requirements are defined and owned by
`docs/plans/campaign-sequences/requirements.md` and are **not amended here**.
Sending adds the execution half of each as its own requirement: threaded send
execution and its fallback (V1-OUT-93), mailbox assignment at release and what
happens when the mailbox becomes unusable (V1-OUT-94), and which version a send
records (V1-OUT-95). One request travels back to campaign-sequences in §5: its
V1-OUT-12 states as fact what V1-OUT-78 here says is documented and unobserved.

### V1-OUT-70 (new) — Launch is a durable multi-step operation, never silently half-live

Launch writes `campaigns.status = launched` and one intent row in the same
transaction and contacts no provider. A worker then performs, per ready
mailbox, **create provider campaign → push the first release → activate**, each
as a separately claimed provider effect (`claim_provider_effect`) with a
reconcile that lists the provider, because Instantly documents no idempotency
key. A failure at any step leaves the provider campaign in `failed at <step>`
and the card reads "Launching — failed at <step> for <mailbox>" with Retry;
retry resumes from the failed step and never repeats a completed one. **The
campaign is shown as live only when every provider campaign for a ready mailbox
is live; when some are and some are not, the card says "Partially live" and
names the mailbox that is not** — never plain "Live" over a mailbox that is not
sending.

**Rationale.** The four durable states the readiness dossier demands — local
intent, provider draft, leads published, provider active — must be distinct
even though the UI presents one button, and a retried Inngest step must not
create a second Instantly campaign.

### V1-OUT-71 (new) — one provider campaign per sending mailbox

A Provena campaign maps to **one Instantly campaign per sending mailbox**, each
with exactly one sender account (S1). A Role with three ready mailboxes has
three provider campaigns carrying identical copy up to the sender's variables
and closing. A mailbox that reaches `ready` after launch gets its provider
campaign created and activated on the next release run. The CPL sees one
campaign.

**Rationale.** Three things need Provena to control which mailbox a member
sends from: the sticky assignment — never moved by the system, changed only by
a Member's explicit Reassign (campaign-sequences V1-OUT-34 as amended per §5,
executed by V1-OUT-94) — the per-mailbox cap accounting (V1-OUT-5), and the per-mailbox
composed closing and `{sender_first_name}` (V1-OUT-3, 31). In a single provider
campaign with three sender accounts, Instantly chooses the account per lead
(documented), Provena learns it only from the first send event, and the cap can
only be enforced after the fact. One campaign per mailbox makes the mailbox
choice the campaign choice, lets Provena resolve every sender-owned variable
before the push, and makes pausing one unusable mailbox a single provider call.
The cost is up to three creations and three copy pushes per Role and per resume
— cheap, and all inside effects.

**Stated consequences (observed).** Instantly dedupes leads **per campaign
only**: the same address twice in one campaign is reported as
`duplicated_leads` and not added; the same address in a second campaign is
accepted. And Instantly attaches an inbound reply to a lead **by the replying
address, not by thread** — a reply landing on a mailbox is matched to whichever
lead on that mailbox carries the sender's address, in any campaign. Two rules
follow. **Provena never enrols one address in two provider campaigns on one
mailbox**; in V1 a mailbox serves one campaign and an address has one
non-terminal enrollment per member, so this holds by construction, and the
`lead_duplicate` state remains only for a re-release the provider reports as a
duplicate within the campaign. A person with two candidacies on two Roles at one
Company (rare under V1-SRC-18) is on two different mailboxes — two Roles have
two domains — so their replies cannot cross. Campaign creation is **not
idempotent by name** (observed: same name twice, two campaigns), so Provena
stores the provider campaign id it created and reconciles by listing. Reverse
S1 only if the account limits campaign count or refuses an account in several
campaigns.

**Fails visibly as:** a mailbox whose provider campaign is missing or failed
shows "Not sending — <reason>" on its card while the others send, and the
Launch card reads "Partially live".

### V1-OUT-72 (new) — Provena releases; the provider schedules what it has been given

Members are released to the provider in daily, cap-sized slices per mailbox. A
release worker runs every thirty minutes inside the send window (S9); for each
releasable mailbox on a live campaign it computes today's remaining allowance
(V1-OUT-5, V1-OUT-73) minus the follow-ups projected to go out from that
mailbox today, runs the send-time check per member, releases that many queued
members (oldest publication first), and pushes them as leads to that mailbox's
provider campaign in one bulk call inside one effect. Provena does not hand
every member over at launch and hope the provider paces them; the provider
campaign's limit fields are set to the provider's standard ceiling and never
govern (S2).

**Rationale, against the readiness dossier.** The dossier's documented way to
pace a campaign is the campaign's `daily_limit` and `daily_max_leads` — the
provider as enforcer. D5 forbids that being the mechanism. Releasing only what
may go today is the one mechanism under which Provena can prove, from its own
ledger, that no mailbox exceeded thirty. It also yields the queue as a
first-class, visible object and lets a late publish join without relaunch
(V1-OUT-74). What it cannot control is the follow-ups the provider already
holds, which is why the allowance subtracts them first.

**Pacing, observed.** Instantly spaces a campaign's sends by a minimum gap of
**9 minutes plus up to 5 random** — per campaign, not per account: two
campaigns on one mailbox sent 33 seconds apart while each campaign's own sends
were exactly nine minutes apart. So 30 sends from one provider campaign take
4.5–7 hours: the cap and the eight-hour window (V1-OUT-88) are compatible but
near the ceiling, and a day's allowance released late in the window will not
all leave that day — the ledger counts confirmed sends, not releases, so the
carry-over is visible rather than lost. Because Instantly does not pace across
a mailbox's campaigns, **Provena's release (S9) is the only cross-campaign
governor** a mailbox has; with one campaign per mailbox (S1) that is also the
only pacing that matters. The bulk add answers with counts (`leads_uploaded`,
`duplicated_leads`, `invalid_email_count`, `in_blocklist`, `skipped_count`) and
no per-lead ids; the enrollment's provider lead id is obtained by listing the
campaign's leads after the push, keyed on Provena's own `provena_enrollment_id`
custom payload, which the lead read returns.

**Fails visibly as:** with the release worker down, nothing new is released and
the card shows the queue not draining with "Last release <time>"; a release
that the provider partly rejects marks each rejected member individually
(V1-OUT-86); no state is ever inferred from a bulk count alone.

### V1-OUT-73 (new) — the ramp is Provena's, per mailbox, from its first real sending day

A mailbox's allowance on its Nth sending day is `min(cap, ramp_start + (N − 1)
× ramp_increment)`; with the stored defaults 10 and 4 that is 10, 14, 18, 22,
26, 30 — the ceiling on the sixth sending day (S0). A sending day is a day in
the send window on which the mailbox had a positive allowance. A mailbox with
seven or more consecutive calendar days of zero real sends restarts its ramp
(S3); a shorter pause does not. Instantly's slow ramp stays enabled on every
account as the provider's own protection; it does not enforce Provena's number.

**Fails visibly as:** the mailbox card names its ramp day ("Ramp day 3 of 6 ·
18 today"); an allowance computed above the ramp value is a defect the ledger
exposes.

### V1-OUT-74 (new) — late publishes enrol without relaunch

A member who becomes `email_eligible` while the campaign is `launched` joins
the queue and is released by the next run under the same cap. No gate is
re-evaluated, no button is pressed, no provider campaign is recreated or
re-activated: a lead added to an active provider campaign, and to one Instantly
labels `completed` because every lead in it has finished, is accepted and
receives step 1 without any activate call (observed); `completed` is a derived
label Instantly clears itself, not a stop, and Provena treats it as
informational. A member
who becomes eligible while the campaign is `paused` waits in the queue and
reads "Queued — campaign paused". Publish's V1-OUT-48 promises the member
exists in the right state; this requirement is the other half.

### V1-OUT-75 (new) — copy is serialised per mailbox; Provena resolves what it owns

For each provider campaign Provena serialises the version in force: step 1's
subject and each step's canonical HTML body, with `{sender_first_name}`,
`{sender_title}`, `{role_title}` and `{company_name}` **resolved by Provena**
for that mailbox, Role and Company before the push, and the closing composed by
`composeSenderClosing` appended as its own paragraph after the body (name on
one line, title @ Company on the next, no closing word). `{first_name}` is the
one variable that varies per lead and is **mapped to the provider's lead
first-name merge field `{{firstName}}`** (observed rendering "Hi Test"; with no
first name on the lead it renders as nothing, never a literal), with the lead's
first name supplied on the bulk add. Follow-ups are serialised with an empty subject (V1-OUT-93).
Absolute day offsets are converted to the provider's gap delays in one named,
table-tested function (`delay_unit` accepts minutes, hours or days — observed;
Provena sends days). Link tracking off, open tracking off,
`insert_unsubscribe_header = false` (S4), all set explicitly; the provider's
account signature is never set.

**Every text node must be inside an element (observed).** Instantly's renderer
drops bare text outside an element: a body handed over as text and `<br/>`
rendered as the line breaks alone, and the same body wrapped in `<p>…</p>`
rendered every line. The campaign-sequences document model already satisfies
this — its canonical HTML is paragraphs and lists with nothing at the top level
but `<p>` and `<ul>` — and the serialiser must preserve it: the composed closing
is appended as its own `<p>`, and a serialisation with any top-level text node
is refused before the push.

**Rationale.** Resolving sender variables in Provena means the copy at the
provider is exactly what the preview showed for that mailbox, and a merge-field
misspelling cannot ship a literal `{sender_first_name}`. The first name has to
be the provider's because the body is per campaign, not per lead.

**Fails visibly as:** a serialisation whose resolved body still contains a
registered token, any `{`, or a top-level text node is refused before the push
and the provider campaign is `failed at serialising copy`.

### V1-OUT-76 (new) — no usable first name, no send

A member whose person record has no usable first name — empty, a single
character, or all punctuation after normalisation — is never released. The
member stays `email_eligible` and reads "Needs attention — no first name"
(V1-OUT-91). No slice owns a person-edit command in V1; the member waits until
sourcing or a later Candidates-drawer edit supplies a name, and returns to the
queue on the next run after it does. Never "Hi ,". The provider's own failure
mode is a blank — `{{firstName}}` renders as nothing for a lead without one
(observed) — which is why the rule is Provena's and enforced before release, not
the provider's.

### V1-OUT-77 (new) — pause stops the provider; resume re-serialises and reactivates

Pause writes `paused` locally and an intent row; the worker pauses every
provider campaign for the Role as effects and the card reads "Paused to edit —
nothing is sending" only once every provider campaign is confirmed paused (until
then: "Pausing…"). Release is suspended the moment the local status is written.
Resume writes the resumed version pointer as today, and the worker
re-serialises the version now in force into every provider campaign (update, not
recreate — the leads and their positions must survive), then reactivates each.
Instantly itself accepts a sequence update on an **active** campaign without a
pause (observed); pause → edit → resume is Provena's product rule, not the
provider's, and Provena never sends an update to a live provider campaign.

**Fails visibly as:** a provider campaign that will not pause raises an
operator task and the card says "Pausing — <mailbox> not yet confirmed"; a
resume that fails at re-serialising leaves that provider campaign paused and
named.

### V1-OUT-78 (new) — the version in force for a send is the one the provider campaign carries when it sends

Mail already sent is history and is never rewritten. **Edits reach members
already in the sequence (observed, corrected 03:05 UTC):** a delay change on a
live campaign was applied to an already-enrolled lead about twenty minutes
after the update — Instantly re-evaluates enrolled leads on a slow tick, not at
their next send slot — so a day-offset edit reaches members mid-sequence after
a lag, and queued members on their release. Provena's pause → edit → resume rule
therefore assumes every edit reaches in-flight members, and the projected
follow-up dates of enrolled members are recomputed on resume from the resumed
version's offsets. **Copy behaves the same way (observed, spike complete 03:15
UTC):** a step 2 updated after enrolment went out reading the edited text, on
the same ~20-minute tick. So, definitively: **after pause → edit → re-tick →
resume, the new version is what members mid-sequence receive from their next
step on**, and members released after resume are enrolled on it. Two things
follow. Version-at-send is recorded per send (V1-OUT-95), because a member's
step 1 and step 2 can legitimately come from different versions. And the
client-review pointer must equal the version in force before resume — already
what `resume_campaign` requires — because the resumed version reaches people
who were written to under the previous one. The paused card may now say so:
"Nothing is sending while paused. When you resume, everyone still in the
sequence gets this version from their next step." A change in step count is a
copy change: a removed step is not sent to members who have not reached it, an
added step is sent to members who have not passed it, and an enrollment already
terminal is never reopened.

### V1-OUT-79 (new) — every callback is stored before it is understood

Provena exposes one authenticated inbound route for Instantly webhooks. The
route reads the raw body once, bounds it, verifies a high-entropy
`Authorization` value Provena generated and configured on the subscription in
constant time (Instantly documents no HMAC, signed delivery id or replay
window), writes a `webhook_inbox` row with the payload, its SHA-256, the
provider's event type verbatim, and a dedupe identity, and answers 2xx. The
dedupe identity is **Instantly's event id** — every delivery has a stable id in
the provider's delivery log (observed) — and a content fingerprint only for a
payload that carries none. A duplicate is acknowledged and not stored twice.
Processing happens in a separate worker, per item, idempotently, with retry and
dead-letter to an operator task. An unauthenticated call is refused with no
body and no inbox row.

**Observed on the spike:** the subscription is created with one call, the
caller-chosen `Authorization` header arrives verbatim, the payload carries
`event_type`, `timestamp`, `campaign_id`, `campaign_name`, `lead_email`,
`step` and, on a reply, the lead's custom payload fields; a delivery the
receiver fails is **retried one hour later**. A receiver outage under an hour
is therefore recovered by the provider's retry; a longer one by V1-OUT-80's
poll of the delivery log and of the provider resources themselves.

**Rationale.** Instantly retains webhook activity for three days and disables a
subscription after repeated failures; a slow or failing handler behind the
route would lose events. Storing first makes the route trivially fast and
makes reprocessing a matter of re-running rows.

### V1-OUT-80 (new) — callbacks are never trusted as complete

Independently of webhooks, a reconcile run polls the provider for each live
provider campaign every five minutes with a fifteen-minute overlap: sent and
bounced emails, complaints, replies, lead status, campaign status, and the
webhook subscription's own status. Anything the poll finds that the inbox did
not is recorded through the same processing path; anything the inbox recorded
is not recorded twice. A disabled webhook subscription is resumed and raised as
an operator task. Webhooks are entitled and deliver on the account (observed),
so ingress is webhook plus poll; if a subscription is ever disabled, polling
alone carries ingress at higher latency and the product is not redesigned. The
poll tolerates lag: a lead's `status` and reply count trailed its
`reply_received` webhook by tens of seconds (observed), so a reconcile never
treats "the lead still reads active" as evidence against an event it has
already recorded.

### V1-OUT-81 (new) — unknown events are kept, counted, and change nothing

An event type Provena does not recognise — the guide and the OpenAPI already
disagree on some names — is stored in the inbox, marked processed with
`unknown event type`, tallied in telemetry, and mutates nothing. A known event
whose payload cannot be matched to an enrollment by its `provena_enrollment_id`
(or, absent that, by provider campaign id and lead address) is stored, marked
`unmatched`, raised as an operator task, and mutates nothing. A
`lead_not_interested` event whose lead Provena itself just stopped through the
interest-status call is **self-caused** (observed: the provider echoes our own
write as an event) and is recorded as a confirmation of that stop, never as a
new signal. An unsubscribe-shaped event, should the provider ever send one, is
an unknown event here: nothing in the mail can produce it (S4).

### V1-OUT-82 (new) — a suppression stops every active enrollment of that person at the Company, at the provider, now

When a suppression is applied for a person — by any of the paths in V1-OUT-22
or a manual add — every non-terminal enrollment of that person at the Company
moves to `stopping` and an intent row is written in the same transaction (the
existing command's `queued_provider_stop_count` becomes real). The worker
issues a stop per enrollment as an effect — **the interest-status call**, which
answers 202, reads back as `lt_interest_status = -1`, and was observed to hold:
the stopped lead's next step window passed with no send and the lead later read
completed; deleting a lead answers 400 and is not a stop path — reads the lead
back, and moves the enrollment to `suppressed` only when the provider shows it
stopped or its next step window has passed without a send. Remaining
step executions are cancelled. Queued members of that person are `blocked` with
reason `suppressed`. This cascade lives in one body shared by the Member-actor
command and the worker-callable command (V1-OUT-92), so Triage's button and the
provider's complaint cannot drift apart.

**Fails visibly as:** "Stopping at provider…" on the member until confirmed; an
operator task if not confirmed within two reconcile runs.

### V1-OUT-83 (new) — "completed — no response" is a disposition, and what runway means

An enrollment moves to `completed_no_response` the moment its last step is
confirmed sent with no reply recorded; the member becomes `completed`. The
provider's own per-lead event for this is
`campaign_completed_for_lead_without_reply` (observed; the readiness dossier's
"sequence-completed" name was wrong) and is a confirmation, not the trigger.
The provider's lead `status` reads `completed` for a replied lead and a
finished-without-reply lead alike (observed); Provena distinguishes them by the
reply it recorded, never by that status. The campaign-level `campaign_completed`
event means only "no live leads in this provider campaign right now" and is
informational — a later release clears it (V1-OUT-74). A reply
that arrives afterwards — common on breakups — is still recorded, still moves
the candidacy to `replied`, still reaches Triage; the enrollment stays
`completed_no_response`, because the sequence did complete. **No pipeline state
is added** (S7): completed — no response and bounced are enrollment dispositions
read by the Members table and the runway figure; the candidacy stays
`in_sequence`.

**Runway**, defined here because the PRD uses the term once and never defines
it: the members a Role still has something to say to — queued plus non-terminal
enrollments. Exhausted members — completed with no response, bounced,
suppressed, stopped, failed — reduce it. The Outreach tab shows runway as "N
still to hear from · about D sending days at today's allowance", and that line
thinning is what tells the CPL to publish more. Nothing returns an exhausted
member to the Ready pool.

### V1-OUT-84 (new) — bounce and complaint rates per mailbox, with stored thresholds that halt release

Per mailbox, from the first confirmed send: sends, hard bounces, and spam
complaints, as counts, with derived trailing-seven-day and all-time rates. Three
**stored settings** (S11): a bounce-rate threshold (2.0%), a complaint-rate
threshold (0.10%), and a minimum sends-in-window before either is evaluated
(50). Crossing either threshold halts release to that mailbox, pauses its
provider campaign, moves its non-terminal enrollments to `paused` with reason
`mailbox_health`, shows those members as "Paused — mailbox health", shows the
tripping rate on the mailbox card and on Settings, and raises an operator task
naming the rate and the policy it questions. **A Member resumes**: an explicit,
audited action on the mailbox card that lifts the halt and resumes its paused
enrollments on the same mailbox; changing a threshold or the warm-up floor is a
migration. Complaints are the only non-reply stop signal in the whole system
(S4), so this rate carries weight: it is the one place a recipient's objection
reaches Provena without a human reading it.

### V1-OUT-85 (new) — a Role archive stops the provider

`roles_archive_stops_campaign` already moves the campaign to `archived` and
leaves domain and mailboxes attached. Sending consumes one stop intent, which
the Role archive command (Owner A's, not yet built — §5) must append in the
same transaction as the archive: the worker pauses every provider campaign,
moves every non-terminal enrollment to `stopped` with reason `role_archived`,
and cancels remaining step executions. Un-archiving restores the Role and its
mailboxes but does **not** resume the campaign: the Launch button returns and
re-evaluates every gate, and members already stopped stay stopped. A trigger
never calls a provider.

### V1-OUT-86 (new) — every provider failure is a named, visible state

Missing key, unauthorised key, rate limit, provider outage, campaign missing at
the provider, account missing at the provider, lead rejected, lead duplicate,
ambiguous response, webhook disabled, serialisation refused, stop unconfirmed —
each is a closed-list state on the provider campaign, the enrollment or the
connection row, with copy that names it and says what happens next (§4·L).
Nothing retries forever, nothing dead-letters as an unknown event, and an
ambiguous effect is settled by an operator, never re-performed.

### V1-OUT-87 (new) — a reply is recorded before it is handed to Triage

Sending's obligation to Triage is exactly this: for every inbound reply, an
inbound `messages` row with the provider's message and thread ids, subject and
body, linked to the candidacy, person, Role, Company and campaign; a `replies`
row in `unread` with `match_status = matched` and no label; the enrollment in
`replied`; the candidacy in `replied` (from `in_sequence`, or from `published`
if the reply lands before the lead's acceptance was recorded — both edges the
state machine already allows); and an intent row for classification that
Triage's worker will consume. Sending does not label, does not render an inbox,
does not send replies, and does not read reply text for "stop" — that is the
CPL's reading in Triage. A `reply_received` payload carries the lead's custom
payload, so **matching is by Provena's own `provena_enrollment_id`** (observed),
never by address or thread. The reply's sender address is recorded as observed;
when it differs from the enrollment's address the reply row is still matched
but flagged `address_differs` for Triage to confirm, and the "use my other
email" path (V1-TRI-13) is Triage's and has no provider path yet (§7). What
happens when the sender's address matches no lead on that mailbox is
V1-OUT-96.

### V1-OUT-96 (new) — an email reply can arrive unmatched, and Provena must catch it

Instantly attaches an inbound reply to a lead by the **replying address**, not
by thread (observed): a reply sent from an address other than the one written
to is attached to whatever lead on that mailbox carries the sender's address —
possibly a different person's, in any campaign on that mailbox — or to no lead
at all, in which case **no `reply_received` fires**. The PRD's assumption that
"email replies arrive from Instantly already tied to the lead we pushed"
(V1-TRI-24) is false at the edge, so two rules hold it:

- **One address, one lead per mailbox.** Provena never enrols the same address
  in two provider campaigns on one mailbox (V1-OUT-71), so a reply attached by
  address is attached to the right person or to nobody, never to the wrong
  person.
- **Unattributed inbound mail is polled.** V1-OUT-80's reconcile reads each
  sending mailbox's inbound mail and creates, for any inbound message not
  attributed to a lead, an inbound `messages` row and a `replies` row with
  `match_status = unmatched`, linked to the mailbox and Role but to no
  candidacy, and hands it to Triage's boundary exactly as a matched reply. No
  enrollment changes; a human links it (V1-TRI-24), and the linking moves the
  enrollment to `replied` through the same path as F2.

**Fails visibly as:** an unmatched email reply appears in Triage's Unmatched
tab — which must therefore accept email as well as LinkedIn (§5 request) —
with the mailbox, subject and time; it never sits silently in the provider's
inbox.

### V1-OUT-88 (new) — the send window and calendar are stored policy

Sends go out Monday to Friday inside one stored window in one stored US
timezone, set explicitly on every provider campaign at creation and resume.
Values (S10): **08:00–16:00 `America/Chicago`**, which is 09:00–17:00 Eastern
and 06:00–14:00 Pacific. Day offsets are calendar days; a follow-up whose day
falls outside the window goes at the next window's opening (documented
provider behaviour), and Provena's follow-up projection counts it on that day.
The window and zone live beside the cap in `sending_policy` and change by
migration.

### V1-OUT-89 (new) — every provider mutation is a claimed effect, reconciled by listing

Campaign create, campaign update, activate, pause, bulk lead add, lead stop,
and webhook create and resume each run inside `claim_provider_effect` keyed on
the durable row they act for, with a reconcile that reads the provider's own
listing to decide whether the effect already happened. An expired claim
reconciles before performing; an ambiguous outcome is marked and left for an
operator. Provider calls never run inside a database transaction.

### V1-OUT-90 (new) — release only to a releasable mailbox

A mailbox receives releases only while it is releasable: warm-up status
`ready`, health at or above the floor, no provider-reported error, provider
campaign `live`, no rate threshold halt. Any of these turning false stops
releases to it at the next run and, for the last three, pauses its provider
campaign and moves its non-terminal enrollments to `paused` with reason
`mailbox_unusable` (or `mailbox_health` for a threshold halt). Members already
released stay on it under V1-OUT-94 until a Member presses Resume or Reassign.

### V1-OUT-91 (new) — Sending owns the member facet from "queued" onward

Publish renders each member's row from a closed facet; Publish owns the rows for
`pending_enrichment`, `linkedin_only` and every `blocked` reason, and **Sending
owns the map from enrollment state and reason to membership status and row
copy for everything from queued onward** (Publish rev 2 §5). The map is the
table in §4·B, and it is the only source of those words: a state the map does
not know renders "Status unavailable" with the raw code, never a guess.
Sending writes only `enrolled` and `completed` on the member itself; every
`blocked` it produces is written with a reason from Publish's list
(`send_check_blocked`, `send_check_unavailable`, `lead_rejected`), and
`email_bounced` is written by Enrichment's command on Sending's call.

### V1-OUT-92 (new) — a worker-callable suppression command, sharing the cascade

The existing `private.apply_company_suppression` takes an active Member as
actor and refuses everyone else; a webhook worker has no Member. Sending adds
**`private.apply_triggered_company_suppression`**, granted to `provena_worker`
only:

- **Inputs:** `p_provider_connection_id` (the actor — the Instantly global
  connection), `p_company_id`, `p_person_id`, `p_contact_method_id` (the
  address, addressed by id; no address text crosses the call), `p_reason`
  (`complaint` only in V1; the closed list is the column's), `p_source_type`
  (`provider_event`), `p_source_id` (the webhook inbox row or the polled
  delivery event), `p_occurred_at`, `p_correlation_id`.
- **Actor:** `actor_kind = 'provider'` on the suppression row, the suppression
  event and the audit row, with the provider connection named as actor; never
  a Member id.
- **Writes:** the same cascade body the Member-actor command runs — one
  `company_suppressions` row or its reactivation, the identifier row, the
  `contact_safety_subjects` lock row, the suppression event, every membership of
  that person at the Company `blocked` with reason `suppressed`, every
  non-terminal enrollment `stopping`, one stop intent per enrollment, one
  redacted audit row (ids, counts, reason; never the address or a name).
- **Outcomes:** `created`, `already_suppressed`, `identifiers_added`,
  `reactivated`, `company_not_found`, `person_not_found`, `invalid_request`,
  each with `stopping_enrollment_count` and `queued_provider_stop_count`.
  Replay on the same `p_source_id` is `already_suppressed` and writes nothing.

Triage's Not Interested button (another slice) keeps calling the existing
Member-actor function with reason `not_interested`; a manual add keeps calling
it with reason `manual`. All three paths run one shared cascade body, so
Sending's change to that body — the real stop intents and `stopping` — reaches
every entry point at once. Publish's migration setting `blocked_reason =
'suppressed'` in that body lands first; this command inherits it.

**Fails visibly as:** a complaint that cannot be applied (connection row
missing, person unresolved) is a dead-lettered inbox item and an operator task
naming the reason; the member is not silently left active.

### V1-OUT-93 (new) — threaded send execution, and its fallback

Sending executes campaign-sequences' V1-OUT-32: steps 2 and 3 are serialised
with an **empty subject**, which threads the follow-up on the previous step.
**Confirmed on the spike (D6's primary path):** step 2 arrived with
`In-Reply-To` and `References` set to step 1's `Message-ID`, subject
`Re: <step-1 subject>`, shown by Gmail as one conversation, with Instantly
quoting the previous message beneath the follow-up the way a human reply would.
No "Re:" is ever composed by Provena, and D6's subject-per-step fallback is not
needed; it stays recorded in decisions.md as the retired alternative.

**Fails visibly as:** a follow-up on the pilot arriving unthreaded in Outlook
(the spike observed Gmail only) is an R1 acceptance failure, recorded in the
readiness dossier.

### V1-OUT-94 (new) — the mailbox is chosen at release; a change of sender is a Member's explicit act

Sending executes campaign-sequences' V1-OUT-34: a member is assigned a mailbox
at the moment they are released, and every step they receive comes from it. The
choice is Provena's: among the Role's releasable mailboxes, the one with the
most remaining allowance today; ties go to the fewest non-terminal enrollments,
then to the mailbox least recently assigned (§4·B). The assignment is written on
the enrollment.

If the mailbox becomes unusable mid-sequence — provider error, health below the
floor, or a threshold halt — its provider campaign is paused and the member's
enrollment moves to `paused` with the reason; the row reads "Paused — mailbox
health" or "Paused — mailbox unavailable" and offers two actions (S8):
**Resume**, once the mailbox is releasable again, continuing on the same
mailbox; or **Reassign** to another releasable mailbox, which the Member
chooses knowing the follow-up will arrive from a different person. Nothing
reassigns automatically. Retiring a Role's sending is already refused while the
campaign is launched or paused; retiring one mailbox is not built and, if
built, must refuse while any enrollment on it is non-terminal.

### V1-OUT-95 (new) — a send records the version serialised into its provider campaign when it was sent

Sending executes campaign-sequences' V1-OUT-35: each step execution stores the
`campaign_version_id` and `campaign_step_id` that produced it. The version
recorded is **the version serialised into that mailbox's provider campaign at
the moment the send was confirmed** — the launched version at enrolment for
members never mid-sequence during an edit, and the resumed version for steps
that go out after a resume re-serialised it (V1-OUT-78). Provena records what it
pushed; it does not infer what the provider read. Reply rate per version
(replied ÷ step-1s sent) is a read Sending exposes from these rows; where it is
shown is campaign-sequences' choice.

---

## 4. Behaviour, without gaps

Each rule is stated so it becomes a test without a further conversation.

### A · Launch as a durable multi-step operation

The four gates, verbatim from `private.launch_campaign` and amended once by
Publish: **a sequence version with at least two steps, each with a non-blank
body and step 1 with a non-blank subject; a client-reviewed tick on that exact
version; at least one warmed mailbox; at least one `email_eligible` member
(Publish V1-OUT-49, counting `email_eligible` only).** The button is disabled
while any is unmet
and the disabled state names the gate; when no mailbox is ready it names the
one closest. Under revised D1 the second gate is also Publish's precondition, so
every member present was published against reviewed copy.

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Launch writes `campaigns.status = launched`, `launched_version_id`, `launched_at`, one provider-campaign row in `queued` per ready mailbox, and one outbox intent, in one transaction. It contacts no provider. Replay on the same idempotency key returns `already_launched`.                                                                                            |
| A2  | The worker, per provider campaign, performs **create → push first release → activate**, each a separately claimed effect keyed on the provider-campaign row and step. A completed step is never repeated on retry; an in-flight step is reconciled by listing the provider's campaigns and leads.                                                                         |
| A3  | Create sets explicitly: exactly one sender account (the mailbox address); the serialised copy (V1-OUT-75); `stop_on_reply` on; link and open tracking off; `insert_unsubscribe_header = false`; the stored send window and timezone; the campaign limit fields at the provider's standard ceiling, recorded as non-governing.                                             |
| A4  | The first release is the ordinary release computation (§C) run once for that mailbox; if it releases zero the step completes with zero and activation proceeds. A provider campaign with no leads is activated so late publishes need no relaunch.                                                                                                                        |
| A5  | Failure at any step: provider-campaign state `failed at <create/serialise/push/activate>` with the closed failure code; the campaign stays `launched`; the card reads "Launching — failed at <step> for <mailbox>: <reason>" with Retry. Retry re-enqueues the intent for that provider campaign only.                                                                    |
| A6  | Launch card states: **Launching** (any provider campaign in `queued/creating/created/activating` and none failed); **Live** (every provider campaign for a ready mailbox `live`); **Partially live — <mailbox> not sending** (at least one live and at least one `failed`, `paused` or `missing`); **Pausing** / **Paused**; **Failed** (none live, at least one failed). |
| A7  | A mailbox reaching `ready` after launch gets a provider campaign created and activated on the next release run, through the same steps and effects.                                                                                                                                                                                                                       |
| A8  | The Launch card shows `effective_daily_cap` as today's summed allowance across releasable mailboxes (ramp-aware), not `cap × mailboxes`.                                                                                                                                                                                                                                  |

### B · Enrollment, mailbox assignment, and the member facet

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1  | At launch, every `email_eligible` member is **queued**: no enrollment row, not at the provider. `pending_enrichment`, `linkedin_only` and `blocked` members are not.                                                                                                                                                                                                                                                                                         |
| B2  | A member that becomes `email_eligible` while the campaign is `launched` or `paused` is queued the moment it does. Nothing relaunches.                                                                                                                                                                                                                                                                                                                        |
| B3  | Queue order is publication time, then membership creation time. Release takes from the head; a member held for no first name (V1-OUT-76) is skipped, not dequeued.                                                                                                                                                                                                                                                                                           |
| B4  | The mailbox is chosen at release, among releasable mailboxes: most remaining allowance today; tie → fewest non-terminal enrollments; tie → least recently assigned. Written on the enrollment as `sending_inbox_id`; changed only by Reassign (B9).                                                                                                                                                                                                          |
| B5  | Release creates the enrollment (`pending`, version = the version serialised into that provider campaign, contact method = the member's selected verified address) and the member moves to `enrolled`, in the transaction before the provider call, after the send-time check (§H6).                                                                                                                                                                          |
| B6  | The bulk add answers with counts only (observed); acceptance of a lead is confirmed by listing the campaign's leads after the push and finding the one carrying that enrollment's `provena_enrollment_id`. That moves the enrollment to `active`, records the provider lead id as its mapping, creates the step executions as `scheduled` with their computed dates, and transitions the candidacy `published → in_sequence` through `transition_candidate`. |
| B7  | A lead the bulk add counts as invalid moves that enrollment to `failed` (`lead_rejected`) and the member to `blocked` with reason `lead_rejected`; one the provider counts as a duplicate within the campaign is `lead_duplicate`, surfaced, not retried. Which input each count refers to is learned from the post-push listing (B6), never assumed from the counts. Other leads in the batch are unaffected.                                               |
| B8  | Two candidacies for one person at one Company can hold two enrollments in two provider campaigns; a reply on either pauses the other as `replied_on_other_role` (§F4).                                                                                                                                                                                                                                                                                       |
| B9  | **Resume** on a `paused` enrollment (reasons `mailbox_unusable`, `mailbox_health`) requires the mailbox to be releasable and continues on it; **Reassign** picks another releasable mailbox, rewrites `sending_inbox_id`, and re-releases the member into that mailbox's provider campaign at their next unsent step. Both are explicit, audited Member actions; nothing resumes automatically.                                                              |
| B10 | "Contacted" for the Roles home stat is the first confirmed send (S12); a HeyReach export never counts. The same definition is Sending's request to sourcing for V1-SRC-18's ninety days (§5).                                                                                                                                                                                                                                                                |

**The member facet Sending owns** (V1-OUT-91). Publish renders these words
verbatim; membership status is what Sending writes on the member.

| Enrollment state · reason                   | Membership status                    | Row copy                                                    | Actions                   |
| ------------------------------------------- | ------------------------------------ | ----------------------------------------------------------- | ------------------------- |
| none · campaign launched, mailbox available | `email_eligible`                     | "Queued · waiting for today's allowance"                    | —                         |
| none · campaign paused                      | `email_eligible`                     | "Queued — campaign paused"                                  | —                         |
| none · no releasable mailbox                | `email_eligible`                     | "Queued — no mailbox can send"                              | —                         |
| none · no usable first name                 | `email_eligible`                     | "Needs attention — no first name"                           | Fix name (person record)  |
| `pending`                                   | `enrolled`                           | "Releasing to <mailbox>…"                                   | —                         |
| `active`                                    | `enrolled`                           | "In sequence · step N of M · from <mailbox>"                | Stop                      |
| `active` · campaign paused                  | `enrolled`                           | "In sequence · paused with campaign · step N of M"          | —                         |
| `paused` · `mailbox_unusable`               | `enrolled`                           | "Paused — mailbox unavailable"                              | Resume · Reassign · Stop  |
| `paused` · `mailbox_health`                 | `enrolled`                           | "Paused — mailbox health"                                   | Resume · Reassign · Stop  |
| `paused` · `replied_on_other_role`          | `enrolled`                           | "Paused — replied on <Role>"                                | Resume · Stop             |
| `stopping`                                  | `enrolled`                           | "Stopping at provider…"                                     | —                         |
| `replied`                                   | `completed`                          | "Replied · in Triage"                                       | —                         |
| `completed_no_response`                     | `completed`                          | "Completed · no response"                                   | —                         |
| `stopped` · `role_archived`                 | `completed`                          | "Stopped — Role archived"                                   | —                         |
| `stopped` · `manual`                        | `completed`                          | "Stopped by <Member> · <date>"                              | —                         |
| `suppressed`                                | `blocked` · `suppressed`             | Publish's copy (V1-OUT-53)                                  | —                         |
| `bounced`                                   | `blocked` · `email_bounced`          | Publish's copy (V1-OUT-54), written by Enrichment's command | Manual export from drawer |
| `failed` · `lead_rejected`                  | `blocked` · `lead_rejected`          | Publish's copy (V1-OUT-53)                                  | —                         |
| `failed` · `lead_duplicate`                 | `blocked` · `lead_rejected`          | Publish's copy; detail "already a lead at provider"         | —                         |
| none · send-time check blocked              | `blocked` · `send_check_blocked`     | Publish's copy (V1-OUT-53)                                  | —                         |
| none · send-time check unavailable          | `blocked` · `send_check_unavailable` | Publish's copy (V1-OUT-53)                                  | —                         |

### C · The cap and the ramp

**What "release" means against Instantly's model.** Instantly holds, per
provider campaign, the leads Provena has pushed and a schedule for each lead's
remaining steps. Provena cannot change when Instantly sends a follow-up already
scheduled; it can only decide when a lead enters. So the day's allowance for a
mailbox is spent twice over: first by the follow-ups Instantly will send from
it today (fixed by earlier releases), then by the new step-1s Provena chooses
to release. The release computation subtracts the first before spending the
second.

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | `allowance(mailbox, day) = min(cap, ramp(mailbox, day), provider_reported_mailbox_cap if lower)`. Cap and ramp values are `sending_policy` rows. The provider figure is display-only unless it is lower, in which case it is honoured and the disagreement displayed.                                                                                                                   |
| C2  | `projected_followups(mailbox, day)` = active enrollments on the mailbox with a `scheduled` step execution whose send day, adjusted to the next window day if it falls outside the window, is `day`.                                                                                                                                                                                     |
| C3  | `remaining(mailbox, day) = allowance − projected_followups − step1_released_today`. Never below zero.                                                                                                                                                                                                                                                                                   |
| C4  | The release worker runs every 30 minutes during the send window (S9), in the policy timezone, and releases `min(remaining, queued)` members per mailbox per run, in one bulk add per mailbox. It never runs outside the window and never releases on a non-window day.                                                                                                                  |
| C5  | Accounting is **per mailbox across everything it sends**: if a mailbox ever serves more than one campaign, the ledger is per mailbox and the allowance is shared. In V1 a mailbox serves exactly one Role's campaign, so the two coincide.                                                                                                                                              |
| C6  | Ramp: sending day N allowance is `min(cap, ramp_start + (N−1) × ramp_increment)`, defaults 10 and 4. N counts window days on which the mailbox had positive allowance, from its first release. Seven or more consecutive calendar days with zero confirmed sends restart N at 1.                                                                                                        |
| C7  | Excess demand queues. The card projects drain as `ceil(queued / mean remaining over the next five window days)` in sending days.                                                                                                                                                                                                                                                        |
| C8  | The ledger stores, per mailbox per day: allowance, projected follow-ups at each run, releases made, confirmed sends. Confirmed sends above allowance raise an operator task and are shown as "over", never clipped.                                                                                                                                                                     |
| C9  | Provena never writes a mailbox's `daily_limit` (a connected account reads 30 by default — observed). The provider campaign's limit fields are set explicitly to the provider's standard ceiling at create and re-asserted at every update, and the row records them as non-governing (S2); when unset they are unreadable through the API (observed), which is why they are always set. |
| C10 | Instantly's own pacing is a 9-minute floor plus up to 5 random minutes between a campaign's sends, per campaign (observed). Follow-ups and step-1s in one provider campaign share that gap, so a mailbox's 30 fit an eight-hour window with little to spare; sends not made by window close carry into the next window's confirmed count, never into a second day's allowance.          |

**Worked example.** Fifty members become eligible on a Monday into a Role whose
one mailbox clears warm-up that morning; sequence at days 0/3/7; window
Mon–Fri.

| Day | Sending day | Allowance | Follow-ups due                               | Step-1 released | Queue after |
| --- | ----------- | --------- | -------------------------------------------- | --------------- | ----------- |
| Mon | 1           | 10        | 0                                            | 10              | 40          |
| Tue | 2           | 14        | 0                                            | 14              | 26          |
| Wed | 3           | 18        | 0                                            | 18              | 8           |
| Thu | 4           | 22        | 10 (Mon's day-3)                             | 8               | 0           |
| Fri | 5           | 26        | 14 (Tue's day-3)                             | 0               | 0           |
| Mon | 6           | 30        | 18 + 8 (Wed d3, Thu d3\*) + 10 (Mon's day-7) | 0               | 0           |

\* Thursday's day-3 falls on Sunday and moves to Monday. Every step-1 is out by
Thursday; the last breakup goes out on the second Monday; no day exceeds its
allowance. With three warm mailboxes the same fifty are released by Tuesday.

### D · Copy hand-off

| Id  | Rule                                                                                                                                                                                                                                                                        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Serialisation input is the version in force: `campaign_steps` ordered by position, canonical HTML bodies, step 1's subject, absolute day offsets.                                                                                                                           |
| D2  | Provena resolves `{sender_first_name}`, `{sender_title}` from the mailbox, `{role_title}` from the Role, `{company_name}` from the Company, in text runs only, per provider campaign. `{first_name}` is rewritten to the provider's lead first-name merge field.            |
| D3  | The composed closing (`composeSenderClosing`) is appended as one paragraph with a line break between its two lines. The account signature at the provider is never set.                                                                                                     |
| D4  | Steps 2 and 3 carry an empty subject (V1-OUT-93, observed to thread). Day offsets become gap delays in days (`delay_unit = days`; minutes and hours also exist — observed) in one named function with a test table (`[0,3,7] → [3,4]`; `[0,5] → [5]`; `[0,1,14] → [1,13]`). |
| D5  | The bulk add carries per lead: email, first name, last name if known, and Provena's enrollment id as the custom payload field `provena_enrollment_id`, which the lead read and the `reply_received` webhook both return (observed). Nothing else about the person crosses.  |
| D6  | A resolved body that still contains any `{…}` token, has any top-level text node (V1-OUT-75, observed to be stripped), or exceeds the provider's documented size, is refused before the push: `failed at serialising copy`.                                                 |
| D7  | The provider campaign records the version id and time of every serialisation. Each step execution copies that version at the moment the send is confirmed (V1-OUT-95).                                                                                                      |
| D8  | Tracking off, `insert_unsubscribe_header = false`, no footer: set at create, re-asserted at every update. Threading via empty subject is observed (V1-OUT-93); Provena never composes "Re:".                                                                                |

### E · In-flight edits

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | Pause: `paused` locally plus one intent; worker pauses each provider campaign as an effect; release suspended immediately on the local status, before confirmation. Card: "Pausing…" → "Paused to edit — nothing is sending".                                                                                                                                                                                                                                                                     |
| E2  | Edits while paused create versions as today; nothing reaches the provider until resume. Publishing into a paused campaign is allowed and is refused by arithmetic while mid-edit (D1, P5); new members queue.                                                                                                                                                                                                                                                                                     |
| E3  | Resume requires the tick on the current version (as today); it writes `launched_version_id = current` and one intent. Worker: re-serialise into each provider campaign (update, preserving leads), then activate, each an effect.                                                                                                                                                                                                                                                                 |
| E4  | Members mid-sequence, copy: remaining steps go out from the resumed version (observed — an edited step 2 reached an already-enrolled lead on the ~20-minute tick). Provena records the version serialised at the time of each send. Sent mail is untouched.                                                                                                                                                                                                                                       |
| E5  | Step count 3 → 2: a member who has not reached step 3 does not receive it; their `scheduled` step-3 execution is `cancelled` on resume and the reconcile confirms no send. Step count 2 → 3: a member who has not passed step 2 receives step 3 on the resumed offsets. Members released after resume get the full resumed sequence. Terminal enrollments are never reopened.                                                                                                                     |
| E6  | Members mid-sequence, timing: a day-offset change reaches them (observed, corrected 03:05 UTC — an enrolled lead was rescheduled about twenty minutes after the update, on the provider's slow tick, not at its next send slot). On resume Provena recomputes every enrolled member's projected follow-up dates from the resumed offsets, and the release ledger (C2) uses the recomputed dates; a step whose new offset is already past is due at the provider's next tick, counted on that day. |
| E7  | Queued members released after resume are enrolled on the resumed version, with its offsets.                                                                                                                                                                                                                                                                                                                                                                                                       |
| E8  | The paused card states the observed behaviour: "Nothing is sending while paused. When you resume, everyone still in the sequence gets this version from their next step." Campaign-sequences' V1-OUT-12 stands as written, with the lag noted (§5).                                                                                                                                                                                                                                               |

### F · Stop on reply

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | `stop_on_reply` is set explicitly on every provider campaign at create and re-asserted at every update.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| F2  | A reply event (webhook or poll) matched by the `provena_enrollment_id` it carries: inbound `messages` row; `replies` row (`unread`, `matched`, no label; `address_differs` flag when the sender is not the enrollment's address); enrollment `active → replied`; remaining step executions `cancelled`; member `completed`; candidacy → `replied` from `in_sequence`, or from `published` if acceptance was not yet recorded; classification intent for Triage. One transaction. Stop-on-reply was observed to be immediate: the lead read completed within the same second as the webhook. |
| F3  | The next reconcile reads the lead, allowing for the observed lag; if the provider shows it still active after that, Provena issues the interest-status stop as an effect and the enrollment is `stopping` until confirmed; two failed confirmations raise an operator task. The `lead_not_interested` echo of Provena's own stop is self-caused (V1-OUT-81).                                                                                                                                                                                                                                |
| F4  | Every other non-terminal enrollment of the same person at the same Company moves to `paused`, reason `replied_on_other_role`, paused at the provider as an effect, and listed on its own Role as "Paused — replied on <Role>" with Resume and Stop (S6). Other Companies are unaffected.                                                                                                                                                                                                                                                                                                    |
| F5  | A reply after `completed_no_response`: F2 without the enrollment change; the enrollment stays completed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| F6  | A reply from a different address than the one sent to reaches Provena only if the provider attached it to a lead; V1-OUT-96 governs the rest. When it does arrive, it is matched by `provena_enrollment_id`, flagged `address_differs`, and recorded with the observed address; no contact method is created or verified by Sending. The reply payload's `step` field names the step the lead was on, not the step replied to (observed), and is recorded as such.                                                                                                                          |
| F7  | Sending never labels, never renders Triage, never sends a reply, never reads a reply for "stop".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

### G · Webhooks

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | One route in the workflows app, addressed by the connection's public id; raw body read once, bounded (64 KiB); `Authorization` compared in constant time against a high-entropy value Provena generated and set on the subscription; 401 with no body otherwise; `Cache-Control: no-store`.                                                                                                                                                                                                                                                                                                                                                    |
| G2  | Accepted delivery → `webhook_inbox` row: payload, SHA-256, provider event type verbatim, received time, verification time, dedupe identity = Instantly's event id (stable per delivery — observed in the delivery log; carried on the delivery where present), else a fingerprint over (event type, provider timestamp, provider campaign id, lead address, email id, step). Then 2xx.                                                                                                                                                                                                                                                         |
| G3  | A delivery whose dedupe identity already exists is acknowledged 2xx and not stored. A failed delivery is retried by the provider one hour later (observed); the retry carries the same event id and is deduped the same way.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| G4  | Processing is a separate worker per inbox row, retried on the domain's schedule (8 attempts), dead-lettered to an operator task. Reprocessing a row is idempotent: every effect it produces is keyed on the row or on the provider ids it carries.                                                                                                                                                                                                                                                                                                                                                                                             |
| G5  | Ordering: effects are applied against the enrollment's current state, not the event's arrival order. A reply before its `sent` still stops; a `sent` after `replied` records the send and changes nothing else; a bounce after `replied` records the delivery event and invalidates the address but does not reopen the enrollment.                                                                                                                                                                                                                                                                                                            |
| G6  | Closed set of effects, event names as observed: `email_sent` → step execution `sent`, outbound message, delivery event, ledger confirmed send, first-send freeze, contacted; `reply_received` → §F; `email_bounced` (hard; observed 6 s after the send) → §H1, (soft, if ever distinguished) → delivery event only; spam complaint (name not yet observed) → §H3; `campaign_completed_for_lead_without_reply` → §I2; `campaign_completed` → informational, no effect; `lead_not_interested` → confirmation of Provena's own stop when it matches one, else operator task; `account_error` (not yet observed) → §K5. Anything else → V1-OUT-81. |
| G7  | Provena creates the subscription at first launch as an effect (per workspace, the required event types only, the generated header), records its id, and verifies it exists and is enabled on every reconcile; disabled → resume effect + operator task.                                                                                                                                                                                                                                                                                                                                                                                        |
| G8  | Every processing outcome (`applied`, `duplicate`, `unknown_event`, `unmatched`, `failed`) is telemetry with the event type and outcome and no payload content.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| G9  | Inbox rows are retained per the existing retention column; provider activity retention (three days) is never relied on.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### H · Bounce, complaint, and the send-time check

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Hard bounce (D7, P12, E14): enrollment → `bounced`; remaining executions `cancelled`; delivery event `bounced`; ledger bounce count; then **call Enrichment's invalidation command** (§4·L there) with contact method id, membership id, observation time, delivery event id, correlation id. Sending writes neither `contact_methods` nor membership status. Idempotent on the provider message id. |
| H2  | Soft bounce: delivery event only; enrollment, address and member unchanged; the provider retries. The spike observed only a hard bounce (`email_bounced`, a 550, 6 s after the send); until the provider is observed to distinguish (§7), every `email_bounced` is hard.                                                                                                                             |
| H3  | Spam complaint (S4): delivery event of kind complaint; ledger complaint count; `apply_triggered_company_suppression` (V1-OUT-92) with reason `complaint`, actor the provider connection, source the inbox row; then V1-OUT-82's cascade.                                                                                                                                                             |
| H4  | Triage's Not Interested (another slice) calls the existing Member-actor `apply_company_suppression` with reason `not_interested`; a manual add calls it with `manual`. Both run the same cascade body as H3. Sending does not read reply text to detect "stop".                                                                                                                                      |
| H5  | Every entry point writes `blocked_reason = 'suppressed'` on the person's members (Publish's fix, V1-OUT-53) and the real `queued_provider_stop_count`.                                                                                                                                                                                                                                               |
| H6  | Send-time check (V1-SRC-20): per member, in the release transaction, `checkCompanySuppressionAtSend` against the Company's active suppressions by person id, email and LinkedIn URL, writing a `contact_safety_checks` row (`phase = send`). Blocked → member `blocked` / `send_check_blocked`, not released. Check unavailable → `blocked` / `send_check_unavailable`, fail closed.                 |
| H7  | Belt: every reconcile compares each live provider campaign's active leads against the Company's active suppressions; any match is stopped as an effect and raised as an operator task, because it means H3–H6 missed.                                                                                                                                                                                |
| H8  | No provider blocklist is written (S5). The workspace blocklist is cross-Company; suppression is per Company.                                                                                                                                                                                                                                                                                         |
| H9  | Normalisation: the address written to `contact_methods.normalized_value` by Enrichment and the address compared at H6 use the one email normaliser in `packages/domain` that suppression already uses. A mismatch here is a silent miss and is a Sending acceptance test.                                                                                                                            |

### I · Completed — no response

| Id  | Rule                                                                                                                                                                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| I1  | When the last step's execution is confirmed `sent` and the enrollment is `active`: enrollment → `completed_no_response`, `completed_at` = the send's confirmed time; member → `completed`.                                                                                                         |
| I2  | The provider's `campaign_completed_for_lead_without_reply` event (observed name) is a confirmation and produces the same outcome idempotently; it is not required. The provider's lead `status` is `completed` for replied and unreplied leads alike (observed) and is never used to decide which. |
| I3  | Pipeline state stays `in_sequence` (S7); the Members table and the Candidates tab show the disposition "Completed · no response" from the enrollment.                                                                                                                                              |
| I4  | Runway = queued + non-terminal enrollments. Exhausted = terminal enrollments. Both are shown on the Outreach tab with the projected drain (C7). Nothing returns an exhausted member to the Ready pool.                                                                                             |
| I5  | Roles home "Contacted / In-sequence" (B-A1-READ): Contacted = members with at least one confirmed send (S12); In-sequence = non-terminal enrollments. LinkedIn-only members and HeyReach exports never count as contacted; a synced LinkedIn reply may count later (Triage).                       |

### J · Observability

| Id  | Rule                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| J1  | Per mailbox, from the first confirmed send: sends, hard bounces, spam complaints, as running counts and as trailing-seven-day windows; rates derived, never stored. There is no unsubscribe count (S4).                                                                   |
| J2  | Shown on each mailbox card ("Since first send: 212 sent · 1.4% bounced · 0.0% complaints") and rolled up on the Settings Instantly card across all mailboxes; when halted, both show the rate that tripped.                                                               |
| J3  | Thresholds are stored settings (S11): bounce 2.0%, complaint 0.10%, minimum 50 sends in the window. Crossing either: V1-OUT-84's halt, members "Paused — mailbox health", operator task naming the rate and "review the warm-up floor before onboarding a second client". |
| J4  | Resuming a halted mailbox is an explicit, audited Member action on the mailbox card that lifts the halt and resumes its paused enrollments. It does not change a setting.                                                                                                 |
| J5  | Reply rate per campaign version (replied ÷ step-1s confirmed sent) is a read Sending exposes from step executions and replies; campaign-sequences decides where it is shown.                                                                                              |
| J6  | Telemetry per provider call and per webhook processing outcome carries method, outcome, code, buckets and correlation id; never an address, name, subject or body.                                                                                                        |

### K · Archive and retire interactions

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | `roles_archive_stops_campaign` keeps its behaviour. Sending consumes a stop intent that the Role archive command (Owner A, §5) appends in the same transaction; the worker pauses every provider campaign and stops every non-terminal enrollment (`role_archived`).                                                                                                    |
| K2  | Un-archiving does not resume the campaign or any enrollment. The Launch button returns and re-evaluates every gate; because K1 has moved every enrollment to `stopped` (member `completed`), only still-queued `email_eligible` members satisfy the fourth gate, and a Role with none needs a fresh publish before it can relaunch.                                     |
| K3  | `retire_role_sending` keeps refusing `campaign_live` and `has_sent`. `has_sent` becomes true from the first confirmed send because Sending writes the outbound message with `sender_sending_inbox_id`.                                                                                                                                                                  |
| K4  | Retiring one mailbox is not built. If built, it must refuse while any enrollment on it is non-terminal and while its provider campaign is `live`.                                                                                                                                                                                                                       |
| K5  | A mailbox the provider reports banned, suspended or in error, or whose health falls below the floor: releases stop; its provider campaign is paused as an effect; its non-terminal enrollments move to `paused` (`mailbox_unusable`) and read "Paused — mailbox unavailable" with Resume · Reassign · Stop (S8). Recovery of health does not resume anything by itself. |
| K6  | `set_campaign_client_review` and `save_campaign_sequence` keep their `campaign_live` / `campaign_locked` refusals; Sending adds none.                                                                                                                                                                                                                                   |

### L · Provider failure states

| State                     | Trigger                                                                                                                                                    | Where it lives                      | What the CPL sees                                                                  | What happens next                                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider_not_configured` | No `INSTANTLY_API_KEY`                                                                                                                                     | Connection row; provider campaign   | "Launching — failed at creating campaign: Instantly is not configured"             | Terminal until configured; Retry after configuration                                                                                                                                      |
| `provider_unauthorized`   | 401/403                                                                                                                                                    | Connection row `disconnected`       | Settings card "Disconnected — key refused"; Outreach "Not sending — connection"    | All release halts; operator task; no retry until the probe succeeds                                                                                                                       |
| `provider_rate_limited`   | 429                                                                                                                                                        | Effect, transient                   | "Delayed — provider rate limit" on the affected step                               | Retry after 60 s (no `Retry-After` observed); release resumes next run                                                                                                                    |
| `provider_unavailable`    | 5xx, timeout classified transient                                                                                                                          | Effect, transient                   | "Delayed — provider unavailable"                                                   | Inngest retry; exhausted → `failed at <step>` with Retry                                                                                                                                  |
| `ambiguous`               | Response lost after a mutation                                                                                                                             | Effect `ambiguous`                  | "Needs an operator — provider response lost"                                       | Never re-performed; operator reconciles by listing and settles                                                                                                                            |
| `campaign_missing`        | Reconcile cannot find the provider campaign                                                                                                                | Provider campaign                   | "Not sending from <mailbox> — campaign missing at provider"; card "Partially live" | Release halts for that mailbox; enrollments `paused` (`mailbox_unusable`); operator task; never auto-recreated                                                                            |
| `account_missing`         | Reconcile cannot find the mailbox account                                                                                                                  | Mailbox `failed`                    | "Mailbox missing at provider"                                                      | As K5                                                                                                                                                                                     |
| `lead_rejected`           | Bulk add marks the input invalid                                                                                                                           | Enrollment `failed`                 | Publish's `lead_rejected` copy                                                     | Member stays `blocked` with the provider's reason shown; no V1 path corrects an address (Enrichment V1-OUT-64); the only recovery is a future re-publish after the address record changes |
| `lead_duplicate`          | Bulk add counts the address as a duplicate within that provider campaign (observed: dedupe is per campaign only)                                           | Enrollment `failed`                 | Publish's `lead_rejected` copy with detail "already a lead at provider"            | Operator task; not retried; reconcile by listing decides whether an earlier enrollment already owns the lead                                                                              |
| `reply_unattributed`      | Inbound mail on a sending mailbox that the provider attached to no lead (observed: replies match by address)                                               | `replies` row `unmatched`; Triage   | Triage Unmatched tab entry with mailbox, subject, time (V1-OUT-96)                 | A human links it; no enrollment changes until then                                                                                                                                        |
| `webhook_disabled`        | Subscription reported disabled                                                                                                                             | Connection row `degraded`           | Settings card "Webhooks disabled — polling only"                                   | Resume effect; operator task; polling carries ingress                                                                                                                                     |
| `serialisation_refused`   | Resolved copy still carries a token or exceeds bounds                                                                                                      | Provider campaign `failed`          | "Launching — failed at serialising copy"                                           | Terminal; fix the copy (pause / edit / resume)                                                                                                                                            |
| `stop_unconfirmed`        | Interest-status stop accepted (202), lead still active and its next step window not yet passed after two reconciles                                        | Enrollment `stopping`               | "Stopping at provider…" then operator task                                         | Operator settles at the provider; lead deletion is not a path (observed 400)                                                                                                              |
| `invalidation_mismatch`   | Enrichment's command answers `selection_mismatch` / `status_conflict` — not `already_terminal`, the expected bounce-after-reply case, which raises nothing | Enrollment `bounced`; operator task | Publish's bounce copy if the pair was written, else "Status unavailable"           | Address is invalidated regardless; operator reconciles the member                                                                                                                         |

---

## 5. Contract with sibling projects

**Consumes from Publish (rev 2).** `campaign_memberships` rows on the Role's
campaign; `email_eligible` as the only status Sending releases; publication
order as queue order; the `published_members` gate counting `email_eligible`
only (V1-OUT-49); the `published` transition already made, so Sending performs
exactly `published → in_sequence` and `in_sequence → replied` (with the
`published → replied` fallback of F2); the closed `blocked_reason` list
(V1-OUT-53), from which Sending writes `send_check_blocked`,
`send_check_unavailable` and `lead_rejected` and nothing else; and the row copy
for every `blocked` reason and for `email_bounced`. **Hands to Publish:** the
member facet map in §4·B (V1-OUT-91), rendered verbatim; `enrolled` and
`completed` on the member; "Queued" as the word for an `email_eligible` member
on a launched or paused campaign.

**Consumes from Contact Enrichment (rev 2).** One `contact_methods` row per
eligible member — `personal`, `verified`, not invalidated — referenced by
`selected_contact_method_id`, normalised with the domain package's email
normaliser; the person's usable first name. **Calls:** the invalidation command
(§4·L there) on every hard bounce, with ids only; it ends the member `blocked` /
`email_bounced` with the selection cleared, and counts the bounce as a
verification miss in Enrichment's own figure. Sending writes neither
`contact_methods` nor membership status on a bounce, and never calls it for a
soft bounce.

**Hands to Triage (V1-TRI-1 boundary).** For every reply: the inbound message
with provider ids, the `replies` row unread and matched, the enrollment and
candidacy in `replied`, and a classification intent. Triage's Not Interested
calls the existing Member-actor `apply_company_suppression` with reason
`not_interested` and gets the confirmed provider stop from the shared cascade;
Triage's Reply and the V1-SCH-2 intro on the same thread through
`POST /emails/reply` are Triage's, and this document only records that the
thread and message ids they need are stored. **Request of the Triage slice:**
the Unmatched tab must accept **email** replies as well as LinkedIn ones
(V1-OUT-96) — Instantly matches replies by address, so a candidate answering
from another address can arrive attached to no lead; V1-TRI-24's "only LinkedIn
replies land here" is amended accordingly, and linking an email reply moves the
enrollment to `replied` through F2.

**Requests of campaign-sequences.** Its V1-OUT-12 states "members mid-sequence
receive their remaining steps from the new version once the campaign resumes"
as fact; the spike confirmed it for both timing and copy, with a lag of about
twenty minutes on the provider's tick (V1-OUT-78). Campaign-sequences keeps
V1-OUT-12 as written and adds the lag ("within about half an hour of
resuming"); its paused-card sentence may now make the in-flight claim (§4·E8).
Threading is confirmed (V1-OUT-93), so
V1-OUT-32 stands as written.
**And V1-OUT-34**, which says a
member "is never moved to another mailbox", is amended to permit exactly one
exception (S8, the product owner's decision): an explicit, Member-initiated
**Reassign** of enrollments paused for `mailbox_unusable` or `mailbox_health`
to another releasable mailbox, audited, with the sender change acknowledged in
the confirm dialog. The system never moves a member; a person may, once,
knowingly.

**Requests of Owner A.** (1) The Role archive command, when built, appends
Sending's stop intent in the same transaction as the archive (V1-OUT-85). (2)
V1-SRC-18's "contacted" is defined as the first confirmed send (S12), never a
HeyReach export; the read Sending exposes for the Roles home uses the same
definition (I5). (3) A stated normal form for `person_identifiers` LinkedIn
URLs, as Enrichment also asks, so the send-time check's LinkedIn match resolves.

**Shares with the shipped sending infrastructure.** `sending_policy` gains the
ramp, window, and threshold settings beside the cap; `company_suppressions.reason`
gains `complaint` and retires `bounce` and `unsubscribe` (nothing writes either
under D7/S4); `message_delivery_events.status` gains `complained` and retires
`unsubscribed`; `reconcile-provider-v1` gains the
campaign/lead/subscription reads or a sibling function does; the connection row
gains `degraded` for a disabled webhook; the generic outbox lane claims the new
intents; the effect store gains campaign, lead, stop and webhook resource types
beside `dfy_domain` and `email_account`; the shared suppression cascade body
gains real stop intents, and Publish's `blocked_reason = 'suppressed'` fix lands
in it first.

---

## 6. Deliberately not in scope

- **Triage's inbox UI**, labelling, the Not Interested / Decline / Submit
  buttons, the compose box, `POST /emails/reply`, and the V1-SCH-2 intro.
  Sending records the reply and stops.
- **HeyReach** — the LinkedIn-only export, the read-only reply sync, Unmatched.
- **Multiple campaigns per Role.** One provider campaign per mailbox is an
  implementation of one Provena campaign, not a second campaign.
- **Analytics** beyond the counts and rates named in §J. No charts, no funnels.
- **Per-candidate personalisation** (cut with V1-OUT-29) and per-sender copy
  variants.
- **Operator UI for ambiguous effects.** A runbook entry and an operator task
  suffice for V1; a screen waits for volume.
- **A hiring manager's own mailbox** as sender (V1-OUT-3's open question).
- **Changing the cap, ramp, window or thresholds from the UI.** They are
  migrations.
- **V1-TRI-13 "use my other email"** — the provider path is unresolved; Triage
  owns the manual workflow.
- **CSV do-not-contact import** (V1-INT-15) — Publish/Company-owned; Sending
  only reads the list it produces.
- **Any unsubscribe mechanism** — footer, header, link, or event (S4).
- **Instantly's workspace blocklist** (S5).
- **New pipeline states** for completed — no response or bounced (S7).

---

## 7. Open items, and what the spike answered

Every product decision the first draft left open is closed in
`docs/plans/outreach/decisions.md` S0–S12 and applied above. The 2026-09-06 spike
(`docs/plans/outreach/instantly-spike-findings.md`, complete 03:15 UTC) answered
every design-changing question. What remains is an observation not yet made;
each item says what changes under each outcome so nothing waits on it.

1. **Spam complaint event** (V1-OUT-22, §4·H3). Cannot be produced on a
   throwaway account. Name and payload unknown; until observed, H3 is keyed on
   whatever event the provider documents for a complaint and V1-OUT-81 catches
   a renamed one.
2. **`lead_unsubscribed`** (V1-OUT-81). Cannot occur without an unsubscribe
   mechanism (S4); if the provider ever emits one it is an unknown event.
3. **`account_error`** (§4·K5). Not producible on demand; the reconcile's
   account read (already live) is the fallback signal.
4. **Soft bounce** (§4·H2). Only a hard 550 was observed. If the provider never
   distinguishes, H2 is deleted.
5. **Warm-up series and health floor** (R1). Unchanged: needs the pilot order.
6. **Weekend deferral** (V1-OUT-88). The window fields were set but a weekend
   did not fall inside the spike; the projection's next-window rule is
   documented, not observed.
7. **Plan quotas.** Campaign and lead count limits at thirty Roles × three
   provider campaigns; not probed.
8. **429 headers.** Whether `Retry-After` accompanies a rate limit; none was
   provoked. Until observed, the 60-second retry in §4·L stands.

### Verify at Instantly — status after the spike

Ticked items were observed on 2026-09-06 against an operator-owned mailbox;
the observation is in brackets. Unticked items are still to observe. Neither
of the two design-changing items (threading, webhook shape) remains open.

- [ ] **R1 status.** Place the pilot Google DFY order, record the first warm-up
      series, and confirm the health floor of 70 against it. _(Not run; the
      spike used a connected operator mailbox with warm-up off.)_
- [x] **Threading.** _CONFIRMED: step 2 arrived with `In-Reply-To` and
      `References` set to step 1's `Message-ID`, subject `Re: …`, one Gmail
      conversation, previous message quoted beneath; held again on the second
      campaign. Outlook not checked._
- [x] **Webhook entitlement and shape.** _OBSERVED: subscription created with
      one call (`all_events`); caller-chosen `Authorization` delivered verbatim;
      payload keys `event_type`, `timestamp`, `campaign_id`, `campaign_name`,
      `lead_email`, `step`, plus on `reply_received` `email_account`,
      `email_id`, `reply_html`, `reply_text`, `reply_subject`, `is_first`,
      `variant`, `workspace` and the lead's custom payload
      (`provena_enrollment_id`); event names `email_sent`, `email_bounced`,
      `reply_received`, `campaign_completed_for_lead_without_reply`,
      `campaign_completed`, `lead_not_interested`, `test_event`; every delivery
      has a stable id in the delivery log with `success`, `retry_count`,
      `will_retry`, `timestamp_next_retry`; a failed delivery is retried one
      hour later._ Still unobserved: spam complaint, `lead_unsubscribed`,
      `account_error`, what disables a subscription and whether resume works.
- [x] **Campaign and lead idempotency.** _OBSERVED: same name twice → two
      campaigns (store the id, reconcile by listing); same email twice in one
      campaign → `duplicated_leads: 1`, not added; same email in a second
      campaign → accepted (dedupe is per campaign only); bulk add returns
      counts (`leads_uploaded`, `duplicated_leads`, `invalid_email_count`,
      `in_blocklist`, `skipped_count`), not ids._
- [x] **Leads into a running campaign.** _OBSERVED: a lead added to an active
      campaign gets step 1 scheduled with no re-activation; a lead added to a
      campaign Instantly labels `completed` is accepted, receives step 1 ~3.5
      minutes later with no activate call, and the campaign reads active again —
      `completed` is a derived label. Lead read returns `status`,
      `status_summary.lastStep` (`stepID`, `timestamp_executed`),
      `timestamp_last_contact`, `email_reply_count` and the custom payload._
- [x] **Per-campaign pacing.** _OBSERVED: minimum gap 9 minutes plus up to 5
      random between a campaign's sends; per campaign, not per account (two
      campaigns on one mailbox sent 33 s apart). No sending-gap field on the
      account object. `delay_unit` accepts minutes, hours, days._ Still
      unobserved: weekend deferral by the schedule fields.
- [x] **Campaign limit fields and account default.** _OBSERVED: `daily_limit`
      / `daily_max_leads` are absent from the campaign read when unset and
      present when set (50/50 shown in the UI); a connected account reads
      `daily_limit: 30` by default. S2 confirmed as the only safe choice._
- [x] **In-flight delay edit.** _OBSERVED (corrected 03:05 UTC): PATCHing
      sequences on an active campaign is accepted (200, stays active); the
      already-enrolled `+nofirst` lead, enrolled under hour delays and
      originally due ~03:35, received step 2 at 03:02:11 — about twenty minutes
      after the PATCH to minute delays. Instantly re-evaluates enrolled leads
      on a slow tick (≈20 min), not at the next send slot; delay edits DO reach
      in-flight leads, with lag._
- [x] **In-flight copy edit.** _OBSERVED (spike complete 03:15 UTC): step 2,
      PATCHed after the lead was enrolled, went out reading "Step 2 follow-up.
      [edited]" on the same ~20-minute tick as the delay change. Copy edits
      reach in-flight leads from their next step on._
- [x] **Stop semantics.** _OBSERVED: interest-status update → 202; lead reads
      `lt_interest_status: -1`; the next step window passed with no send and
      the lead later read completed — durable; the provider fires a
      `lead_not_interested` webhook for our own write. `DELETE /leads/{id}` →
      400 — not a stop path. `stop_on_reply` fired on a reply to step 2:
      `email_reply_count: 1`, status completed, within the same second as
      `reply_received`._
- [x] **Reply matching.** _OBSERVED: replies are attached by the replying
      address, not by thread — a reply from the base address to a `+alias` lead
      attached to the base-address lead in a different campaign on the same
      mailbox, and the `+alias` lead went on to step 3 and fired
      `campaign_completed_for_lead_without_reply`. `reply_received` carries the
      lead's custom payload, so matching is by `provena_enrollment_id`. The
      payload's `step` is the step the lead was on, not the step replied to.
      Lead status lagged the webhook by ~40 s._
- [x] **Bounce.** _OBSERVED: `email_sent` then `email_bounced` 6 s later for a
      non-existent address (550). Hard-bounce webhook exists and is fast._
      Still unobserved: soft bounce; spam complaint reporting.
- [x] **Body rendering.** _OBSERVED: text nodes outside an element are stripped;
      `<p>`-wrapped bodies render every line. The campaign-sequences document
      model already produces element-wrapped HTML._
- [x] **Merge fields.** _OBSERVED: the token is `{{firstName}}` (rendered "Hi
      Test"); with no first name on the lead it renders as nothing — no literal
      leaks. Provena's no-first-name rule (V1-OUT-76) stands as its own._
- [ ] **Rate limits in practice.** Whether bulk add, campaign update and lead
      listing return `Retry-After` on 429. _(No 429 was provoked.)_
- [ ] **Plan quotas.** Campaign count and lead count limits on Hyper Growth
      against three provider campaigns per Role at thirty Roles.

One Provena-side note from the spike, not an Instantly item: the operator's own
domain showed `SPF: NONE` / `DMARC: FAIL` at Gmail. DFY domains are unaffected
(Instantly provisions their DNS), but `useprovena.ai` needs both records before
any reply is sent from it.
