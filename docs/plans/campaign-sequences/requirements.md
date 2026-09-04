# Campaign sequences — requirements

| Field                    | Value                                                                    |
| ------------------------ | ------------------------------------------------------------------------ |
| Status                   | `Draft`                                                                  |
| Owner                    | Tharsihan (Engineer B)                                                   |
| Target                   | V1 — PRD §3.4 "Campaigns"                                                |
| Supersedes               | V1-OUT-7…12 and V1-OUT-28 as written in `docs/PRD.md`; retires V1-OUT-29 |
| Adds                     | V1-OUT-30…39                                                             |
| Verified repository base | `56e1717`                                                                |
| Last verified            | `2026-09-04`                                                             |

This document is the requirements input for the campaign sequence slice. It is
not a delivery plan: it defines behaviour precisely enough that an architecture
and a delivery graph can be written from it without a further conversation.
Screens are in [`screens.md`](./screens.md) beside it.

`docs/PRD.md` §3.4 "Campaigns" is stale where it disagrees with this document.
Fold this back into the PRD when the slice lands.

---

## 1. What changed, and why it simplifies almost everything

The PRD's campaigns section was written around per-candidate AI personalization.
That is cut. What remains is smaller and buildable now.

| Aspect          | PRD as written                                 | Now                                                       |
| --------------- | ---------------------------------------------- | --------------------------------------------------------- |
| Steps           | 2–4                                            | 2–3, defaulting to 3 at day 0 / 3 / 7                     |
| Copy            | Drafted per candidate from their profile       | One body per campaign, identical but for the first name   |
| Drafting inputs | Role Brain + Company Brain + candidate profile | Role Brain + Company Brain + job description              |
| AI runs         | One per candidate, per step                    | One per sequence draft                                    |
| `{hook}`        | Required, written from the profile             | Cut                                                       |
| V1-OUT-29       | Personalization mandatory                      | Retired; grounding survives as V1-OUT-33                  |
| Body format     | Plain text, implied                            | Constrained HTML with real links                          |
| Preview picker  | Pick a candidate                               | Pick a mailbox                                            |
| Sender's voice  | Not considered                                 | One body in company voice, true from any seat (V1-OUT-37) |

Three consequences make the slice small:

- **No per-candidate AI cost, and no per-candidate grounding problem.** The copy
  is written once and read once by a human before anything sends.
- **"Byte-identical to the send" becomes achievable.** One variable varies per
  person, so the preview genuinely shows what arrives.
- **Drafting no longer waits on sourcing.** Its inputs are all live.

**The accepted risk.** The ~11% reply-rate bar in the North-Star metrics assumed
a specific verifiable fact about each candidate in every email. Role-level copy
bets that an honest, well-written, person-to-person note about a real job clears
the bar without one. Measure it from the first batch — that is what V1-OUT-35 is
for.

---

## 2. The message

The shape the agent drafts to and the CPL edits. A drafting contract and
documentation, **not** a validated schema: enforcing prose structure is brittle.

### 2.1 Step 1 — as the CPL sees it in the editor

```
Subject: {first_name}, want to own outbound at Warp?

{first_name} — I'm {sender_first_name} at Warp (bit of context below).

We're building the payments layer for fintech startups. We just closed our
Series B and we're hiring our first senior SDR to own outbound end to end.

Are you interested in chatting? Thought your experience would be relevant.

More about Warp            <- link
The Sr SDR role            <- link

Brief highlights on Warp:
- $12M ARR, growing 3x year over year
- Backed by Sequoia, Index and Y Combinator (W21)
- Team of 34, hybrid out of a studio in SoMa

Happy to set up a chat with the team, or grab a coffee if you're in the city.

                           <- Provena composes the closing here; never typed
Sarah Chen
Head of Talent @ Warp
```

Its anatomy, in order:

1. **Subject** — short, lowercase, names the person and the company or role.
   Carries `{first_name}`.
2. **Greeting and who is writing** — one line, naming the sender only. The role
   is not repeated here; the composed closing carries it on every message, and
   saying it twice in a 150-word email reads like a signature block that
   wandered up the page.
3. **What the company does** — one sentence, present tense, from the Company
   Brain's `what_they_do`.
4. **The role, and why now** — the milestone that makes the hire real, from
   `stage_and_funding`.
5. **The ask, and the fit line** — the only sentence about the recipient. It
   claims no specific knowledge of them, which is exactly why the sequence
   survives without personalization.
6. **Links** — company and role. Real anchors, https only, never tracked.
7. **Highlights** — four to six one-line facts from the Company Brain's
   `selling_point` items. This block does the work personalization used to.
8. **Close** — a specific, low-friction next step. Not "let me know if you'd
   like to learn more".
9. **The composed closing** — appended by Provena, never in the body.

### 2.2 Steps 2 and 3

