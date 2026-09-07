# Publish — requirements

| Field                    | Value                                                                          |
| ------------------------ | ------------------------------------------------------------------------------ |
| Status                   | `Final — requirements signed off by the product owner 2026-09-06 (revision 3)` |
| Owner                    | Tharsihan (Engineer B)                                                         |
| Target                   | V1 — PRD §3.4 "Publishing & sending"                                           |
| Amends                   | V1-OUT-16, V1-OUT-18 (the flag half), V1-OUT-19                                |
| Adds                     | V1-OUT-40…54                                                                   |
| Sibling projects         | Contact Enrichment (V1-OUT-55…69), Sending (V1-OUT-70…96)                      |
| Decisions applied        | D1 (revised), D3, D7, P1–P12 in `docs/plans/outreach/decisions.md`             |
| Verified repository base | `5f00f87b61d2691236bd12d5a27bd71c001c7aee`                                     |
| Last verified            | `2026-09-06`                                                                   |

Architecture review amendments, 2026-09-06: the product-owner signoff and
revision-3 product decisions remain unchanged. This copy folds in the reviewed
implementation corrections from [architecture revision 4](./architecture.md):
membership-sourced pipeline events, serialized gates/replay, normalized suppression
in both directions, immutable export upload/commit ordering, truthful unknown
outcomes, and generation-fenced enrichment recovery. These are mechanism and
failure-state clarifications; no feature is implemented by these documents.

This document is the requirements input for the Publish slice. It is not a
delivery plan: it defines behaviour precisely enough that an architecture and a
delivery graph can be written from it without a further conversation. The
product owner's settled decisions — D1 as revised on the evening of 2026-09-05,
D3, D7 and the closed Publish decisions P1–P12 — are baked in and are not
re-opened here. Revisions 2 and 3 resolve every Publish finding in
`docs/plans/outreach/review-round-1.md` and `review-round-2.md` and adopt the
shared vocabulary: a row in
`campaign_memberships` is a **member**; a member released to Instantly is an
**enrollment**; an `email_eligible` member on a launched or paused campaign with
no enrollment is **queued**; a mailbox that passed warm-up is **ready**; an
enrichment miss is **LinkedIn-only**; a post-bounce member has **no deliverable
email**.

`docs/PRD.md` §3.4 "Publishing & sending" is stale where it disagrees with this
document. Fold this back into the PRD when the slice lands.

---

## 1. What publishing is, and where it sits in the life of a campaign

A Role's campaign has three parts: the sequence, the copy, and its members. The
first two are live. This slice builds the third.

**Publishing is the moment a CPL says "these people, into this campaign".** The
review queue produces a Ready pool — every candidate the CPL approved for the
Role. Approving someone does nothing to them: no money is spent, nobody is
contacted, they simply wait. Publishing is the separate, deliberate act of
picking some or all of them and confirming. It is the third of the PRD's hard
gates ("explicit publish — no candidate is ever emailed automatically just
because they were approved"), and it is the only way anyone ever becomes a
member of a campaign.

Three things happen the instant the CPL confirms, all together or not at all:

1. Each chosen candidate becomes a **member** of the campaign, in a state that
   says "we do not have an email for this person yet".
2. Each candidate's pipeline state moves from CPL-Approved to **Published**, with
   a timestamped event naming the batch that did it.
3. A request for **contact enrichment** is queued — one durable record that says
   "find and verify a personal email for the members of this batch". The
   request is written to PostgreSQL first; nothing calls a provider inside the
   click.

Then the CPL watches. Over the next minutes each member resolves to one of two
outcomes: **email eligible** (a verified personal address was found — this
person will enter the email sequence when the campaign launches) or
**LinkedIn-only** (no verified address — this person never enters the email
sequence and is exported to HeyReach instead, where the CPL runs LinkedIn
outreach by hand). A third outcome, **blocked**, is rare and always names why —
the person was suppressed after they were approved, or a later step found
something that stops them. And later, once mail is flowing, a fourth
presentation can appear: **no deliverable email**, the member whose verified
address bounced. That person is not LinkedIn-only and is not exported
automatically; the CPL decides.

**Where publishing sits.** The order is the PRD's: the CPL walks the hiring
manager through the copy and marks the sequence client-reviewed → the CPL
publishes → enrichment finds addresses → the CPL launches. Publishing requires
three things and only three (D1, revised): the Role Brain is approved at its
exact current version, the campaign's current sequence version is non-null and its client-review pointer
equals that version — the same operand Launch uses — and the campaign is not
archived. Publishing is **not** gated by a ready mailbox: warm-up gates Launch
only. So enrichment still runs while the domain warms, and by the time the first
mailbox is ready the Launch card already knows how many members have a
deliverable email. What the revised order buys is that no money is spent finding
addresses for a campaign whose words the client has not yet read, and that
LinkedIn-only candidates surface only after the copy is reviewed — accepted.

Publishing spends enrichment money but contacts nobody. Launch is what contacts
people, and Launch keeps every hard gate.

Publishing repeats. Sourcing keeps approving, the pool refills, and the CPL
publishes another batch whenever the campaign needs more people — before launch,
while the campaign is running, or while it is paused. The client-review
arithmetic still applies to every batch: a CPL who has paused to edit the copy
cannot publish until the edited version is re-ticked, because the pointer no
longer equals the current version. A batch published into a running campaign is
enriched exactly the same way, and its email-eligible members join the queue and
are released under the daily cap without anything being re-launched. That
hand-off belongs to Sending; this document only promises that the members are
there, in the right state, for Sending to pick up.

Two things publishing is not. It is not the review queue: it consumes the Ready
pool and does not build the screen that fills it. And it is not enrichment or
sending: it hands a batch to Contact Enrichment and a set of email-eligible
members to Sending, and it consumes their status updates back into one table
the CPL reads. The contract with both is in §5.

**One dependency to be honest about.** No live row reaches the Ready pool today,
because the CPL review queue is fixture-backed and `open_candidacy` is granted
to nobody. Publish is built and tested against seeded `cpl_approved`
candidacies (the development seed creates thirty-one) and against pgTAP and
Playwright fixtures that insert candidacies directly. The first real batch will
be published from real approvals only when the sourcing and review slices land;
nothing in this document waits on them, and nothing in it builds them.

---

## 2. The objects, in plain words

**Ready pool.** The Role's candidates whose pipeline state is exactly
`cpl_approved`. It is a query, not a table: the DDL already indexes it
(`candidacies_ready_pool_idx`). A candidate leaves the pool by being published
(state becomes `published`) and by no other path this slice builds. Rejected,
surfaced and already-published candidates are not in it. A candidate who was
approved and then suppressed stays in it, disabled, with the reason and who
suppressed them and when (P3); V1 has no pipeline state for that case.

**The client-review pointer.** The campaign stores which exact sequence version
the CPL attested the hiring manager reviewed (V1-OUT-28). It is a pointer, not a
boolean: a save appends a version and the pointer stops matching. Publish reads
it exactly as Launch does — "a current version exists and the reviewed pointer equals it" —
and refuses when it does not. Two null pointers are never client review.

**Batch.** One publication — one confirm click — recorded as one row in the
precreated `app.campaign_publication_batches`: who confirmed, when, into which
campaign, against which sequence version, under which idempotency key. The row
is the proof that a human did this. Every member points at the batch that
created it, and every Published pipeline event names its membership as its source;
that membership points back to the batch.

**Member.** One candidacy inside one campaign, recorded in the precreated
`app.campaign_memberships`. A candidacy is a member of its Role's campaign at
most once, ever (`unique (campaign_id, candidacy_id)`); there is no un-publish
and no re-publish in V1. A member carries a status, the moment it was published,
the client-reviewed version it was published against (P1), and — once
enrichment resolves — either the contact method it will be emailed at or the
moment it became LinkedIn-only.

**Member status.** The precreated enum `app.campaign_member_status`:

| Status               | Written by                       | Means, to the CPL                                                   |
| -------------------- | -------------------------------- | ------------------------------------------------------------------- |
| `pending_enrichment` | Publish                          | We are finding this person's email.                                 |
| `email_eligible`     | Contact Enrichment               | Verified personal email found; enters the email sequence at launch. |
| `linkedin_only`      | Contact Enrichment               | No verified email; never emailed; export to HeyReach.               |
| `blocked`            | Suppression, Enrichment, Sending | Cannot be contacted by email; the reason is stored and shown.       |
| `enrolled`           | Sending                          | In the email sequence.                                              |
| `completed`          | Sending                          | Finished the sequence, or stopped.                                  |

Publish writes only the first. It reads and displays all six. `blocked` always
carries a reason from the closed list Publish owns (V1-OUT-53).

**LinkedIn-only.** A member status, not a pipeline state. A LinkedIn-only
member's candidate stays `published` in the pipeline until a reply arrives
(the state machine already carries `published → replied` for exactly this
case). "LinkedIn-only" is a fact about how we can reach a person, not about
where they are in the funnel.

**No deliverable email.** The presentation of a member whose verified address
hard-bounced (D7, P12). The address is invalidated, not the person; nobody is
suppressed. Contact Enrichment owns the command that does this and Sending calls
it; the member ends `blocked` with reason `email_bounced`, and Publish renders
that pair as "Email bounced — no deliverable address" — never as LinkedIn-only,
never in the automatic HeyReach export set. The CPL may add such a person to an
export by hand from the candidate drawer.

**Export.** One HeyReach CSV, recorded as one row in the precreated
`app.exports` (`type = 'heyreach_candidates'`, a `format_version`, the member who
made it, and a pointer to the stored file) plus one `app.export_rows` row per
member it contained, each snapshotting the LinkedIn URL that went out. An export
is a stored record the CPL can download again, not a transient download.

**The Launch gate.** `private.launch_campaign` already has a fourth operand,
`published_members`, and the Launch card already renders its row. Today it
counts every membership regardless of status and can never pass because nothing
writes memberships. This slice makes it pass — and changes what it counts.

---

## 3. Requirements

### V1-OUT-16 (amended) — publishing is an explicit, per-batch act on the Outreach tab

From the Outreach tab, an active Member opens the Ready pool, selects candidates
— all of those listed, or a hand-picked subset — and confirms. Only then do those
candidates belong to the campaign. Approving a candidate in the review queue
never publishes anyone, never enriches anyone and never emails anyone.

**What changed.** Two clarifications. "All of them" means every candidate the
dialog is showing at the moment of confirm, named individually in the request;
the command never receives "all" as an instruction, so a candidate approved by a
colleague while the dialog was open is not swept in unseen. And the PRD's
life-of-a-campaign order — review the copy, then publish — is a rule, not a
habit: publishing requires the client-review pointer to match the current
sequence version (V1-OUT-40). The ready-mailbox half of that sentence is not a
rule; warm-up gates Launch only.

**Rationale.** The explicit publish is the third hard gate. It must be
impossible to reach `published` by approving, by importing, by a bulk action or
by a manual state change; every member must trace back to a batch a named human
confirmed, against copy a client has read.

**Failure.** With an empty Ready pool the Publish action is disabled and the
Members card says the pool is empty and where approvals come from. With nothing
selected the confirm button is disabled and reads a count of zero. A confirm
whose every candidate turns out ineligible publishes nothing and says so, naming
each person and the reason (V1-OUT-46).

### V1-OUT-18 (amended) — LinkedIn-only is a member status Publish surfaces, not a state it decides

A published member with no verified personal email after contact enrichment —
nothing found, or something found that failed verification — is `linkedin_only`
and never enters the email sequence. Contact Enrichment decides it and writes
it. Publish shows it: on the member's row, in the batch summary, in the count the
export offers, and on the candidate wherever the candidate is shown.

A member whose verified address later hard-bounces is **not** LinkedIn-only.
That member has no deliverable email: Enrichment's invalidation command (called
by Sending) marks the address invalid, clears the selection and blocks the
member with reason `email_bounced`; Publish renders "Email bounced — no
deliverable address" and leaves the person out of the automatic export set
(P12). Soft bounces change nothing; the provider retries.