Both are replies on step 1's thread, both carry none of step 1's structure — no
links block, no highlights, no pitch — and both run roughly 25–35 words.

```
Step 2 · day 3 · Re: {first_name}, want to own outbound at Warp?

Hey {first_name},

Just wanted to bump this in case it got lost in your inbox!

Worth adding: this is a greenfield motion, not a seat on a team that already
has one. You'd be the first SDR, building it with the founders — how they
think about GTM.        <- link

Would love to find some time to chat with the team :)
```

```
Step 3 · day 7 · Re: {first_name}, want to own outbound at Warp?

Hi {first_name},

Just sending a final check-in before we move forward with other candidates.

Would love to just grab a coffee & tell you more about Warp
```

Their anatomy:

1. **Greeting** — "Hey" or "Hi" plus the first name.
2. **Why you are writing again** — one line, plainly. Step 2: it may have got
   lost. Step 3: we are moving on, said without reproach.
3. **One new thing** — step 2 adds a single piece of information step 1 did not
   carry, usually with a link, chosen for the role (V1-OUT-38). Step 3 adds
   nothing and offers something small instead: a coffee, fifteen minutes.
4. **The soft ask, then out** — no repeat of the pitch, nothing to scroll.

### 2.3 Three things the reference mail settles

- **Length.** The real follow-ups run 25–35 words. Any word-count guidance in
  the editor would be wrong, so there is none.
- **Links can be bare.** A pasted `https://…` is as legitimate as a linked
  phrase; both are anchors, and a visible URL often reads as the more personal.
- **Register carries.** An ampersand instead of "and", a `:)`, a closing that
  trails off. None of it is markup, all of it is voice, and it is voice the
  whole Role can share.

### 2.4 The comp band never appears

Neither follow-up states a number, and none should. The Role Brain holds a band,
it is client-confidential, and the agent is forbidden from putting it in cold
mail (V1-OUT-33). A CPL who includes it is doing so deliberately.

---

## 3. Requirements

### V1-OUT-7 (amended) — one campaign per Role, born when the copy is

Each Role has exactly one campaign, built and managed on the Outreach tab. The
campaign is created the first time a sequence is saved — **not** as a side
effect of ordering the sending domain — so copy can be drafted and
client-reviewed while the domain is still warming, and a Role whose mailboxes
have not been named yet can still have a sequence. Sending setup attaches to the
campaign that exists, or creates one if none does. Multiple campaigns per Role
remains a later wave.

### V1-OUT-8 (amended) — two or three steps, ordered by day

A sequence is 2 or 3 email steps. A new sequence starts as 3 steps at day 0, day
3 and day 7; the CPL can change any day and can drop to 2 steps.

Day offsets are absolute days from that member's own enrolment, not gaps between
steps. Step 1 is always day 0. Offsets strictly increase down the sequence and
the last may not exceed **14 days**. Steps are ordered _by_ their day offset —
there is no separate reorder control, because a three-item list is reordered
faster by typing a number than by dragging, and a drag handle is the only way
position and schedule can end up disagreeing.

The last step is the breakup — a short, polite final note. That is a drafting
convention and a display property derived from being last; it is not separately
chosen and cannot contradict the sequence.

### V1-OUT-9 (amended) — the agent drafts the sequence once

On request, an agent drafts the whole sequence — every step's subject and body —
from the Role Brain, the Company Brain and the Role's stored job description. It
runs once per draft, not once per candidate, and the copy is the same for every
member.

It is given the step count and day offsets the CPL has chosen and returns exactly
that many steps. A per-step redraft is available. Every draft produces a new
sequence version, so nothing the CPL wrote is overwritten in place.

The draft records which Role Brain version, Company Brain version and JD version
it read, shown as provenance on the card. When one has moved on since, the editor
says so without forcing a redraft.

### V1-OUT-10 (amended) — a closed variable registry

Copy uses explicit fill-in variables, rendered in the editor exactly as written.
The registry is **closed** — an unregistered variable is refused at save, naming
it — because an unknown variable either ships literally to a candidate or
silently blanks, and save time is the only moment a person can fix either.

| Variable              | Source              | Notes                                                       |
| --------------------- | ------------------- | ----------------------------------------------------------- |
| `{first_name}`        | the member          | normalised to title case                                    |
| `{sender_first_name}` | the sending mailbox | `app.sending_inboxes.first_name`                            |
| `{sender_title}`      | the sending mailbox | available, but **not used by the default copy** — see below |
| `{role_title}`        | the Role            | convenience; a CPL may type it literally                    |
| `{company_name}`      | the Company         | convenience                                                 |

`{sender_title}` is available but unused by default: the composed closing
already carries the role on every message, and the shipped field guides CPLs
toward a job title ("such as Head of Talent"), which reads as a LinkedIn header
mid-sentence and correctly in a sign-off. A CPL who wants the role up front can
add it.

`{hook}` is cut with personalization. `{current_company}` is also cut: it comes
from search-level profile data that can be stale, and a wrong current employer in
a client-branded email is the client's embarrassment, not ours.

Variables appear in text only, never inside a link's URL. A literal `{` is not
supported in V1.

### V1-OUT-11 (amended) — preview by mailbox, beside the editor

Beside the editor, a preview renders any step exactly as it will be received: the
From line, the subject, the body with variables resolved and links live, and the
closing Provena composes for that mailbox.

The picker selects a **mailbox**, not a candidate. A Role sends from up to three
people, and the From line, the composed closing and `{sender_first_name}` all
change with them. Reading the same body as each sender is also how a CPL confirms
it is true from every seat (V1-OUT-37). First name previews against a clearly
labelled sample value.

Steps 2 and 3 preview as replies, showing the `Re:` subject they will carry.
Preview works before any mailbox exists, using a labelled placeholder sender, so
copy is reviewable during warm-up.

### V1-OUT-12 (amended) — everything editable; launching requires a pause to change

Every step's subject, body and day offset is editable, and steps can be added or
removed within the 2–3 bound. While the campaign is a draft, editing is
unrestricted.

Once launched, the sequence cannot be edited until the campaign is paused. Pause
→ edit → re-tick client review → resume is the sanctioned path, and requiring the
pause means nothing goes out while the copy is half-rewritten. **The version in
force for any send is the campaign's launched version at the moment that send is
scheduled**: mail already sent is history and is never rewritten, and members
mid-sequence receive their remaining steps from the new version once the campaign
resumes.

### V1-OUT-28 (amended) — client reviewed, with the diff that makes re-ticking honest

The sequence editor carries a "Client reviewed" checkbox and Launch is blocked
until it is ticked. The flow it records is human: the CPL walks the hiring
manager through the sequence, takes their changes, makes the edits, and ticks the
box. There is no client-facing approval screen in V1. The OS stores who ticked
it, when, and which version.

Any change to the sequence clears it. A save that changes nothing does not —
otherwise opening the editor and closing it destroys an attestation and costs a
phone call. The CPL may also withdraw the tick without editing.

**New:** when the tick is applied to a version that differs from one previously
reviewed, the confirmation shows what changed since the version the client last
saw. A two-word typo fix is then visibly not a reason to call the client again,
and a rewritten paragraph visibly is. Without this the rule degrades into a
checkbox people re-tick reflexively, which is the failure it exists to prevent.

### V1-OUT-29 — retired

Personalization is no longer required or wanted. The emails do not read the
candidate's profile, assert nothing specific about them, and carry no hook. The
requirement's surviving half — that a draft may assert only what its sources
actually say — is restated and broadened as V1-OUT-33: the grounding problem got
smaller but did not go away. It moved from "don't invent a fact about this
person" to "don't invent a fact about this client", which is the more
consequential of the two.

### V1-OUT-30 (new) — rich text, real links, no tracking

A step's body is rich text stored as a constrained HTML subset: paragraphs, line
breaks, links and unordered lists. Nothing else — no bold, no italic, no images, no
tables, no inline styles, no classes, no scripts. The subset is what a person
actually types in Gmail, and anything past it reads as marketing markup to both a
filter and a reader.

Links accept `https:` and `mailto:` only; every other scheme is refused at save,
naming the offending link. A link may show a phrase or the bare URL — both are
anchors. Emoji and emoticons are text, not markup, and pass through untouched.
Sanitisation happens **server-side on write**, not only in the editor, and the
stored sanitised value is both what the preview renders and what sends.

**Link and open tracking are off.** A rewritten tracking URL is visible to anyone
who hovers it and is exactly the tell this approach exists to avoid. V1 is
measured on reply rate, not open rate.

**No unsubscribe footer is appended, ever.** This is a personal email from one
person to another, not marketing, and a compliance footer under a four-line note
from a founder announces the machine louder than anything else on the page. A
"not interested" reply is the unsubscribe path and already suppresses that person
company-wide (V1-OUT-22). The US outreach-compliance question stays open in the
PRD where it belongs; it is not settled by a copy decision.

### V1-OUT-31 (new) — shared copy may never describe who is writing

A Role sends from up to three mailboxes, each a different person. Any body more
than one of them sends may never name or describe its sender in fixed text. "I'm
one of the co-founders" is true of one mailbox and false of another, and a
sequence sending from all three would put a false sentence in a real person's
name.

The sender enters the copy only through `{sender_first_name}`, resolved from the
mailbox that actually sends, and through the closing Provena composes beneath the
body from that mailbox's name and title. V1-OUT-37 carries the positive form of
this rule.