**What changed.** The PRD says "flagged". This document fixes where the flag
lives (`campaign_memberships.status`, with `linkedin_only_at`), who writes it
(Enrichment), that it is not a pipeline state — the candidate stays `published`
— and that a bounce is a different thing with a different word.

**Rationale.** One column, one writer. If Publish also decided LinkedIn-only —
say, for a person with no LinkedIn URL — two systems would be writing one status
for different reasons and the Members table could not say which. And a person we
have already emailed once is not a person we should silently hand to a second
channel; the CPL decides that per person.

**Failure.** A member still `pending_enrichment` is shown as pending, with how
long it has been pending; it is never displayed as LinkedIn-only by default or
by timeout. Publish never infers a status Enrichment has not written.

### V1-OUT-19 (amended) — the HeyReach export is a stored record, made in one click

LinkedIn-only members export as a HeyReach-formatted CSV from the Members card in
one click. The CPL runs the LinkedIn campaign in HeyReach by hand; replies flow
back through the read-only sync (V1-TRI-16) and are matched on the LinkedIn URL
the export carried (V1-TRI-17).

**What changed.** Four things the PRD left open.

- **The export is stored.** One `exports` row, one `export_rows` row per member,
  and the CSV as a private file artifact. The download is served from the stored
  file and can be repeated without creating a new export. The member's row reads
  "Exported to HeyReach <date>" from the export rows, not from a flag someone
  might forget to set.
- **Scope.** The one-click export takes every `linkedin_only` member of the
  campaign that has not appeared in a previous export. After publish-more, the
  batch summary offers the same export scoped to that batch. A past export is
  listed and re-downloadable. A no-deliverable-email member is never in the
  automatic set; the CPL adds one by hand from the candidate drawer (P12).
- **Columns.** Format version 1 is HeyReach's three mandatory lead fields plus
  its three optional standard fields: `first_name`, `last_name`, `linkedin_url`,
  `company`, `position`, `location` (P6). HeyReach maps CSV columns to lead
  fields by hand in its import screen, so header names are not load-bearing;
  the order and set are what a CPL learns once (source: help.heyreach.io,
  custom-variables and leads articles, read 2026-09-05). The stored
  `format_version` increments if the column set changes.
- **It moves nobody.** Exporting does not transition anyone to `in_sequence`
  and does not tell Provena the person was enrolled in HeyReach (never infer
  enrollment from an export). The candidate stays `published`.

**Rationale.** A transient download is unaccountable: nobody can later say
which URL went to HeyReach for which person, which is exactly what V1-TRI-17's
matching depends on. And the CSV must never become canonical — the member row
is.

**Failure.** With no LinkedIn-only member awaiting export the button is disabled
and reads that everyone LinkedIn-only has already been exported, with the past
exports one click away. A member with no stored LinkedIn URL cannot be exported;
the export completes for the rest and names the skipped person and why. A
definite upload failure writes no `exports` row and says nothing was exported.
An unknown metadata-commit outcome says it could not be confirmed and offers a
safe retry of the same key; it never claims that nothing was exported while a
commit may have succeeded. Stored downloads are immutable across every retry.

### V1-OUT-40 (new) — who may publish, and the three preconditions

Any active Member may publish. There is no permission tier. The OS stores who.

Publishing requires exactly three things:

1. the Role's Brain is approved at its exact current version;
2. the campaign's current sequence version is non-null and its client-review
   pointer equals that version — the complete test Launch applies;
3. the campaign exists and is not archived. A campaign in `draft`, `launched` or
   `paused` accepts a batch.

Publishing is **not** gated by: a ready mailbox, a sending domain, the Role
header's JD / Slack-channel / mailbox checklist (P2 — each item is enforced by
the step that needs it: drafting, the first submission, Launch), or the campaign
being launched.

**Rationale.** D1 as revised. The client reads the words before money is spent
on people who will receive them; that is the PRD's order and it costs nothing,
because the review call happens in the same week as warm-up anyway. The
arithmetic form of the check is what makes it honest: a CPL who pauses to edit
cannot publish into copy the client has not seen, and does not need a separate
rule to say so. The Brain gate is inherited: A2 already locks the Outreach tab's
controls until the Brain is approved and relocks them on any edit. The campaign
gate exists because a member must belong to a campaign and an archived campaign
belongs to an archived Role. Warm-up is deliberately not here: enrichment is the
slowest thing between approval and a deliverable address, and it should run
while the domain warms.

**Failure.** With the Brain unapproved or stale, the Publish control is locked
with the same copy the tab's other controls use. With the review pointer not
matching, the control is disabled and reads, verbatim: **"Client review needed
before publishing — mark the current sequence as client-reviewed first."** A
request that reaches the command anyway is refused `client_review_required`
(the outcome name `resume_campaign` already uses) and writes nothing. With no
campaign yet, the control says a sequence must be drafted or written first —
the action is on the same tab. With the Role archived, the whole Members card is
read-only and says so. Every refusal is a named outcome
(`role_brain_not_approved`, `client_review_required`, `campaign_not_found`,
`campaign_archived`, `role_not_found`); none writes anything.

### V1-OUT-41 (new) — the Ready pool is one query, and selection is explicit

The Ready pool is the Role's candidacies whose pipeline state is exactly
`cpl_approved`, ordered most-recently-updated first. Each row shows the
person's name, current position and company, tier and the one-line ranking
reason — enough to recognise the candidate the CPL approved, not enough to
re-review them. Rows for people who are currently suppressed at this Company are
shown, disabled, labelled "Suppressed — cannot be published", with the
suppression's reason — every stored reason value has copy, including the
`complaint` reason Sending adds — and who added it and when (P3). A row whose person is
already a member of another Role's campaign at this Company carries a
non-blocking note naming that Role (P4); Publish does not refuse it — the
ninety-day rule is sourcing's, at surface time.

Selection is per row plus "Select all", which selects every enabled row shown.
The confirm button carries the live count. The request the confirm sends names
each selected candidacy; the command re-validates each one against the database
at commit.

**Rationale.** The pool changes underneath an open dialog — a colleague
publishes, sourcing approves, a suppression lands. Sending explicit IDs means
the CPL publishes exactly what they saw and ticked; re-validating each at commit
means what they saw is checked against what is true.

**Failure.** A candidacy in the request that is no longer `cpl_approved` at
commit is excluded and named with the reason "already published" or "no longer
in the Ready pool" (V1-OUT-46). A request naming a candidacy from another Role
or Company is refused whole as `invalid_request`; no partial publish occurs.

### V1-OUT-42 (new) — one confirm is one transaction, and it contacts no provider

Confirming writes, in one protected transaction: one batch row stamped with the
client-reviewed sequence version; one membership per eligible candidacy in
`pending_enrichment` with `published_at` set and the same version; one pipeline
transition `cpl_approved → published` per candidacy with its membership as
source (which points to the batch); one `contact_safety_checks` row per candidacy checked (V1-OUT-43); one
IDs-only outbox event for the batch on the generic lane; one redacted audit
event. Nothing else. No provider is called, no email is sent, no mailbox is
touched.

Contact Enrichment starts only from the outbox event, after commit.

**Rationale.** The repository rule: durable intent before any provider side
effect. If the transaction commits, Enrichment will happen (the dispatcher
guarantees delivery); if it does not, nothing happened anywhere. There is no
half-state where a candidate is Published but has no membership, or has a
membership but no enrichment request. The version stamp is never null because
the review gate guarantees a version exists (P1).

**Failure.** A known transaction refusal/rollback writes nothing and says so.
A response lost after commit is different: the action preserves the original key
and selection, resolves replay, and if it cannot read the outcome says "We could
not confirm whether these candidates were published. Retry to check." A database
outage never proves rollback. The pool and Members card keep their last
successful read while publication is unavailable. The click is safe to repeat
(V1-OUT-45).

### V1-OUT-43 (new) — suppression is checked at publish, per person, before any money is spent

Before a membership is written, each selected candidacy's person is checked
against the Company's active suppression list — by person, and by every email
and LinkedIn URL identifier the person carries, using the one normaliser the
suppression code already uses. A match excludes that person from the batch, by
name, with the reason "Suppressed at {Company}". The rest of the batch
publishes. No enrichment request is ever queued for a suppressed person.

Every check — pass or fail — writes one `contact_safety_checks` row with a new
`publish` phase (P7), so "checked three times" is a fact in the database rather
than a sentence in a document.

The check runs twice: when the dialog loads the pool, to show suppressed rows
disabled so the CPL is not surprised at confirm; and inside the publish
transaction, which is the check that counts. Both read the same stored list.

Normalization is bidirectional: a later suppression must resolve and block every
existing person matched by those same identifiers, including a full stored
LinkedIn URL compared with its canonical suppression slug and plus-tagged email.
The commands share a Company/person lock order so a suppression committed first
excludes the person, while a publication committed first is followed by its
suppression cascade. Nobody at another Company is affected. Publishing does
not rewrite historical/raw identifiers to obtain the match.

**Rationale.** D3: suppression is checked three times — surface, publish, send
— and publish-time refusal is per person, named, and never spends money. A
suppressed person who was approved before the client sent their do-not-contact
list is the normal case, not an error; refusing the whole batch for them would
punish twenty-seven people for one row.

**Failure.** If the suppression read itself fails, the batch is refused whole
(`check_unavailable`) — the check fails closed, and the CPL sees "Could not
confirm the suppression list; nothing was published." A match discovered only
at commit (added between dialog load and confirm) is reported in the result
like any other exclusion. A LinkedIn URL suppressed as `linkedin.com/in/slug`
must match a person whose identifier was stored as
`https://www.linkedin.com/in/slug/`; the test for this requirement uses exactly
that pair.

### V1-OUT-44 (new) — a candidacy is published at most once, and only a batch can publish it

A candidacy becomes a member of its Role's campaign at most once. A second
attempt — from a stale dialog, a replayed request, a colleague's parallel click
— excludes that candidacy by name as "already published" and creates no second
membership. The database's `unique (campaign_id, candidacy_id)` is the backstop;
the state check is the first line.

A pipeline transition to `published` is legal **only** with its own campaign membership as the source; that membership must
belong to the candidacy and its Role and point at the confirmed batch. No manual state change, import, bulk action or worker may move a
candidate to `published`; the database refuses it, not just the UI.

**Rationale.** BUILD_PLAN B3's never-cut line: "No code path adds a member
except explicit publish." Today `transition_candidate` would accept
`cpl_approved → published` from any caller with any source. The Candidates
drawer's "Change state" override, when it is built, must not be able to
manufacture a Published candidate with no membership, no batch and no
enrichment — and the only way to be sure is to make the database say no.
`transition_candidate` is the shared pipeline function every later slice will
call; this change to it is a coordination point for the sourcing and Triage
owners, announced in the plan, not a private edit.