The field this needs **has shipped**: `app.sending_inboxes.title`, `not null`,
non-blank, bounded at 60 characters, replacing the free-text signature.

### V1-OUT-32 (new) — follow-ups are replies, and carry no subject of their own

Steps 2 and 3 are replies on step 1's thread, not new emails. A follow-up
arriving as a fresh message reads as a blast; a reply on the same thread reads as
a person bumping their own note, which is the whole illusion.

**Only step 1 has a subject field.** A reply does carry a subject — `Re:` plus
the original — but nobody types it: the sending client sets it, and the threading
comes from the `In-Reply-To` and `References` headers pointing at step 1's
message id. So the editor shows no subject field on steps 2 and 3, and the
preview shows the `Re:` line they will carry. There is nothing for a CPL to
decide, so there is no control.

A CPL never types "Re:" into a subject. A hand-typed "re:" on a message that is
not a reply is a trick, and it is the kind a recipient notices exactly once.

### V1-OUT-33 (new) — grounding, and what the copy may never say

A drafted email may assert only what the Role Brain, the Company Brain and the
job description actually say. Specifically, it may not:

- **Claim knowledge of the recipient.** No "I saw", "I noticed", "your work at".
  The single sentence about the recipient is a statement of intent — "thought
  your experience would be relevant" — which is honest, because the CPL did
  approve them against the Role's criteria.
- **State a compensation figure or band.** The Role Brain holds one; it is
  client-confidential and does not go to strangers unless the CPL puts it there
  deliberately.
- **Invent a URL.** It may use only URLs it was given — the Role's JD link and
  the Company's domain. Every other link is the CPL's to add.
- **Name an investor, round, customer or metric the Company Brain does not
  carry.** A fabricated fact in a client-branded email is a client-trust
  incident, not a copy defect: the client reads their own outreach eventually,
  and a made-up funding round is the sentence they will remember.
- **Mention the Role Brain's anti-patterns.** Those describe who we filter out.

Every drafted claim is checkable against a Brain item or a JD line, and the
editor exposes that provenance the way Brain items already do.

### V1-OUT-34 (new) — a member's sender never changes mid-sequence

A member is assigned one of the Role's ready mailboxes when they enter the
sequence, and every step they receive comes from that mailbox. Rotating senders
between steps would sign a follow-up to a person's own note with a different name
— the same failure V1-OUT-3 exists to prevent, arriving three days later.

If a member's mailbox is retired mid-sequence they stop and fall to manual
handling rather than switching sender: a warm mailbox is replaceable, a broken
thread is not. This is a backstop rather than a live path — `retire_role_sending`
now refuses with `campaign_live` when the Role's campaign is launched, and
retiring a single mailbox is not built at all.

Which mailbox gets which member is the dispatcher's decision. The constraint is
the campaign's, and it is stated here because it is invisible from the sending
side.

### V1-OUT-35 (new) — every send records the version that produced it

Each send stores the campaign version and step it came from. Reply rate is a
North-Star metric, dropping personalization is an explicit bet against it, and
copy will be rewritten between batches. Without the version on the send there is
no way afterwards to tell which words earned which replies — and no way to answer
whether the bet paid. One column now; unreconstructable later.

### V1-OUT-36 (new) — version history is visible and restorable

The sequence's versions are listed with their number, who saved them, when, how
they were made — agent-drafted, CPL-edited, restored — and which was
client-reviewed and which was launched. Any version can be read and restored.
Restoring appends a new version rather than rewinding, and clears the
client-reviewed tick like any other change.

This is what makes redrafting safe: a CPL who regenerates and dislikes the result
is one click from what they had.

### V1-OUT-37 (new) — one body, written so it is true from any seat

A founder and a Head of Talent do not write the same email, but the difference
sits in a narrow band and writing around it is cheaper than modelling it.
**The body speaks as the company, never as an individual with a role in the
hire.**

- "we're hiring" — not "I'm hiring", not "the founders are hiring"
- "happy to set up a chat with the team" — not "20 minutes with me and my
  co-founder", not "I'll introduce you to Sarah"
- nothing about the sender's own stake in the role: no "you'd be reporting to me"

Written that way, every sentence holds from any mailbox on the Role. "We're
building the payments layer" and "we just closed our Series B" are true of a
founder and a recruiter alike, because both work there.

**The sender's identity is not flattened by this** — it is carried somewhere
better. The From line says Sarah Chen, the greeting names her through
`{sender_first_name}`, and the composed closing says "Sarah Chen / Head of Talent
@ Warp". A candidate reads who wrote to them from those three places, not from
the register of the third paragraph.

**What it costs.** A little directness. "I'm hiring" is stronger than "we're
hiring", and a founder offering their own calendar is warmer than an offer of the
team's. That is the whole loss.

**Why it is safe to decide this way.** If the pilot shows a founder's mail needs
different words from a recruiter's, per-mailbox variants are an additive change:
a nullable mailbox column on the step table and a relaxed unique key, with every
existing row becoming the shared body. No backfill, no rewrite.

### V1-OUT-38 (new) — step 2 says something new, chosen for this role

The two emails do different jobs, and only one is role-tailored.

**Step 1 is company-level and stays that way.** What they do, why they are hiring
now, the ask, the links, and a short block of company highlights — revenue,
backers, team, traction. Those are credibility, and they are the same facts
whoever is reading.

**Step 2 adds one thing step 1 did not say, and that one thing is picked for the
seat.** "Give the product a look — most folks end up loving the attention to
detail and the UX" is a strong second email to a product designer or design
engineer. Sent to an outbound SDR it is close to noise: they want to know whether
the thing is sellable, whether the pipeline is real, and how much of the motion
would be theirs to build. Same company, same Brains, different fact.

The Role Brain carries a **selling points** section — one of its nine, rendered
on the Role Overview under that name — written for this role specifically. That
is the first place to look. The Company Brain's selling points are the second,
chosen for fit rather than taken in list order.

This is the surviving half of V1-OUT-29's second clause, moved from the candidate
up to the role.

### V1-OUT-39 (new) — a redraft carries the reason it was asked for

Redrafting — one step or the whole sequence — opens a short form before the agent
runs: what is wrong with the draft they have, and what they want instead. The
complaint is quick-pick chips with a free-text field beneath them for anything
the chips do not cover, the same shape the review queue's rejection picker uses
(V1-REV-6: chips plus free text, never chips alone). Both halves go into that
redraft's prompt **and** are stored.

Suggested chips: too long · wrong thing to highlight · too formal · too casual ·
says something untrue · weak opening · doesn't sound like the sender.

**Why stored.** It is the only structured record of where the drafting agent is
wrong. Version history preserves the before and after, but a pile of diffs with
no statement of intent between them cannot teach anything — the fix is legible,
the complaint is not. The product already solved this once for the Strategy:
V1-SRC-22 captures the CPL's own words as the reason, V1-SRC-23 requires a
one-line "why this change?" on a direct edit, and V1-SRC-24 stores every one as a
Feedback Event so later generation learns.

**What it costs.** Little. `app.feedback_events` already carries a kind enum,
`reason_code`, `reason_text`, `structured_feedback_json` and a
`strategy_version_id` for the analogous case. This adds a `copy_redraft` kind, a
pointer to the campaign version and step, and an entry in the existing constraint
that makes a reason mandatory for the kinds that need one.

Not asked on a first draft: there is nothing yet to react to.

---

## 4. Behaviour, without gaps

Each rule is stated so it becomes a test without a further conversation.

### A · Lifecycle and gates

| Id  | Rule                                                                                                                                                                                                                                      |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | The campaign is created on the first sequence save, idempotent against the one-per-Role key. Sending setup creates one only if none exists.                                                                                               |
| A2  | The sequence editor requires an approved Role Brain. Already true upstream — the Outreach tab is locked until approval — and drafting needs the Brain anyway.                                                                             |
| A3  | No writes on an archived Role. Un-archiving restores editability.                                                                                                                                                                         |
| A4  | Campaign status moves draft → launched → paused ↔ launched, and archived from any state with the Role.                                                                                                                                    |
| A5  | **Launch gates:** a sequence version with at least two steps, each with a non-blank body and step 1 with a non-blank subject; a client-reviewed tick on _that exact_ version; at least one warmed mailbox; at least one published member. |
| A6  | Nothing in this section contacts a provider or appends an outbox row. The only external cost is an explicit draft request.                                                                                                                |

> **A hole to close.** The live launch gate accepts a version with _zero_ steps:
> `setup_role_sending` creates an empty version 1 as a side effect, and the gate
> only tests that `current_version_id` resolves to a row. A5 is the fix. Two
> repairs travel with it: `subject_template` gets the non-blank check the table
> already has for `body_template`, and the empty version 1 stops being created
> at setup.

### B · The editor