**Failure.** A transition to `published` without that matching membership source is refused with
a named outcome (`source_required` / `source_conflict`, both already in the
function's vocabulary) and writes no event. The same person cannot be a member
twice through two candidacies on one Role because a Role has one candidacy per
person (`unique (role_id, person_id)`); the same person on another Role of the
same Company is a different campaign and is not a duplicate (P4).

### V1-OUT-45 (new) — the confirm is idempotent

The dialog carries a fresh idempotency key from the moment it opens. Confirming
twice with the same key — a double click, a retry after a network error, a
browser replay — produces one batch. The second call returns the first call's
result (`replayed`): the same batch, the same members, the same exclusions, no
new outbox event. The same key with a different selection is refused as
`idempotency_conflict` and publishes nothing.

**Rationale.** The batch table already keys on `(campaign_id, idempotency_key)`.
A publish that could be duplicated by a slow network would either create two
enrichment requests for the same people (money) or fail on a unique violation
the CPL cannot read. Neither is acceptable for a paid action.

The command serializes same-campaign requests before its authoritative replay
lookup. Identical concurrent confirms return the same successful result; they
do not become an all-excluded attempt merely because the winner published first.
Exact-current Brain/review/lifecycle predicates remain protected through commit.
The browser supplies no campaign lock version: a concurrent edit is resolved by
transaction ordering, not an additional optimistic conflict field.

**Failure.** A replay is indistinguishable to the CPL from the first success.
An `idempotency_conflict` reads "This publish was already confirmed with a
different selection; close and open the dialog again."

### V1-OUT-46 (new) — partial publication is normal, silent exclusion is not

When some selected candidacies cannot be published — suppressed, already
published, no longer in the pool — the eligible ones are published and the
result names each excluded person with one reason. The batch summary shows
"Published N · Not published M" with the M listed. The CPL is never shown a
count that differs from what happened without being told why.

When every selected candidacy is excluded, no batch row is written (a batch
with no members is not a publication), no outbox event is queued, and the CPL
sees the same named list under "Nothing was published".

**Rationale.** The exclusions are all facts the CPL could not have known or
could not have changed at the moment of confirm. Asking them to deselect and
retry is busywork with the same outcome; hiding the exclusions is worse.

**Failure.** This requirement _is_ the failure behaviour. Its tests cover: one
suppressed among many; one already published by a concurrent batch; all
excluded; and the exclusion list surviving a page reload (it is derived from
the batch's schema-tagged `excluded_json` record, with current names joined at
read time, not from client memory or by reading private audit payloads).

### V1-OUT-47 (new) — every member shows a status the CPL can act on

The Members card lists every member of the campaign, one row each, with the
member's status in words, when it entered that status, and what — if anything
— the CPL should do. The vocabulary is fixed (§4D) and every status has an
entry: Publish's own, Enrichment's outcomes, the closed `blocked` reasons, and
the rows Sending owns the copy for. Statuses are never conveyed by colour alone.

While any member is `pending_enrichment`, the card shows "N of M resolved" for
the most recent batch and refreshes itself without a manual reload. A member
pending longer than fifteen minutes — one stored policy value, shared with
Enrichment (P8) — is labelled as taking longer than usual; it is not re-labelled
LinkedIn-only, blocked or failed by the passage of time.

**Rationale.** V1-SCR-10: "watch contact-enrichment results come back". The
card is the CPL's only view of a paid, asynchronous process. A row that says
"pending" for an hour with no further word is indistinguishable from a broken
worker; a row that says "pending · 61 minutes · longer than usual" is a signal.

**Failure.** If the membership read fails, the Members card renders its own
unavailable state and nothing else on the tab is affected (the tab already
loads its cards independently). A status the card does not recognise — a future
enum value or an unknown `blocked_reason` — renders as "Status unavailable" with
the raw code visible to an operator, never as a guess.

### V1-OUT-48 (new) — publishing into a launched or paused campaign adds members, and re-launches nothing

A batch may be published while the campaign is `launched` or `paused`, subject
to the same three preconditions — which means not while the CPL is mid-edit,
because the review pointer no longer matches (P5). The members are written
exactly as before launch: `pending_enrichment`, enriched by the same request.
Once `email_eligible`, a member of a launched campaign is queued and is
Sending's to release under the daily cap, without re-launch; a member of a
paused campaign is queued until Sending resumes. Publish does none of that; it
promises only that the members exist in the right state.

The Members card, once the campaign is launched, keeps the live table and shows
each new batch's outcome as a dismissable summary above it — verified /
LinkedIn-only / not published — with the batch-scoped HeyReach export in the
summary, because LinkedIn-only members need an action and cannot be a one-liner.

**Rationale.** The publish-more loop is how a Role keeps its runway: sourcing
approves, the pool refills, the CPL publishes when the sequence is thinning.
Making that a second flow, or gating it on pause, would put a wait at the one
point in a Role's life where the CPL is already juggling triage.

**Failure.** Publishing into an `archived` campaign is refused
(`campaign_archived`); the Members card is read-only for an archived Role. A
paused campaign mid-edit refuses `client_review_required` with the same verbatim
copy as V1-OUT-40. There is no other campaign status that refuses a batch.

### V1-OUT-49 (new) — the Launch gate counts members with a verified email

`private.launch_campaign`'s `published_members` operand, and the count the
Launch card renders, count members whose status is `email_eligible` — not every
membership. A campaign whose every member is LinkedIn-only, blocked, enrolled,
completed or still pending does not launch. The gate row reads the count when met ("22 with a
verified email"), and when unmet says which state applies: nobody has been
published; members are still pending ("6 still finding an email"); or none is
eligible for email ("8 published, none eligible for email"). In the last state,
HeyReach advice appears only for a positive LinkedIn-only subset and names its
count ("8 published, none eligible for email — export 3 LinkedIn-only candidates
to HeyReach"). A blocked member may retain a verified address, and an enrolled
or completed member does not become eligible again through this copy.

**Rationale.** decisions.md, Publish: "The Launch card's `published_members`
gate must count email-eligible members, not all." Launching an email campaign
with nobody to email is not an error the provider would report; it would simply
create an empty campaign and turn the Launch button green over nothing.
`enrolled` is deliberately not counted: Launch runs from `draft`, when nobody is
enrolled, and after un-archive Sending has already moved every enrollment to a
terminal state (Sending V1-OUT-85), so only still-queued `email_eligible`
members can carry a re-launch — and they already count.

**Failure.** The refusal `published_members` keeps its name in the command's
`unmet_gates`. The card's unmet phrasings and optional LinkedIn-only subset are tested states. The
outreach summary read that feeds the card (`published_member_count` today)
returns counts by status so the card never has to guess.

### V1-OUT-50 (new) — every batch and every export is audited and listed

Each publish writes one redacted audit event: the batch id, the campaign, the
actor, the count published, the count excluded, and the excluded candidacy ids
with reason codes — never names, never addresses. Each export writes one: the
export id, the row count, the actor. Each candidacy's Published event names the
batch. The Members card lists the campaign's batches — when, who, how many, and
the resolved outcome split — and its exports — when, who, how many rows, with a
download.

**Rationale.** V1-PLT-2 and the repository's audit convention. Publishing is
the point where money starts being spent on named people; "who published these
28 and when" must be answerable without a database session.

**Failure.** The audit write is inside the publish transaction; if it fails,
the publish fails. The batch list renders its own unavailable state
independently of the member table.

### V1-OUT-51 (new) — Publish performs one pipeline transition and never any other

Publish moves a candidate `cpl_approved → published`, once, with its membership
as source and the confirmed batch reachable through that membership. It never moves anyone to `in_sequence` (Sending, when the member is
enrolled), `replied` (reply ingestion), `cpl_rejected`, or back to
`cpl_approved`. It never rewrites a state event. It never changes a member's
status after writing `pending_enrichment`.

**Rationale.** Every state has one writer. The pipeline is the event log V2's
analytics reads (V1-PLT-2), and a state written by the wrong system for the
wrong reason is a permanent lie in that log.

**Failure.** A test asserts that after a publish the only new
`candidate_state_events` rows are `cpl_approved → published`, one per member,
and that the memberships' status is `pending_enrichment` with every other
status column null.

### V1-OUT-52 (new) — an archived Role publishes nothing

Publishing is refused for an archived Role. An archived Role's campaign is
`archived` (the existing trigger does this) and the Members card is read-only.
Un-archiving restores the action; nothing about the members changes either way.
A Role whose status is `paused` publishes exactly like an active one (P5): the
budget question a hiring freeze raises is answered by the client-review
arithmetic and by the CPL, not by a fourth gate.

**Rationale.** Archive is the one Role transition with a sending-side
consequence and it is already enforced in the database (see
`provena-os-ownership-split`: the consequence must hold no matter how the
archive command is written).

**Failure.** The refusal is a named outcome (`role_not_found`, the house
convention for a missing or archived Role); the card copy says the Role is
archived and that publishing resumes when it is not. Existing members, batches
and exports remain readable.

### V1-OUT-53 (new) — a blocked member always says why, from a closed list Publish owns

`blocked` is never written without a `blocked_reason`, and the reason is one of
a closed vocabulary this slice defines and its siblings write from:

| `blocked_reason`         | Written by                                                                                                                                                                          | Row reads                                            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `suppressed`             | The suppression cascade — both entry points, the Member-actor `apply_company_suppression` and Sending's worker-callable variant (Sending V1-OUT-92); Enrichment's pre-call re-check | "Blocked — suppressed at {Company}"                  |
| `send_check_blocked`     | Sending's send-time suppression check matched                                                                                                                                       | "Blocked — suppressed before sending"                |
| `send_check_unavailable` | Sending's send-time check could not run (fails closed)                                                                                                                              | "Blocked — suppression check unavailable at send"    |
| `lead_rejected`          | Sending; the provider refused the lead                                                                                                                                              | "Blocked — the sending provider refused this lead"   |
| `email_bounced`          | Enrichment's invalidation command, called by Sending                                                                                                                                | "Email bounced — no deliverable address" (V1-OUT-54) |

**The defect this fixes.** `private.apply_company_suppression` today sets
`status = 'blocked'` and nothing else (`20260831213321:258`), while the
baseline's `campaign_memberships_status_fields_check` requires a reason for
`blocked`. It has never failed only because no membership has ever existed; the
first suppression of a published person would raise a check violation and roll
the client's do-not-contact back. Publish's first migration — the first writer
of memberships — sets `blocked_reason = 'suppressed'` in that update, adds the
column check for the closed list plus the rule that `email_bounced` requires a
null `selected_contact_method_id` (the baseline forces a null selection only for
`linkedin_only`), and carries the pgTAP that proves a suppression with one
member in every touched status succeeds. Sending's worker-callable variant
shares the cascade body and inherits the fix.

**Rationale.** The Members card renders `blocked` through this list; a reason
outside it is a bug, not a new state. Three slices write the column; one must
own the words.

**Failure.** A write with a reason outside the list is refused by the column
check. A row whose reason the card does not recognise renders "Status
unavailable" with the raw code (V1-OUT-47).

### V1-OUT-54 (new) — a bounced member has no deliverable email, and is nobody's export by default

When a member's verified address hard-bounces, Sending calls Enrichment's
invalidation command; the address is marked invalid with reason `bounce`, the
member's `selected_contact_method_id` is cleared, and the member becomes
`blocked` with reason `email_bounced`. No suppression row is written (D7). The
Members card renders that pair — and only that pair — as **"Email bounced — no
deliverable address"**, distinct from the LinkedIn-only row and from every other
blocked row. The member is not in the automatic HeyReach export set. From the
candidate drawer the CPL may add exactly such a member to an export by hand,
one at a time, through the single-member export command.

Publish derives the presentation from the stored pair; it never decides it. The
equivalent statement of the same fact — the person's selected address was
invalidated for bounce and no other verified personal address is selected — is
what Enrichment's command guarantees is true whenever it writes the pair.

**Rationale.** P12. A person we have already emailed once was reachable; the
bounce says the address is dead, not that the person is unreachable or
uninterested. Exporting them to LinkedIn automatically would put a second
channel on someone without a human deciding it, which is the failure the
explicit-publish gate exists to prevent. Counting the bounce as a verification
failure in the vendor hit-rate figure is Enrichment's.

**Failure.** A `blocked` member with reason `email_bounced` and a non-null
`selected_contact_method_id` cannot be written: the column check Publish's
migration adds refuses it (V1-OUT-53, H7). The automatic export set is tested to
exclude a bounced member; the drawer's manual export is tested to accept one.

---

## 4. Behaviour, without gaps

Each rule is stated so it becomes a test without a further conversation.

### A · Lifecycle and gates

| Id  | Rule                                                                                                                                                                                                                                                                                                                               |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Publish requires an active Member, an exact-current approved Role Brain, a non-null current sequence version with an equal client-review pointer, and a non-archived campaign on a non-archived Role under an active Company. Authoritative checks are serialized with mutation and remain protected through commit. Nothing else. |
| A2  | Publish does not read warm-up state, the sending domain, the Role header checklist, or the campaign's launch status. A Role with no domain ordered publishes exactly as one with three ready mailboxes.                                                                                                                            |
| A3  | The campaign must already exist. It is opened by the first sequence save, by a draft request or by sending setup — never by Publish. With none, the control says to draft or write the sequence first.                                                                                                                             |
| A4  | A batch may be published into a campaign in `draft`, `launched` or `paused`. `archived` refuses. A paused campaign whose current version is ahead of its reviewed version refuses `client_review_required` — the arithmetic, not a status.                                                                                         |
| A5  | The Launch gate `published_members` is met when at least one member is `email_eligible`. Pending, LinkedIn-only, blocked, enrolled and completed members do not satisfy it.                                                                                                                                                        |
| A6  | Nothing in this slice contacts a provider. The only external cost it causes is the enrichment request it hands to Contact Enrichment through the outbox.                                                                                                                                                                           |
| A7  | The current fixture logic that reads "a Role with no inbox has nothing to publish against" is retired; it contradicts A2.                                                                                                                                                                                                          |
| A8  | The Role header checklist (JD · Slack channel · ready mailbox) gates nothing here. Its wording in V1-INT-17 and V1-SCR-5 belongs to the Role overview's owner; this slice requests that change and does not make it.                                                                                                               |

### B · The Ready pool and selection

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1  | The pool is the Role's candidacies in `cpl_approved`, newest `updated_at` first. It is read through a protected function that rechecks the active pair and the Role's scope; no other state is included.                                                                                                                                                                                                                                                                                                     |
| B2  | Each row shows full name, current position and company, tier, and the ranking reason. No email or LinkedIn URL is shown in the pool — there is no address yet, and the URL is not a publishing decision.                                                                                                                                                                                                                                                                                                     |
| B3  | Rows whose person is currently suppressed at the Company render disabled with the label "Suppressed — cannot be published", the suppression's reason, and who added it and when. The reason copy map carries every `company_suppressions.reason` value including `complaint`, which Sending adds while retiring `bounce` (Sending V1-SRC-19); the live Company page's map must match. They are excluded from "Select all" and from the count. They stay in the pool; V1 has no pipeline state for them (P3). |
| B4  | "Select all" selects every enabled row currently rendered. The confirm button reads "Publish {n} candidates" with the live selected count and is disabled at zero.                                                                                                                                                                                                                                                                                                                                           |
| B5  | The request carries the selected candidacy ids and the dialog's idempotency key. It never carries "all", a filter, or a count for the command to trust.                                                                                                                                                                                                                                                                                                                                                      |
| B6  | The pool the dialog shows is as of open. It does not live-update while open; the commit-time re-validation is what reconciles it (C3).                                                                                                                                                                                                                                                                                                                                                                       |
| B7  | The dialog is keyboard operable end to end: focus lands on the first row's checkbox, "Select all" is a real checkbox with an indeterminate state, and the selected count is announced when it changes.                                                                                                                                                                                                                                                                                                       |
| B8  | The dialog's note reads, before launch: "Publishing runs paid enrichment on these {n} — it finds and verifies a personal email for each. No email is sent; sending starts at Launch." After launch: "… Members with a verified email join the queue and are released under the daily cap."                                                                                                                                                                                                                   |
| B9  | A row whose person is already a member of another Role's campaign at this Company shows a non-blocking note, "Also in {Role}'s campaign". It stays selectable (P4).                                                                                                                                                                                                                                                                                                                                          |
| B10 | When the review pointer does not match, the dialog cannot be opened: the Publish control is disabled and carries the verbatim copy from V1-OUT-40.                                                                                                                                                                                                                                                                                                                                                           |

### C · The confirm step and its refusals

The command re-validates everything the dialog showed. Each refusal is a named
outcome the UI maps to copy in `en.json`; quoted copy is verbatim, the keys are
the implementation's.

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Decision order: actor → request shape → idempotency replay → Role/Company/campaign state → Brain approval → client-review arithmetic → per-candidacy eligibility → write. Identity-only reads acquire the common root/person lock set; the campaign serialization lock precedes the authoritative replay lookup. Locks do not add another product gate.                                                                                                                                                                                                                                                                                                   |
| C2  | Whole-batch refusals, each writing nothing: `actor_forbidden` (redirect to not-authorised) · `invalid_request` ("The request was malformed; nothing was published") · `role_not_found` (Role missing or archived, Company inactive) · `campaign_not_found` ("Draft or write the sequence first") · `campaign_archived` · `role_brain_not_approved` ("Approve the Role Brain before publishing") · `client_review_required` ("Client review needed before publishing — mark the current sequence as client-reviewed first.") · `check_unavailable` ("Could not confirm the suppression list; nothing was published") · `idempotency_conflict` (V1-OUT-45). |
| C3  | Per-candidacy exclusions, reported in the result and never fatal to the batch: `suppressed` ("Suppressed at {Company}") · `already_published` · `not_in_ready_pool` (state is no longer `cpl_approved`). A candidacy from another Role or Company is not an exclusion — it makes the whole request `invalid_request`.                                                                                                                                                                                                                                                                                                                                     |
| C4  | Every candidacy in the request gets one `contact_safety_checks` row, phase `publish`, outcome `allowed` or `blocked`, in the same transaction (P7) — including those excluded for other reasons, since the check ran.                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| C5  | If every candidacy is excluded: no batch row, no memberships, no outbox event; the safety-check rows and one audit event recording the attempt and its exclusions are still written; outcome `nothing_published` with the list.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| C6  | Otherwise: batch row (`confirmed_at` = now, `published_by_member_id` = actor, `campaign_version_id` = the client-reviewed current version), memberships in `pending_enrichment` with `published_at` = now and the same version, one `cpl_approved → published` event per member with `source_type = 'campaign_membership'` and `source_id` = the membership id, one outbox event on the generic lane whose `recordId` is the batch id, one audit event. Outcome `published` with the counts and the exclusion list.                                                                                                                                       |
| C7  | Replay under the same key returns `replayed` with the original result. The dialog treats `published` and `replayed` identically.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| C8  | On `published`/`replayed` the dialog closes, the Members card shows the new batch's summary with "{n} of {m} resolved", and the excluded people are listed under it. On any whole-batch refusal the dialog stays open with the refusal as a live-region alert and the selection intact.                                                                                                                                                                                                                                                                                                                                                                   |
| C9  | The command does not take the campaign's `lock_version`. If a copy/Brain/lifecycle change commits before Publish acquires its root locks, Publish re-reads and refuses the changed gate. If Publish holds those locks first, the batch commits before the later edit. A colleague publishing the same key produces replay; a different key produces per-candidacy `already_published` exclusions on overlap.                                                                                                                                                                                                                                              |

### D · The Members list and member statuses as results arrive

> **Erratum 2026-09-06.** No row offers a manual identity or address edit in V1: a member Sending holds as "Needs attention — no first name" has no "Fix name" action here; the recourse is the candidate record (another slice). Per Sending V1-OUT-76 and Enrichment V1-OUT-64.

Every row has one line of copy and one "what now". Publish owns the copy for
the rows it and Enrichment produce and for the closed `blocked` reasons; Sending
owns the copy for queued, enrolled and completed members and Publish renders it
(see §5). The elapsed-time threshold is one stored policy value, fifteen
minutes, read by both Publish and Enrichment (P8).

| Id  | Status                                                                     | Row reads                                                                               | What the CPL can do                                    |
| --- | -------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| D1  | `pending_enrichment`                                                       | "Finding email · {elapsed}"                                                             | Nothing; wait.                                         |
| D2  | `pending_enrichment` past fifteen minutes                                  | "Finding email · {elapsed} · taking longer than usual"                                  | Nothing; the row is a signal, not a failure.           |
| D3  | `pending_enrichment` with a terminal enrichment error (Enrichment's facet) | "Enrichment failed · {reason}"                                                          | Retry, if Enrichment offers one (Enrichment's action). |
| D4  | `email_eligible`, campaign not launched                                    | "Email verified · enters the sequence at launch"                                        | Nothing; Launch is the next act.                       |
| D5  | `email_eligible`, campaign launched or paused (queued)                     | "Queued" plus Sending's detail (e.g. waiting for today's allowance, or campaign paused) | Nothing; Sending releases.                             |
| D6  | `linkedin_only`, not yet exported                                          | "No verified email · LinkedIn-only"                                                     | Export to HeyReach.                                    |
| D7  | `linkedin_only`, exported                                                  | "LinkedIn-only · exported to HeyReach {date}"                                           | Download the export again.                             |
| D8  | `blocked`, any reason but `email_bounced`                                  | The reason's line from V1-OUT-53                                                        | Nothing here; the cause lives on the Company page.     |
| D9  | `blocked`, reason `email_bounced`                                          | "Email bounced — no deliverable address"                                                | Add to a HeyReach export by hand, from the drawer.     |
| D10 | `enrolled`                                                                 | Sending's line (step, last send, provider state).                                       | Sending's actions.                                     |
| D11 | `completed`                                                                | Sending's line (replied / no response / stopped, with the reason).                      | Sending's actions.                                     |

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D12 | Status is conveyed by a word and a pill, never by colour alone.                                                                                                                                                                                                                                                                                                                                                                                                |
| D13 | The card refreshes while any member remains `pending_enrichment` and offers manual refresh. Refresh reads PostgreSQL, never a provider. The database coordinates members, batches and available sibling facets in one short read-only snapshot, retaining independent unavailable results with per-read savepoints. A completed update cannot produce contradictory base/facet status buckets inside one render; missing detail is unavailable, never guessed. |
| D14 | Pre-launch, the card leads with the current totals — "{a} with a verified email · {b} LinkedIn-only · {c} still finding · {d} blocked" — then the table. Post-launch the totals block never returns; the latest batch's summary renders above the live table and can be dismissed, remembered per Member (P9).                                                                                                                                                 |
| D15 | The Members card renders Contact Enrichment's product hit-rate figure (its G1 read) in a reserved slot, only when Enrichment publishes that read. No vendor name, threshold or trigger copy exists anywhere (Enrichment E5); Publish computes nothing.                                                                                                                                                                                                         |
| D16 | Rows sort by batch (newest first), then by status severity (blocked, failed, pending, LinkedIn-only awaiting export, queued, eligible, enrolled, completed), then by name. The sort is stable across refreshes so a row does not jump while the CPL reads.                                                                                                                                                                                                     |
| D17 | The table is virtualised or paginated past 100 members; a Role at 300 members must render without a visible stall.                                                                                                                                                                                                                                                                                                                                             |
| D18 | No LinkedIn URL column on the Outreach Members table (P11). The URL is in the candidate drawer and in the export.                                                                                                                                                                                                                                                                                                                                              |

A persisted batch-work failure (including failed dispatch/fan-out) is distinct
from an enrichment attempt failing. Enrichment's facet supplies the factual
work-state line and `retryEligibility` with the current generation. Publish
shows **Retry batch** only when that result allows it, or the supplied retry
availability time/reason otherwise. This can recover pending members with no
paid-attempt row without inventing an enrichment error. Merely crossing fifteen
minutes remains a signal with no Retry. The batch action submits the exact
generation and its own idempotency key; stale/replayed recovery never clears a
newer halt.

### E · LinkedIn-only and the HeyReach export

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | The export action is enabled when at least one `linkedin_only` member of the campaign has no `export_rows` row. Its label carries the count: "Export {n} to HeyReach". Members in any other status — including `blocked`/`email_bounced` — are never in this set.                                                                                                                                                                                                                                                                                                                       |
| E2  | The batch-summary variant exports the LinkedIn-only members of that batch not yet exported.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| E3  | One click uploads a fresh immutable private CSV snapshot, then writes one protected transaction: `exports` (`type = 'heyreach_candidates'`, format version, actor, request identity), `export_rows` with row number and exact LinkedIn URL snapshot, `file_artifacts` metadata referring to those bytes, and one audit. No Storage/network request runs inside the transaction. A failed metadata commit creates no export row; an unknown commit is resolved by replay before declaring an outcome.                                                                                    |
| E4  | The CSV is rendered from a protected candidate read. The final transaction serializes campaign exports, resolves same-key replay before current eligibility, and rechecks member set/status/previous exports and URL snapshots before committing. Downloads always serve the original committed artifact; replay never rebuilds or changes it. Each upload invocation has a fresh artifact identity. No upload is overwritten or deleted by this slice; unreferenced uploads are retained, unreadable to Members, and absent from export history. There is no cleanup/sweeper in scope. |
| E5  | Format version 1: one row per member, UTF-8, header row, RFC 4180 quoting, columns in this order — `first_name`, `last_name`, `linkedin_url`, `company`, `position`, `location` (P6; HeyReach's three mandatory fields then its three optional standard fields; header names are not load-bearing because HeyReach maps columns by hand at import). `linkedin_url` is the canonical `https://www.linkedin.com/in/<slug>` form. No email column and no Provena identifier.                                                                                                               |
| E6  | A member with no stored LinkedIn URL is skipped, named in the export's result, and stays awaiting export so the gap is visible until someone fixes the identifier. If every candidate is skipped, no `exports` row is written.                                                                                                                                                                                                                                                                                                                                                          |
| E7  | The member's row reads "exported to HeyReach {date}" from the presence of an `export_rows` row. There is no separate flag to forget.                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| E8  | Past exports are listed on the Members card — when, who, rows — each downloadable, including an archived Role's history. Reads/downloads recheck the active Member and stored Role/Company association. Only committed artifacts are readable; no public or signed URL is minted. Member Storage UPDATE/DELETE is denied.                                                                                                                                                                                                                                                               |
| E9  | Exporting changes no membership status and no pipeline state. A LinkedIn-only member stays `published` until a matched reply moves them to `replied` — a transition owned by the HeyReach sync and Triage, not by this slice.                                                                                                                                                                                                                                                                                                                                                           |
| E10 | The single-member export command, which the candidate drawer calls when the Candidates tab is built, accepts a `linkedin_only` member or a `blocked`/`email_bounced` member (P12) and refuses every other status by name. It writes the same `exports`/`export_rows`/artifact triple with one row. Publish ships the command; the drawer button ships with the Candidates tab (§6).                                                                                                                                                                                                     |

Export retries preserve one canonical request identity (Role, scope and format
version). A changed request under the same key is refused as
`idempotency_conflict`; concurrent same-key calls return the original result.
Different-key automatic exports serialize their overlapping selections so the
second cannot silently export the same formerly-unexported members. A definite
empty/stale/refused result names that outcome. An unresolved database response
says **"We could not confirm whether the export was saved. Retry to check; this
will not create a duplicate export."** and keeps the key. It does not say
"Nothing was exported" unless the absence of a committed export is known.

### F · Publishing while launched, paused or archived

| Id  | Rule                                                                                                                                                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | `launched`: the batch publishes; members enrich; `email_eligible` members are queued and are Sending's to release without re-launch. The Launch card is unchanged — the campaign is already launched.                                                                                                |
| F2  | `paused`, pointer equals current: the batch publishes; members enrich; `email_eligible` members are queued until resume. The Sequence card's paused copy ("candidates who enter after you resume receive this version") already covers them.                                                         |
| F3  | `paused`, pointer behind current (mid-edit): refused `client_review_required`. Re-tick, or save-and-re-tick-and-resume, restores publishing.                                                                                                                                                         |
| F4  | `archived` (Role archived): refused; the Members card is read-only with the archived copy; members, batches and exports remain readable. Un-archiving restores the action with no change to members. Whether pending enrichment resumes on its own or needs Enrichment's retry is Enrichment's rule. |
| F5  | Role `paused`: publishes like an active Role (P5).                                                                                                                                                                                                                                                   |
| F6  | A member's and a batch's `campaign_version_id` record the client-reviewed version current at publish; both stay `not null` (P1). The stamp is informational: the version in force for any send is the launched version at scheduling time (V1-OUT-12). Nothing reads it to decide anything.          |

### G · The Launch gate change

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                                                                |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | `private.launch_campaign` counts `email_eligible` members for the `published_members` operand. Zero → the gate name is appended to `unmet_gates`, as today.                                                                                                                                                                                                                                                         |
| G2  | The outreach summary read returns member counts by status; the domain's `deriveLaunchGates` mirrors the SQL using the same count.                                                                                                                                                                                                                                                                                   |
| G3  | The Launch card's row copy: met → "{n} with a verified email"; unmet and nothing published → "No candidates published yet"; unmet with pending → "{p} still finding an email"; unmet, all resolved, none eligible → "{m} published, none eligible for email". Only when `linkedinOnly > 0`, append " — export {l} LinkedIn-only candidate(s) to HeyReach", using that subset count and the correct singular/plural. |
| G4  | Launch is refused, not merely disabled, when the count is zero: a forced POST gets `blocked` with `published_members`.                                                                                                                                                                                                                                                                                              |
| G5  | The three other gates (sendable sequence, ready mailbox, client-reviewed exact version) are untouched by this slice. Publish reuses the client-review operand; it does not redefine it.                                                                                                                                                                                                                             |

**2026-09-07 implementation clarification (G3).** The no-eligible badge describes
email eligibility, not the absence of verified addresses. It offers HeyReach
advice only for the actual LinkedIn-only subset, never for all blocked, enrolled
or completed members. The unchanged `published_members` refusal code is rendered
as "No published candidate is eligible for email." This is a truthfulness
correction; all eligibility, gate, publication and export rules remain unchanged.

### H · Audit and history

| Id  | Rule                                                                                                                                                                                                                                                                          |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Audit events: `campaign.members_published` (batch id, counts, excluded candidacy ids with reason codes), `campaign.publish_refused` for a `nothing_published` attempt, `campaign.members_exported` (export id, row count). Actor is the Member. Never a name, address or URL. |
| H2  | Each Published pipeline event carries its membership as source (which points to the batch) and the actor as a Member; the event is what the candidate's timeline (V1-SCR-9) shows.                                                                                            |
| H3  | Each publish-time suppression check is a `contact_safety_checks` row, phase `publish`, one per candidacy, pass or fail (P7).                                                                                                                                                  |
| H4  | The Members card lists batches (when, who, published/excluded counts, current outcome split) and exports (when, who, rows, download). Both reads are active-Member-checked.                                                                                                   |
| H5  | Batch rows, membership rows, export rows, safety-check rows and audit rows are never deleted. There is no un-publish (§6).                                                                                                                                                    |
| H6  | Every read and write is behind the active-Member pair check and the Role's scope; a Member of the workspace sees every Role, as everywhere else in V1.                                                                                                                        |
| H7  | Publish's first migration also drops `campaign_memberships.personalized_hook` and `personalization_ai_run_id` (P10), adds the `blocked_reason` closed-list check, and adds `(blocked_reason = 'email_bounced') ⇒ selected_contact_method_id is null` (V1-OUT-53, V1-OUT-54).  |

---

## 5. Contract with sibling projects

### What Publish hands to Contact Enrichment

- **A batch and its memberships.** After a successful confirm, one
  `campaign_publication_batches` row and N `campaign_memberships` rows in
  `pending_enrichment`, each with `candidacy_id`, `person_id`, `role_id`,
  `campaign_id`, `campaign_version_id`, `published_at`. The person's LinkedIn
  URL is in `person_identifiers` (`kind = 'linkedin_url'`) as sourcing stored it;
  Publish does not write or normalise that row, and Enrichment normalises on
  read as Publish does.
- **One IDs-only outbox event per batch** on the generic lane. Publish owns the
  event and its envelope: the standard fields (`companyId`, `roleId`,
  `candidacyId: null`) with `recordId` = the batch id. Enrichment reloads the
  campaign and the memberships from the batch. The name is
  `provena/publication.enrich.requested.v1`, as the contracts document already
  lists. No names, addresses or URLs travel in the event.
- **A guarantee.** Every membership in the batch passed the publish-time
  suppression check, recorded in `contact_safety_checks`. Enrichment's own
  pre-call re-check is a fourth check by design; when it blocks, it writes
  `blocked` with reason `suppressed` from Publish's list.
- **A promise about the status column.** Publish writes `pending_enrichment`
  once and never touches `status`, `selected_contact_method_id`,
  `enrichment_completed_at`, `linkedin_only_at` or `blocked_reason` again.
- **One threshold.** "Taking longer than usual" is a stored policy value of
  fifteen minutes (P8), owned with the enrichment policy rows; Publish reads it
  for the row and the batch summary.

### What Publish hands to Sending

- **`email_eligible` members**, each with `selected_contact_method_id` pointing
  at a verified personal email, and the campaign they belong to in `draft`,
  `launched` or `paused`. Sending creates the enrollment (sticky mailbox, S1),
  moves the candidate to `in_sequence` at the moment Sending defines, and writes
  `enrolled`/`completed`.
- **The gate.** `published_members` is satisfied by at least one
  `email_eligible` member. Sending's launch worker (D2) may rely on that count
  being exact at launch.
- **New members mid-flight.** A member becoming `email_eligible` while the
  campaign is `launched` is queued and Sending's to release without re-launch;
  while `paused`, Sending's to release on resume. Publish does not signal these
  separately; the membership row is the signal.
- **The `blocked` vocabulary.** Sending writes `send_check_blocked`,
  `send_check_unavailable` and `lead_rejected` from V1-OUT-53 and nothing else.
- **The bounce path.** Sending does not write `contact_methods` or membership
  status on a bounce; it calls Enrichment's invalidation command, which ends the
  member `blocked`/`email_bounced` with the selection cleared (V1-OUT-54).

### What Publish consumes

- **From Enrichment:** the four status outcomes on the membership row; a read of
  the latest attempt's terminal error code per membership (D3); the product
  hit-rate read (D15); the fifteen-minute policy value. Enrichment owns any retry
  action and whether enrichment resumes after un-archive.
- **From Sending:** `enrolled` and `completed` on the membership, and **Sending
  owns the map from enrollment terminal states to membership status and row
  copy** — stopped for archive or a reply on another Role, paused for an
  unusable mailbox, the no-first-name hold, sequence completed with no response.
  Publish renders that facet verbatim in D5, D10 and D11 and adds nothing; if
  the facet is absent the row reads "Status unavailable".
- **From Suppression:** `blocked` with reason `suppressed` when a person is
  suppressed after publication — written by `apply_company_suppression` once
  Publish's migration fixes it (V1-OUT-53).
- **From A2:** the Role Brain approval state the tab already reads.
- **From campaign-sequences:** the client-review pointer and current version;
  Publish reads them through the same summary read Launch uses.

---

## 6. Deliberately not in scope

- **Un-publish, or removing a member before launch.** A member is a paid
  enrichment result and a pipeline event; removing it would mean deleting
  history or inventing a state the PRD does not have. A CPL who published the
  wrong person suppresses them, which blocks the member. Revisit if the pilot
  shows a real need.
- **Re-publishing a `linkedin_only` or `blocked` member.** One membership per
  candidacy. A second enrichment pass on the same membership (Clay) is
  Enrichment's, on the same row.
- **The CPL review queue, sourcing, and anything that fills the Ready pool.**
  Publish reads `cpl_approved`; it does not produce it. Whether
  `person_identifiers` stores a normalised LinkedIn URL is sourcing's.
- **Bulk actions in the review queue** ("approve all Tier 1") — V1-REV-9, the
  review queue's.
- **The Candidates tab and its drawer** (V1-SCR-9). The tab is fixture-backed
  and belongs to no engineer in the current split. Publish ships the two
  commands the drawer will call — single-member HeyReach export (E10), and the
  database rule that "Change state" cannot produce `published` (V1-OUT-44) —
  and the drawer wires them when that tab is built. Publish's UI is the Outreach
  tab only.
- **Contact enrichment itself** — vendor, verification, retries, cost ledger,
  hit rate, Clay, and the bounce invalidation command.
- **Everything Sending owns** — launch effects at Instantly, enrollment, the
  mailbox assignment, the cap, release, replies, bounces detection,
  `in_sequence`, and the enrollment-to-membership status map.
- **Triage**, reply matching, the HeyReach read-only sync, and the
  `published → replied` transition a LinkedIn reply causes.
- **The 90-day recontact rule** (V1-SRC-18) — sourcing's, at surface time;
  "contacted" is defined by Sending S12 (the first send Instantly confirms),
  which Sending asks Owner A to adopt (P4).
- **Suppression checks at surface and at send** — Publish adds the middle one
  only.
- **The V1-SCR-5 Role-header checklist and the V1-INT-17 wording** — Publish
  does not gate on it and requests, rather than makes, the wording change (P2).

---

## 7. External ownership handoff

D1 (revised), P1–P12 and E14 settle Publish's product and stored-state decisions.
The bounced pair is `blocked` / `email_bounced` with a cleared selection; it is
not an open enum choice. Architecture revision 4 clarifies its enforcement and
failure handling without reopening the accepted behavior.

The Candidates tab and drawer remain assigned outside this slice. Publish ships
the single-member export command and the Outreach bounced-row action, so their
absence does not block the one-person decision. The [delivery plan](./plan.md) assigns the Outreach action to PUB-08 and
records the future Candidates drawer handoff as separately owned; [Linear
tracking](../outreach/linear-map.json) records the implementation tickets.