| Id  | Rule                                                                                                                                                                                                                                                                                                                                                                    |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | Two or three steps. Add disabled at three, remove at two, and the command refuses both regardless of what the UI allowed.                                                                                                                                                                                                                                               |
| B2  | A new sequence is three steps at day 0, 3 and 7.                                                                                                                                                                                                                                                                                                                        |
| B3  | Day offsets are non-negative integers; step 1 is 0; each strictly greater than the one before; the last at most 14.                                                                                                                                                                                                                                                     |
| B4  | Steps are ordered by day offset. Changing a day reorders. Stored position is derived, never independently set.                                                                                                                                                                                                                                                          |
| B5  | Step 1's subject is required, non-blank, at most 200 characters. Steps 2 and 3 have no subject field at all (V1-OUT-32).                                                                                                                                                                                                                                                |
| B6  | Body required, non-blank once tags are stripped, at most 10,000 characters of stored HTML. No word-count guidance: the real follow-ups run 25–35 words, and a suggested range that disagrees with the reference copy teaches the wrong thing.                                                                                                                           |
| B7  | Allowed tags: `p`, `br`, `a[href]`, `ul`, `li`. Everything else is stripped on save, and the editor re-renders from the stored value afterwards so the CPL sees what was kept. **Amended 2026-09-04:** `strong`/`b` and `em`/`i` dropped — the reference copy in §2 uses neither, and bold in a four-line personal note reads as marketing. See `architecture.md` §3.3. |
| B8  | `href` accepts `https:` and `mailto:` only. Anything else is refused at save with the link named.                                                                                                                                                                                                                                                                       |
| B9  | Only registered variables. An unregistered token is refused at save, named in the error.                                                                                                                                                                                                                                                                                |
| B10 | Variables live in text only. A variable inside an `href` is refused — a malformed URL from substitution is a broken link in a client-branded email, and there is no use for it.                                                                                                                                                                                         |
| B11 | Insert helpers: the Role's JD URL, when the JD arrived as a URL rather than pasted text, and the Company's domain, offered as one-click link inserts.                                                                                                                                                                                                                   |
| B12 | The closing is never typed into the body. Provena composes it through `composeSenderClosing` in `packages/domain`. **The body must not end with the sender's name** — that duplicates the first composed line. Caught by visibility: the preview always shows the composed block.                                                                                       |
| B13 | One body per step, shared by every mailbox on the Role. There is no per-sender copy in V1 (V1-OUT-37).                                                                                                                                                                                                                                                                  |

### C · Versions and saving

| Id  | Rule                                                                                                                                                                                                     |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| C1  | Versions are append-only. One save creates at most one version.                                                                                                                                          |
| C2  | A save whose normalised content equals the current version creates nothing and leaves the client-reviewed tick intact. Normalised content is the ordered list of day offset, subject and sanitised body. |
| C3  | Saving is explicit, never per keystroke. Leaving the editor dirty warns.                                                                                                                                 |
| C4  | Each version records author, timestamp and origin: agent-drafted, CPL-edited or restored.                                                                                                                |
| C5  | Saves take the campaign's expected lock version and return a conflict rather than overwriting.                                                                                                           |
| C6  | Versions are never deleted.                                                                                                                                                                              |

### D · Client review

| Id  | Rule                                                                                                                           |
| --- | ------------------------------------------------------------------------------------------------------------------------------ |
| D1  | Ticking stores the member, the timestamp and the version.                                                                      |
| D2  | Any content change clears it — which falls out of C1 and C2 rather than being something a caller must remember to do.          |
| D3  | The CPL may untick without editing.                                                                                            |
| D4  | Re-ticking after a change shows a diff against the last reviewed version before confirming.                                    |
| D5  | The tick gates Launch only. Publishing candidates does not require it: publishing spends enrichment money but contacts nobody. |
| D6  | Any active Member may tick. The OS stores who; there is no permission tier to invent.                                          |

### E · Drafting

| Id  | Rule                                                                                                                                                                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| E1  | One action drafts the whole sequence; a per-step action redrafts one email. Both, when re-drafting, first collect the CPL's instruction and complaint (V1-OUT-39) and carry them into that run's prompt.                                                                                                  |
| E2  | Inputs: the current Role Brain, the current Company Brain, the Role's latest JD version, the Role title, the Company name, each mailbox's name and title, and the CPL's chosen step count and day offsets.                                                                                                |
| E2b | The agent is told the company-voice rule (V1-OUT-37) and is given every mailbox's title, so it can check its own draft reads true from each of them. It produces one body per step.                                                                                                                       |
| E3  | Output is structured per step — subject and body — and validated against the same tag subset, variable registry and link rules a manual save is. Invalid output is a visible failure, never silently repaired.                                                                                            |
| E4  | A draft produces a version. It never overwrites in place, so a regeneration the CPL dislikes is one restore away (V1-OUT-36).                                                                                                                                                                             |
| E5  | All three inputs are live. The Company Brain's sections map onto the message almost one to one: `what_they_do` is the opening sentence, `stage_and_funding` the "why now", `selling_point` the highlights block. A Company whose Brain is still generating blocks drafting with a wait, not a thin draft. |
| E6  | Provenance is recorded and displayed — "drafted from Role Brain v2 · Company Brain v1 · JD v3" — and flagged when a source has moved on, without forcing a redraft.                                                                                                                                       |
| E7  | The prohibitions in V1-OUT-33 are checked on the way out, not trusted to the prompt.                                                                                                                                                                                                                      |
| E8  | The agent drafts to the anatomy in §2. That shape is instruction and documentation, not validation.                                                                                                                                                                                                       |
| E9  | Step 1's highlights come from the Company Brain and are not role-tailored. Step 2's one new fact is picked for the seat, from the Role Brain's selling points first and the Company Brain's second (V1-OUT-38).                                                                                           |

### F · Preview

| Id  | Rule                                                                                                                                                                            |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F1  | The sample first name is a fixed, obviously-sample value, labelled as one.                                                                                                      |
| F2  | With no mailbox yet, a labelled placeholder sender stands in, so copy is reviewable during warm-up.                                                                             |
| F3  | The preview renders through the same sanitiser a save uses, so it can never show markup that would be stripped. While the editor is dirty it is marked as showing unsaved copy. |
| F4  | The preview renders the composed closing through `composeSenderClosing` — the same function the send path uses — and, for steps 2 and 3, the `Re:` subject.                     |
| F5  | Switching mailbox re-renders the same body with that sender's From line, title and composed closing — the fastest way to catch a sentence only true of one of them.             |

### G · States the screen must have

| Id  | Rule                                                                                                                                                                                                                                    |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | No sequence yet: the card offers "Draft the sequence" and "Write it myself". With auto-draft this is the fallback after a failure, not the way in.                                                                                      |
| G2  | Drafting in progress: visible progress, editor read-only, the CPL free to leave the page.                                                                                                                                               |
| G3  | Drafting failures are six distinct visible states, matching the set the Role Brain adapter established: configuration missing, provider out of credit, refusal, timeout, invalid output, retries exhausted. Each names what to do next. |
| G4  | Launched: editor read-only with a "Pause to edit" action.                                                                                                                                                                               |
| G5  | Archived Role: read-only, no actions.                                                                                                                                                                                                   |

### H · Access, audit, cost

| Id  | Rule                                                                                                                                                                                                                                                            |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1  | Every read and write sits behind the active-Member check, as the rest of the product does.                                                                                                                                                                      |
| H2  | Audit events for: version saved, draft requested, draft completed or failed, review ticked or unticked, version restored. Each records the action, the version number and the actor — not the copy, which lives in the version rows and is client-confidential. |
| H3  | No provider call, no outbox row and no AI spend outside an explicit draft request.                                                                                                                                                                              |

---

## 5. What this demands of publishing and sending

Sending mechanics are out of scope. These constraints are not, and are cheaper to
design for now than to discover during the dispatcher build.

| Id  | Constraint                                                                                                                                               |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | A member's mailbox is sticky for their whole sequence (V1-OUT-34).                                                                                       |
| S2  | Steps 2 and 3 thread on step 1 (V1-OUT-32). Needs a provider that threads; if Instantly cannot, that is a constraint to surface, not to fake with "Re:". |
| S3  | The closing is composed at send from the sending mailbox and the Company, never stored in the body. Instantly's account signature stays null.            |
| S4  | Variables resolve at send, against the sticky mailbox and that member.                                                                                   |
| S5  | A member with no usable first name is blocked into a visible needs-attention state. Never "Hi ,".                                                        |
| S6  | Link tracking, open tracking and appended unsubscribe footers are all off (V1-OUT-30).                                                                   |
| S7  | Each send records the campaign version and step in force (V1-OUT-35).                                                                                    |
| S8  | Every member receives the same body; only the sender's variables and composed closing differ (V1-OUT-37).                                                |

**Genuinely out of scope and unaffected:** the fifteen-a-day cap, send
scheduling, slow ramp, which mailbox gets which member, contact enrichment, the
LinkedIn-only split, and the HeyReach export.

**Three mailboxes, in one sentence.** They change two things about campaigns: the
body may not describe its sender in fixed text and must read true from any seat,
and a member must keep the same sender for the whole sequence. Everything else
about three mailboxes is capacity, and capacity is the dispatcher's.

---

## 6. The CPL at thirty roles

Campaign setup happens once per Role, so at thirty roles it is not where the
hours go — triage and review are. But it lands in the same week as intake, Brain
approval, strategy and sourcing, so it competes with all of them. The target is
ten minutes, once, with nothing to remember afterwards.

### P1 — draft the sequence automatically when the Brain is approved (agreed)

Every input the agent needs exists the moment the Role Brain is approved, which
is also when the Outreach tab unlocks. Waiting for the CPL to press a button buys
nothing and costs a wait at the busiest point in a Role's life. Auto-drafting
means the CPL opens Outreach and reads rather than waits. The cost is one AI call
on Roles that never launch — one call, not one per candidate. The manual "Draft
the sequence" action stays, for redrafts.

### P2 — preview stays a mailbox picker (considered, declined)

A combined strip listing every sender's From line and closing at once was
proposed, on the grounds that a shared body makes switching redundant. Declined:
per-sender copy is a live possibility later (V1-OUT-37 records that variants are
an additive migration away), and the moment a sender has their own words a strip
showing three closings is the wrong control. The picker is forward-compatible;
the strip is not.

### P3 — pause-to-edit is a trap, and two things fix it (agreed)

A CPL pauses a live campaign to fix a typo, gets pulled into triage, and it is
still paused on Friday. Nothing sends and nothing says so. Two mitigations, both
cheap: the collapsed line reads _nothing is sending_ rather than merely "paused",
and Resume sits with the save and the re-tick.

**No stored pause reason.** Nothing would read it — that distinction only pays
for a nudge or a cross-role view, and neither is in scope. It is also derivable:
a campaign paused with `current_version_id` ahead of `launched_version_id` is one
somebody is mid-edit on.

### One operational note, not a build item

The review tick attests to a conversation with the hiring manager. Thirty
separate calls is not a workable ask, and a gate that is inconvenient enough gets
ticked without the call. It does not need its own call: V1-INT-28 already
establishes a recurring weekly sync with each hiring manager, and three short
emails fit inside it. That is also the strongest argument for P1 — the copy has
to exist before the sync.

### What already works, and should not be traded away

Every repeated decision has a default: three steps, day 0 / 3 / 7, drafted copy,
inserted links. The only thing requiring real thought per Role is whether the
words are true.

---

## 7. Where this meets the shipped sending work

Verified against `origin/main` at `56e1717`, with the whole sending track merged.

### Already built — this slice inherits it

| Id  | Fact                                                                                                                                                                                                                                                                                                           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | **The Launch card's three gate rows exist.** `gateOrder` in `launch-card.tsx` is `warmedInbox`, `clientReview`, `publishedMembers`, and reason copy for `sequence_version` and `client_review` is already in `en.json`. This slice adds nothing here and makes an existing row satisfiable.                    |
| M2  | `launchGates` is already on the view model, projected from `private.launch_campaign`.                                                                                                                                                                                                                          |
| M3  | `campaignId` and `campaignLockVersion` are already on `OutreachSendingView`. The Sequence card should extend the same loader rather than open its own, so both cards read one campaign at one lock version.                                                                                                    |
| M4  | The collapsed-line pattern is set: `OutreachSummaryLine` is a discriminated union decided in the view model precisely so two surfaces cannot phrase one state differently.                                                                                                                                     |
| M5  | Relative times are formatted against `generatedAt`, not the client clock, so server and hydrated renders agree.                                                                                                                                                                                                |
| M6  | Mailbox first and last names are split, so `{sender_first_name}` reads a real column.                                                                                                                                                                                                                          |
| M7  | The Company Brain is fully live — generation, reads, recovery, edits and monthly refresh.                                                                                                                                                                                                                      |
| M8  | **The whole sending track has shipped.** `app.sending_inboxes.title` is `not null`, non-blank, bounded at 60; `signature_text` is gone; and `composeSenderClosing` in `packages/domain/src/sender-closing.ts` is the one function this slice calls for the closing, in the preview and on the send path alike. |
| M9  | **The migration queue is clear.** Sending's last migration is `20260904070000_mailbox_title.sql`. This slice's first is the next one.                                                                                                                                                                          |

### What this slice owns

**Database** — sequence save and client-review commands; the launch gate raised
to two steps (A5); non-blank `subject_template`; no empty version 1 at sending
setup; the `copy_redraft` feedback kind (V1-OUT-39).

**Application and web** — the Sequence card's states (see `screens.md`); the
rich-text editor and its sanitiser; preview with its mailbox picker; extending
the outreach loader rather than replacing it.

**Workflow** — the copy-drafting agent on the pattern the Brain adapters set; its
six failure states; auto-draft on Brain approval (P1).

---

## 8. Decisions, all closed

| Id  | Question                             | Settled                                                                                                     |
| --- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| D1  | Rich text or markdown                | Rich text — link and bullet list. Bold dropped 2026-09-04; see B7                                           |
| D2  | `{role_title}` / `{company_name}`    | Kept as convenience variables                                                                               |
| D3  | Sender title per mailbox             | Yes — shipped                                                                                               |
| D4  | Ceiling on the last step             | 14 days                                                                                                     |
| D5  | Unsubscribe footer                   | None. Personal mail, not marketing                                                                          |
| D6  | Post-launch editing                  | Pause → edit → re-tick → resume                                                                             |
| D7  | Shareable render for the review call | Dropped                                                                                                     |
| D8  | Per-sender copy variants             | No — one body, written in company voice                                                                     |
| D9  | A voice note on each mailbox         | Skipped — its purpose died with D8                                                                          |
| D10 | Optional title used mid-sentence     | Title is required (shipped); the role is stated in the closing, and the default greeting does not repeat it |
