# PRD §3.4 "Publishing & sending" — requirements, screens and gaps

Understanding brief for three planned projects. Read-only research against
`main` at `5f00f87` on 2026-09-05. Requirement text is quoted verbatim from
`docs/PRD.md`; `[…]` marks an elision inside a quote. Status claims in §5 come
from `AGENTS.md`, `README.md`, and a quick grep of code and migrations — the
code briefs are authoritative where they disagree.

Projects: **(A) Publish** — select from the Ready pool into the campaign, the
fourth launch gate, LinkedIn-only export. **(B) Contact Enrichment** — Crust Data
person contact enrichment plus verification, LinkedIn-only flagging, hit-rate
tracking, Clay as measured contingency. **(C) Sending** — Instantly campaign,
leads and copy, the 15/day cap and ramp, stop on reply, reply/bounce/unsubscribe
webhooks, "sequence completed — no response", send-time suppression.

Two PRD references to "the Open Questions section of the full PRD" (lines 42
and 204) point at a section `docs/PRD.md` does not contain. The US compliance
question has no home in the repo.

---

## 1. PRD requirements, verbatim, grouped by project

### 1.1 Shared context (all three)

**North-Star metrics**

> - Reply rate on outreach (provisional bar: ~11%).
> - Time to first submitted candidate — from intake call to first candidate in the client's Slack (target: under 5 business days). The 4–5 day mailbox warm-up (V1-OUT-27) is the binding constraint on this number; every other setup step can run in parallel with it.

**§2 Core Object Model**

> A Company is a client. It has many Roles, one Company Brain, its Slack connection, one suppression list, and rollup stats. Sending domains and mailboxes are listed at Company level but owned by individual Roles (V1-OUT-1).

> A Role […] has: a status (Draft / Active / Paused / Archived), […] one sending domain with up to three mailboxes on it (V1-OUT-1/2), its outreach campaign, and its pile of feedback. Archiving a Role stops its campaign but keeps the domain and mailboxes attached […]

> A Candidate is one person, attached to one Role. They carry their profile data […] their contact info once enriched, their tier and score and the one-line reason for it, their current state (see the pipeline states in §3.0), and every message ever exchanged with them.

> A Campaign is a Role's sequence: the email steps and delays, the copy — one body per step, the same for every member — its published members, and which exact version was marked client-reviewed (V1-OUT-28). Every save appends an immutable version rather than overwriting; the client-review mark is a pointer at one of them, so an edit re-closes the launch gate by no longer matching rather than by anything clearing it. It carries nothing about who the mail comes from — that belongs to the mailbox it leaves through (V1-OUT-3).

> A Reply is an inbound message from a candidate, linked to its Candidate and Campaign, with an AI label (Interested / Not Interested / Other). A reply that cannot be linked to a Candidate is held in the Unmatched bucket until the CPL links it by hand (V1-TRI-17/24).

**§3 scope note**

> V1 deliberately leaves out: LinkedIn campaign creation inside the OS (campaigns are built and run by hand in HeyReach — though LinkedIn _replies_ do sync read-only into Triage, §3.5) […] building our own email infrastructure (we rent Instantly) […] Scope note: all clients and candidates are US-based — this simplifies compliance and email timing (see the Open Questions section of the full PRD).

**§3.0 Candidate pipeline states (build these exactly)**

> Surfaced → CPL-Approved or CPL-Rejected (with reason) → Published → In-Sequence → Replied (with label) → Submitted → Client-Approved or Client-Passed (with feedback) → Introduced → Scheduled → Interviewing → Offer. Every state change is timestamped and logged. The V2 analytics page is just a view over this log.

**§3.4 plain-English framing**

> **Where things live.** The campaign — the sequence, the copy, the gates, who's in it — lives in Provena OS. Instantly is only the sending engine underneath: our OS tells it what to send, to whom, from which mailbox, and it presses send, respects the daily cap, stops on reply, and pipes replies back to us. The CPL never works inside Instantly's dashboard; it's plumbing. LinkedIn is the exception in V1: it runs by hand in HeyReach, outside the OS entirely.

> **What a campaign is.** One campaign per role. It has three parts: (1) a sequence — 2 or 3 email steps spaced over days, ending in a polite breakup; (2) the copy […] **the same for every member**; (3) its members — the candidates the CPL has published into it. A candidate isn't "in the campaign" until the CPL explicitly puts them there. The sending identity is not a fourth part: the Role's mailboxes carry it, and a campaign sends across all of them (V1-OUT-3).

> **The life of a campaign, start to finish:** […] once at least one mailbox is warmed and the sequence is client-reviewed, the CPL publishes candidates from the Ready pool → publishing triggers enrichment to find each person's email → candidates with an email enter the sequence via Instantly; candidates without one are flagged LinkedIn-only and exported to HeyReach → sends go out day 0, day 3, day 7 → the moment anyone replies, their sequence stops and the reply lands in Triage. From here on, that candidate belongs to Triage (§3.5), not the campaign.

> **The three hard gates, and why each exists:** (1) a warmed mailbox — sending from a cold mailbox torches deliverability for every future campaign on that domain; (2) client-reviewed sequence — […] (V1-OUT-28); (3) explicit publish — no candidate is ever emailed automatically just because they were approved, so the CPL always controls exactly who gets contacted and when. All three are enforced by the Launch button staying disabled until every gate is green.

**§3.10 platform**

> - **V1-PLT-2:** Every candidate state change is timestamped and written to an event log. (V2's analytics is a view over this log, not a new system.)

### 1.2 Project A — Publish

> - **V1-REV-10:** Approved candidates land in the role's Ready pool.

> - **V1-INT-17:** A role cannot publish candidates to outreach until it has a JD, a Slack channel, and a warmed sending mailbox. The OS shows exactly which of these are missing.

> - **V1-OUT-16 (CPL):** "Publish to Outreach" is an explicit action: from the Outreach tab, the CPL selects candidates from the Ready pool (all of them or a hand-picked subset) and confirms. Only then do those candidates belong to the campaign. Approving a candidate in the review queue never emails anyone by itself.

> - **V1-OUT-19 (CPL):** LinkedIn-only candidates export as a HeyReach-formatted CSV in one click. The CPL runs the LinkedIn campaign in HeyReach by hand; replies flow back automatically via the read-only sync (V1-TRI-16), so nothing is logged by hand.

> - **V1-OUT-28 (CPL):** […] Launch is blocked until it is ticked. No email leaves the campaign until it is ticked, whatever order the CPL does publish and launch in. […]

> - **V1-OUT-12 (CPL, amended):** […] Once launched, the sequence cannot be edited until the campaign is **paused**; pause → edit → re-tick client review → resume is the sanctioned path, and requiring the pause means nothing goes out while the copy is half-rewritten.

Shared with B: V1-OUT-17 (enrichment "runs only when a candidate is published"),
V1-OUT-18 (the LinkedIn-only flag Publish surfaces). Shared with C: the
three-gate Launch button, V1-SRC-18 (90-day recontact), V1-DSH-1's
"Contacted / In-sequence" column.

> - **V1-SRC-18:** Within one Company, a candidate contacted for any role in the last 90 days can't be surfaced for another role unless the CPL explicitly overrides.

> - **V1-DSH-1 (CPL):** […] Contacted / In-sequence — is the outreach machine actually running (raw volume counts).

### 1.3 Project B — Contact Enrichment

> - **V1-SRC-7:** […] The two paid per-person calls are both held back behind our own scoring, and they are separate things that happen at different moments: **profile enrichment** buys extra evidence about a person (their About text, honors, certifications) and runs on Tier 1 only, after scoring (V1-REV-13); **contact enrichment** buys a personal email address and runs only at publish (V1-OUT-17). Neither ever runs on the whole batch.

> - **V1-REV-11:** […] Either way review happens before contact enrichment (V1-OUT-17), so nothing on this card may depend on the publish-time step. […]

> **How contact enrichment works (plain English):** This is the second of V1's two paid per-person calls and should not be confused with the profile enrichment that runs at review (V1-REV-13) — that one buys evidence about a person, this one buys a way to reach them. Sourcing gives us the professional profile — name, title, career history, LinkedIn URL — but not the thing we need to contact them: a personal email. (Work emails are off-limits: monitored, awkward, and dead the day they leave.) Enrichment is the publish-time step that finds that address. V1 starts with Crust Data's own person-enrichment API as the only enrichment source — we're already paying them for sourcing, and one vendor is simpler than two. Whatever finds an address, a verification pass (is this mailbox real and accepting mail?) always follows, because sending to dead addresses causes bounces, and bounces poison a freshly warmed domain. Only verified emails enter a sequence; "found but unverified" counts as not deliverable. The CPL never touches any of this — it's plumbing the OS calls over API when Publish is clicked.

> Clay is the contingency, not the default. Crust Data's email coverage skews toward business emails, so its personal-email hit rate is the open risk. We measure it from day one: if fewer than ~70% of published candidates get a verified personal email from Crust Data over the first ~100 published, add Clay as the fallback layer — Clay is a waterfall over a dozen-plus contact-data providers (it tries provider #1, then #2 on a miss, paying only on hits), which is why its personal-email find-rate beats any single source. Wired in behind the same Publish button: try Crust first, fall through to Clay on a miss. Nothing about the CPL's flow changes either way — the Publish button, the enrichment step, and the LinkedIn-only flag behave identically regardless of which vendor answers.

> - **V1-OUT-17:** Contact enrichment runs only when a candidate is published — never on the whole sourced batch. It's the per-candidate cost of the pipeline: enriching all 300 sourced profiles would pay for the half the CPL rejects, while enriching only the ~30–50 published per batch makes the same budget go 5–10x further. V1 enriches through Crust Data's person-enrichment API; the OS tracks the verified-personal-email hit rate, and Clay is added as the fallback waterfall only if Crust Data's hit rate proves poor (below ~70% over the first ~100 published candidates). Results (verified email, or nothing) are stored on the Candidate record.

> - **V1-OUT-18:** A published candidate with no verified email after contact enrichment — whether nothing was found, or something was found but failed verification — is flagged "LinkedIn-only" and never enters the email sequence.

> - **V1-TRI-2 (AI):** […] we send to personal addresses, never work ones (see the enrichment note in §3.4), and personal inboxes don't send out-of-office autoresponders […]

> - **V1-TRI-13 (CPL):** A "use my other email" reply lets the CPL update the address and resume the sequence with one click.

### 1.4 Project C — Sending

**Sending infrastructure (mostly shipped; C inherits the cap, ramp and warm-up
measurement clauses)**

> - **V1-OUT-4:** Campaigns cannot launch until at least one of the Role's mailboxes has finished warming up. Hard block.

> - **V1-OUT-5:** A mailbox sends at most **15 emails a day**, and **that number is Provena's, not the provider's**. Instantly will permit more — its guidance names 30 for a standard mailbox, its done-for-you AirMail product nearer 20 — and we hold ourselves lower anyway. […] Where our number and the provider's disagree, the lower one governs, and the lower one is always ours.
>
>   A Role's capacity is therefore 15 × the mailboxes that can send today: **45 a day with all three warm**, 30 with two, 15 the day the first one clears warm-up. A Role does not wait for the full set — launch asks whether any mailbox can send (V1-OUT-4), so a Role starts at 15 and rises as the others come up, and a mailbox added months later warms without interrupting a running campaign. The sizing comes from the batch: a three-step sequence over fifty published candidates is roughly a hundred and fifty sends a week, about thirty a working day […]
>
>   New mailboxes still ramp — around 10/day on the first sending day, rising to the 15 ceiling over the following week (Instantly's slow-ramp feature does this automatically — turn it on). […] Warmup stays on permanently.
>
>   **Nothing enforces the cap today, because nothing sends today.** The number is a stored policy value rather than a constant, so moving it is a settings change rather than a deploy, and the dispatcher that eventually pushes sends to Instantly is what has to read it and stay under it. Until that dispatcher exists the 15 is a stated intent and no more […]

> - **V1-OUT-27:** […] Treat 4–5 days as a measured assumption rather than a settled fact — the OS tracks bounce rate and spam-complaint rate per mailbox from the first send, and if either climbs on the pilot client the number goes back up before a second client is onboarded.

> - **V1-OUT-2:** […] When Sarah leaves, sarah@ is dead weight: […] the Role retires it and warms a new mailbox. […]

> - **V1-OUT-3:** […] Whether a hiring manager's own mailbox could carry the mail instead — their real address on the client's real domain, rather than a named person on a lookalike — is an open product question, not planned behaviour. Nothing in V1 connects a personal mailbox.

**Publishing & sending**

> - **V1-OUT-20:** Published candidates with a deliverable email enter the sequence, and all sends execute through the Instantly API — our OS pushes the campaign, the leads, and the sequence's copy to Instantly — one body per step, the same for every member (V1-OUT-29) — and Instantly schedules the actual sends within the daily cap.

> - **V1-OUT-21:** Any reply from a candidate stops their remaining sequence steps immediately (Instantly does this natively), and the reply flows into Triage (V1-TRI-1). A candidate who finishes all steps with no reply is marked "sequence completed — no response" and counts against the role's runway math.

**Suppression (non-negotiable correctness)**

> - **V1-SRC-19:** Every Company has one internal suppression list: everyone who unsubscribed, bounced, replied not-interested, or was manually added. It is checked when candidates are surfaced.
> - **V1-SRC-20:** The suppression list is checked again at send time. (Two independent checks, on purpose.)

> - **V1-OUT-25 (CPL):** The CPL can manually add a person (name plus email and/or LinkedIn URL) to a Company's suppression list. This is how a client's "please don't contact these people" is handled in V1 — no CSV machinery needed.
> - **V1-OUT-22:** An unsubscribe or "not interested" suppresses that person across the entire Company, automatically.
> - **V1-OUT-23:** A bounce marks the email invalid and pauses the candidate.
> - **V1-OUT-24:** Suppression takes one click for the CPL and is honored everywhere, instantly. (The US outreach-compliance question is tracked in the full PRD's Open Questions. V1 must at minimum do suppression perfectly.)

> - **V1-INT-15:** The form accepts an optional do-not-contact CSV upload […] Uploaded entries go straight onto the Company's suppression list (V1-SRC-19), so they're blocked at both sourcing and send by the same machinery as everything else.

**Triage touchpoints**

> **What happens:** replies from both channels land in one inbox, pre-sorted by AI. Email arrives via Instantly webhooks; LinkedIn arrives via a read-only sync from HeyReach's API […]

> - **V1-TRI-1:** Every email reply flows into the OS Triage inbox via Instantly webhooks.
> - **V1-TRI-6 (CPL):** […] **Decline** is _we_ said no […] closes the thread quietly **without** suppressing […] **Not Interested** is _they_ said no, and it closes the thread **and** suppresses them company-wide (V1-OUT-22). […]
> - **V1-TRI-7 (CPL):** Reply opens a compose box that sends from the Role's sending mailbox.
> - **V1-TRI-16:** The OS polls HeyReach's API for new LinkedIn replies and pulls them into Triage. Read-only: campaign creation and management stay in HeyReach's own dashboard (V1-OUT-19).
> - **V1-TRI-17:** Each synced reply is matched to its Candidate record by LinkedIn URL (the same URL we exported to HeyReach). A reply that can't be matched lands in the Unmatched bucket for the CPL to link manually (V1-TRI-24).
> - **V1-TRI-24:** […] In practice only LinkedIn replies land here (V1-TRI-17); email replies arrive from Instantly already tied to the lead we pushed.

**§3.7 / §3.8 counting**

> - **V1-SCH-2:** The OS drafts an intro email on the candidate's existing thread, from the Role's sending mailbox, containing the role's scheduling link.

> - **V1-DSH-3:** […] Draft — roles being set up: created but Brain unapproved, mailbox still warming.

"Runway math" appears in the PRD exactly once (V1-OUT-21) and is never
defined. §3.7 and §3.8 contain no formula.

**Amended requirements C must honour (from
`docs/plans/campaign-sequences/requirements.md`, which supersedes PRD
§3.4 "Campaigns")**

> ### V1-OUT-30 (new) — rich text, real links, no tracking
>
> […] **Link and open tracking are off.** A rewritten tracking URL is visible to anyone who hovers it […] **No unsubscribe footer is appended, ever.** […] A "not interested" reply is the unsubscribe path and already suppresses that person company-wide (V1-OUT-22). The US outreach-compliance question stays open in the PRD where it belongs; it is not settled by a copy decision.

> ### V1-OUT-32 (new) — follow-ups are replies, and carry no subject of their own
>
> Steps 2 and 3 are replies on step 1's thread, not new emails. […] the threading comes from the `In-Reply-To` and `References` headers pointing at step 1's message id.

> ### V1-OUT-34 (new) — a member's sender never changes mid-sequence
>
> A member is assigned one of the Role's ready mailboxes when they enter the sequence, and every step they receive comes from that mailbox. […] If a member's mailbox is retired mid-sequence they stop and fall to manual handling rather than switching sender […] Which mailbox gets which member is the dispatcher's decision.

> ### V1-OUT-35 (new) — every send records the version that produced it
>
> Each send stores the campaign version and step it came from.

> ## 5. What this demands of publishing and sending
>
> | S1 | A member's mailbox is sticky for their whole sequence (V1-OUT-34). |
> | S2 | Steps 2 and 3 thread on step 1 (V1-OUT-32). Needs a provider that threads; if Instantly cannot, that is a constraint to surface, not to fake with "Re:". |
> | S3 | The closing is composed at send from the sending mailbox and the Company, never stored in the body. Instantly's account signature stays null. |
> | S4 | Variables resolve at send, against the sticky mailbox and that member. |
> | S5 | A member with no usable first name is blocked into a visible needs-attention state. Never "Hi ,". |
> | S6 | Link tracking, open tracking and appended unsubscribe footers are all off (V1-OUT-30). |
> | S7 | Each send records the campaign version and step in force (V1-OUT-35). |
> | S8 | Every member receives the same body; only the sender's variables and composed closing differ (V1-OUT-37). |
>
> **Genuinely out of scope and unaffected:** the fifteen-a-day cap, send scheduling, slow ramp, which mailbox gets which member, contact enrichment, the LinkedIn-only split, and the HeyReach export.

### 1.5 §3.9 screens (A/B/C)

> #### V1-SCR-5 — Role header
>
> The publish-gate checklist: JD ✓ / Slack channel ✓ / warmed mailbox ✓ — each unmet item in warning color with a link to fix it.

> #### V1-SCR-9 — Role: Candidates tab
>
> A filterable table of every candidate on the role; filter by pipeline state (§3.0).
> Clicking a row opens a right-side drawer.
> Drawer contents: profile summary, tier + reason, contact info (once enriched), the state timeline with timestamps, the full message history (email, LinkedIn, and client-thread comments per V1-CLI-12).
> Drawer manual controls: change state, add to suppression, export to HeyReach CSV if LinkedIn-only.

> #### V1-SCR-10 — Role: Outreach tab (the campaign builder)
>
> Top: the sending setup card — the Role's domain, its mailboxes with the person each one is, warmup status and safe-to-send date per mailbox (4–5 days, V1-OUT-27), and the Role's daily capacity as 15 × the mailboxes that can send (V1-OUT-5). Before setup, one action that orders the domain and its mailboxes together (V1-OUT-1).
> Middle: the sequence editor […] A history sheet lists every version the campaign has had, readable and restorable; restoring appends rather than rewinds.
> With the editor: the "Client reviewed" checkbox […] A launched campaign carries one action, Pause to edit, and resumes with the re-tick carried by the resume.
> Next to it: the preview pane with a **mailbox** picker […]
> Bottom: the "Publish candidates" flow — pick from the Ready pool, confirm, watch contact-enrichment results come back (email found vs. LinkedIn-only).
> The Launch button, disabled until at least one mailbox is warmed and the sequence is marked client-reviewed. The disabled state names which gate is unmet, and when no mailbox is ready it names the one closest to ready rather than refusing without a reason.

Note the internal contradiction: the framing text names **three** hard gates
and the screen text names **two** for the Launch button; the shipped
`private.launch_campaign` enforces four operands (`sequence_version`, warm-up,
`client_review`, `published_members`).

> #### V1-SCR-12 — Company page
>
> The sending infrastructure register: every domain at this Company, the Role that owns each one, and its mailboxes with their warmup states. Read-only — sending is set up from the Role that will use it (V1-SCR-10) […]
> The suppression list: viewable, searchable, with the manual-add form (V1-OUT-25).

> #### V1-SCR-13 — Settings
>
> The Instantly connection status.
> The HeyReach connection status (for the read-only inbox sync, V1-TRI-16).

---

## 2. What the design handoff has

Files: `docs/design_handoff_provena_os/README.md`,
`docs/design_handoff_provena_os/Provena OS Wireframes.dc.html` (one file, 35
artboards with stable ids; BUILD NOTES visible), `support.js`,
`uploads/provena-logo.png`. Relevant artboards: `2s` `2o` `2i` `2t` `2u` `2v`
`2w` `2x` `2y` (Outreach states), `2h` (Candidates drawer), `2k` (Company),
`2l` (Settings), `2j` `3e` `3c` `3f` (Triage ingress, Not-interested, LinkedIn,
Unmatched).

README division of truth: "this wireframe is the source of truth for SCREEN
requirements […] The PRD remains the source of truth for FUNCTIONAL
requirements (gates, suppression rules, state machine, sync behavior)." README
also records: "Everything else on `2i` — the sending setup card, the publish
flow, the Launch gate — is unchanged and still authoritative." and "Launch shows
the two PRD hard gates only."

**Stale in every Outreach artboard** (superseded by the PRD and shipped code,
not listed in the README's divergence table): "30/day" caps (now 15),
"function-named, never person-named" inboxes (now every mailbox is a person),
"Warmup takes 2–3 weeks" (now 4–5 days), "one inbox per campaign" (now up to
three, all sending), a candidate preview picker, `{hook}`, "Auto-reply" tab
(V1-TRI-12 cut), and "Copy reviewed ✓" as a boolean.

### 2.1 Publish flow — `2t`, `2u`, `2w`, `2x`

`2t` BUILD NOTES, verbatim:

> BUILD NOTES · Publish — modal over /roles/:id/outreach (V1-OUT-16) selection: Ready pool only; select-all or subset; live count in the button
> on confirm: enrichment job per selected candidate (V1-OUT-17): Crust Data enrich → verification pass → verified email or LinkedIn-only (V1-OUT-18); suppression re-checked at send regardless

Modal copy on `2t`: "Publishing runs paid enrichment on these 28 only — finds &
verifies a personal email each. Still no emails sent: sending starts at Launch."
Rows show name · company · title · Tier; button "Publish 28 candidates".

`2u` (published, pre-launch) BUILD NOTES:

> results: per-candidate verified email or LinkedIn-only, stored on the Candidate record (V1-OUT-17/18); hit-rate tracked from #1, Clay waterfall proposed under 70% over first ~100 (flow unchanged either way)
> export: one-click HeyReach CSV (V1-OUT-19); replies sync back read-only (V1-TRI-16)
> launch: all three gates green → button enables; nothing has been sent yet

`2u` Members card shows: "Enrichment done · 4 min", stat blocks "22 verified
email → will enter sequence" / "6 LinkedIn-only — no verified email" / "79% hit
rate last 100 · Clay fallback if <70%", one row per member ("found
a.reyes@outlook.com · failed verification — counts as no email → LinkedIn-only"),
and "Export HeyReach CSV". Launch gate row reads "Candidates published 22 with
verified email".

`2w` (publish-more) BUILD NOTES:

> loop: sourcing keeps approving → Ready pool refills → CPL publishes a batch whenever runway thins; repeat until the role is filled
> on confirm: enrichment on the new batch only → verified join the live campaign at step 1 (own day-0 clock); LinkedIn-only → HeyReach CSV as usual (V1-OUT-17/18/19)
> no relaunch: gates were passed once; Instantly schedules new members inside the existing 30/day cap; suppression still re-checked at send

`2x` BUILD NOTES:

> layout: the state-4 stat blocks never return after launch — the Members card stays the live table; the new batch's enrichment result renders as a dismissable batch-summary block above it — same verified / LinkedIn-only stat blocks as state 4, scoped to the batch, with the HeyReach export right there (LinkedIn-only candidates need action, so this can't be a one-liner)
> rows: verified members from the batch appear immediately with status "In sequence · step 1", first send queued within today's cap; LinkedIn-only go straight to the HeyReach export count

### 2.2 Live campaign — `2v`

Members table columns: Candidate · Step · Last send · Status. Sample statuses:
"In sequence" (2 of 3), "Replied ✓ sequence stopped · now in Triage",
"Completed · no response", "Bounced · paused email marked invalid",
"Unsubscribed suppressed across all Warp roles". Setup line: "Sending Today 18 /
30 cap Pause". BUILD NOTES:

> sends: OS pushes campaign + leads + merged copy to Instantly; sends scheduled within 30/day; reply stops that member's sequence natively (V1-OUT-20/21)
> pause: not a PRD requirement — standard control; resume picks each member up where they left off (Instantly native)
> statuses: In sequence (step N of M) · Replied → Triage · Completed-no-response (runway math) · Bounced → paused (V1-OUT-23) · Unsubscribed → company-wide suppression (V1-OUT-22/24)
> publish more: same modal — new batch enriches and enters the running sequence at step 1; no relaunch
> manual suppression: name + email and/or LinkedIn URL (V1-OUT-25); list lives on the Company page

Suppression card copy on `2v`: "Suppression — checked at surface AND at send.
Unsubscribe or 'not interested' suppresses the person across all Warp roles
automatically. Bounce = email invalid + candidate paused. Manual add honored
everywhere, instantly."

### 2.3 Sending health — `2o`, `2s`

`2o` BUILD NOTES: "warmup: per-inbox % + safe-to-send date from Instantly API,
polled daily (V1-OUT-26)" · "cap: hard 30/day ceiling, slow-ramp from ~10
(V1-OUT-5); configurable downward only" · "gates: Launch disabled; inbox gate
flips green automatically on the safe date (V1-OUT-4)". `2s` BUILD NOTES: "two
inboxes: both warm in parallel; a campaign sends from ONE inbox (each has its
own 30/day cap)". Both are superseded (see stale list above). No artboard shows
bounce rate or spam-complaint rate per mailbox, which V1-OUT-27 requires the OS
to track "from the first send".

### 2.4 Suppression modal — `2y`

> fields: name + email and/or LinkedIn URL — either identifier suffices (V1-OUT-25); optional reason stored on the entry
> on confirm: immediate company-wide: stop in-flight sequences, filter future sourcing, block at send-time check
> full list: lives on the Company page (company-scope asset, like the domain) — the Outreach card is just the contextual entry point + link

Modal copy: "Suppression is immediate and company-wide: in-flight sequences
stop, future sourcing runs skip this person, and the send-time check blocks them
even if surfaced elsewhere."

### 2.5 Candidate drawer — `2h`

> drawer content: summary · tier + reason · contact (post-enrichment) · state timeline from event log · full message history incl. synced client-thread comments
> controls: Change state dropdown (manual override) · Add to suppression (confirm) · Export HeyReach CSV enabled only when flagged LinkedIn-only

Drawer shows "Email ✓ verified", "Contact (enriched at publish)
j.reyes.sf@gmail.com verified", timeline "Published → In-Sequence — Aug 16,
08:00" (one row for two states). Table filter chips include "In-Sequence · step
2" and a row state "LinkedIn-only" — a disposition the PRD's state list does not
contain.

### 2.6 Company and Settings — `2k`, `2l`

`2k`: "infra: […] inbox rows show warmup state + cap + which role's campaign
each inbox serves (one inbox per campaign)" · "suppression: searchable list; add
form takes name + email and/or LinkedIn URL (V1-OUT-25); entries block at
surface AND at send". Sample suppression rows carry reasons "unsubscribed",
"client DNC list", "bounced". `2l`: Instantly card "Sending engine — campaigns,
caps, warmup, reply webhooks"; HeyReach card "Read-only reply sync into Triage
(V1-TRI-16) — campaigns still run in HeyReach".

### 2.7 Triage ingress — `2j`, `3e`, `3c`, `3f`

`2j`: "ingest: email via Instantly webhooks (V1-TRI-1), LinkedIn via HeyReach
poll (V1-TRI-16)". Thread rows are labelled "sequence stopped automatically".
`3e`: "label vs action: the AI label just sorts the reply here — nothing happens
until the CPL clicks the Not Interested button, which closes the candidate +
adds company-wide suppression (V1-OUT-22)". `3c`: "send: 'Copy reply' fallback
is the committed path; in-OS send via HeyReach API only if the week-1 spike
passes (V1-TRI-21, Should)". `3f`: "link: search candidates, one click links →
[…] the candidate's URL is updated so future replies auto-match" · "email never
lands here — email replies arrive on threads the OS sent". `3f` also shows a
candidate row "exported to HeyReach Aug 30" — an export timestamp on the
candidate.

Nothing in the handoff draws: enrichment in progress or failed (provider down,
credits exhausted, rate-limited), a member blocked by send-time suppression, a
LinkedIn-only member later found by Clay, or the Instantly connection failing
mid-campaign.

---

## 3. Integration readiness — what is verified, what is assumed

Sources: `docs/INTEGRATION_API_READINESS.md` (status: "mixed current-boundary
and future-provider readiness dossier"; last verified 2026-09-04/09-03/09-02/
08-30), `docs/plans/engineer-b-provider-spike-decisions.md` (Draft, verified
2026-09-02), `docs/plans/sending-infrastructure-completion.md` (Active,
verified 2026-09-03), `docs/BUILD_PLAN.md`, `docs/TECH_STACK.md`. The dossier's
evidence ladder is Repository → Documented → Observed → Contractual, and "A
feature must not be described as live or locked when its decisive evidence is
only Documented."

### 3.1 Instantly (C)

**Observed 2026-09-02** (fixtures in `packages/integrations/test/fixtures/instantly/`):
plan "Hyper Growth" (`total_lead_limit 25000`, $97/month); DFY ordering
entitled with a payment method; a valid simulated Google DFY quote ($15/domain/yr,
$5/mailbox/mo); blank `last_name` rejects the whole order; domain-check shape;
`GET /api/v2/webhooks/event-types` answers 200 with 18 entries on this plan; no
rate-limit or `Retry-After` header on any 200. Hyper Growth was purchased
2026-09-02. `reconcile-provider-v1` has run live against the empty workspace
(`probed: 1`). The pilot domain order (plan slice R1) has **not** been placed.

**Documented only** (OpenAPI/help centre, never exercised):

- Campaigns: "V2 documents campaign create/list/get/update/activate/pause. The campaign schema contains sequences, steps, variants, stop rules, schedule, daily limits, and risk/bounce controls. Only the first sequences array is currently used according to the docs. Set critical controls explicitly; never depend on provider defaults: stop_on_reply; the approved auto-reply policy; daily_limit and daily_max_leads; risk and bounce protection; sender-account membership; schedule and timezone; and slow-ramp/readiness gate."
- Leads: "Bulk lead add accepts up to 1,000 inputs and requires exactly one campaign or list target. It returns aggregate counts plus created lead IDs and input indexes. Email is required when adding to a campaign. Personalized copy should use provider custom variables in an approved template; do not attempt undocumented per-lead sequence definitions."
- Stop: "The asynchronous interest-status update returns 202. Official guidance states that moving away from Lead stops a sequence, but Provena must reconcile the provider member before declaring a durable stop. Blocklists are evaluated while campaigns run but do not replace Provena's own suppression ledger."
- Webhooks: on Hyper Growth and above; create/list/update/delete/test/resume; caller-selected headers; "Public docs do not define an Instantly HMAC signature, timestamp/replay window, or signed delivery ID"; body has "timestamp, event_type, workspace, and campaign, with optional lead, email, Unibox, step, variant, first-event, and body fields. It does not publish a universal delivery ID"; "the guide and OpenAPI use different names for at least link-click and auto-reply-style events"; retry timing undocumented; "a webhook can become disabled after repeated failures"; activity retained three days only.
- Replies: `POST /api/v2/emails/reply` against `reply_to_uuid` (one doc spelling is a typo) — required for V1-TRI-7 and V1-SCH-2.
- Address replacement: "The current **PATCH /leads/{id}** schema does not permit changing the email field. Replacing the lead could lose sequence position or duplicate prior steps." (blocks V1-TRI-13).
- Limits: 100 req/s and 6,000/min shared; "No idempotency-key request header is documented for the relevant order, campaign, lead, warmup, or reply operations."
- Threading (S2) is asserted nowhere in the dossier — whether Instantly sends follow-ups as replies with `In-Reply-To`/`References` is unrecorded.
- Warm-up guidance conflicts with the PRD: "at least two weeks for a general account; about three weeks for DFY AirMail; health above 90". The shipped policy is 96 h and health 70 ("a placeholder chosen for coherence, not evidence").

Dossier acceptance for the send slice (unmet): "the development webhook authenticates and captures real synthetic payloads for sent, reply, bounce, unsubscribe, sequence-completed/no-response, and account-error transitions […] a generic provider test event is not sufficient"; "no campaign can activate before approval, suppression, contact verification, and internal safe-date checks". Spike plan P4 ("Instantly campaign draft, webhook ingress, and existing-thread reply") is Open with every acceptance box unticked.

### 3.2 Crust Data person contact enrichment (B)

All **Documented**, nothing Observed; no Crust adapter exists in
`packages/integrations/src`.

- Endpoint: "**POST /person/contact/enrich**. It is documented as Enterprise-or-higher, and self-serve keys receive 403." Fields: `contact.personal_emails` etc.; "Request only contact.personal_emails for Provena's primary path."
- Statuses: `deliverable` / `catch_all` / `unknown` / `invalid`; normalization rule: only `personal_emails + deliverable` → "personal / verified / outbound eligible"; catch_all → risky, unknown → unverified, invalid → invalid, any business email → "No under the current PRD."
- "Deliverable is documented as the exact mailbox being confirmed to exist and accept mail […] It does **not** document verifier identity, method, validation TTL, accuracy warranty, ownership proof, or remediation for a wrong result."
- Batch: `POST /batch/person/contact/enrich`, ≤300 URLs, async with polling, gzipped JSONL via presigned URLs expiring in five days, "up to five active jobs", 2–3 minutes typical; field names differ from the sync endpoint; "Polling is the canonical F5 and initial V1 completion path" (batch webhook contract undefined).
- Pricing (list): 2 credits per personal email per matched person; "Whether an identity match with no returned value for the requested tier is billed is not explicit." Rate: 15 req/min sync, 5 req/min batch; "No idempotency key is documented. Persist a batch intent and request fingerprint before submission."
- Entitlement and ownership are open: "Is Crustdata Contact Enrich entitled, and who owns that lock? Dossier assigns it to A; `BUILD_PLAN.md` assigns publish-time contact enrichment to B. Enterprise-gated, with 403 on self-serve keys […] Open — cross-document conflict, unresolved since the 2026-08-29 review."
- Data rights: "Its public Terms are general website-use terms, not an adequate commercial API/data license."

### 3.3 Verification pass (B)

No vendor is selected. `TECH_STACK.md`: "The service that performs the required
mailbox verification and the exact way personal addresses are distinguished
from work addresses remain provider-spike decisions." The dossier treats
Crust's `deliverable` as the verification signal and asks the vendor in writing
"What method/provider produces deliverable, what is its maximum age, and is the
timestamp per address?" The PRD says "a verification pass […] always follows"
as if it were a distinct step. Whether that is Crust's status field, a second
vendor, or both is undecided.

### 3.4 Clay (B contingency)

**Documented**: `POST /routines/{routine_id}/run` for 1–100 items, async,
signed webhooks (HMAC-SHA256) "with polling still required because delivery is
not guaranteed", verifier states "valid, invalid, catch-all, unknown, and
role-based", 429 with Retry-After. "Plan pages conflict over whether API access
is available on all plans during beta or reserved for Growth/Enterprise. Do not
activate the fallback until entitlement, routine schema, credits, duplicate-run
behavior, accuracy, and data rights are observed/contractual." "Clay is a
fallback behind the same normalized enrichment port, not an automatic
70%-threshold switch yet."

### 3.5 HeyReach (A export, C reply sync)

**Documented**: `GetConversationsV3` (cursor, from/to on `lastMessageAt`,
`leadProfileUrl` filter), `GetChatroom`, `SendMessage` (200 with empty body, no
message id), `StopLeadInCampaign` (empty success), `AddLeadsToCampaignV2` (≤100,
counts only), webhooks without a documented signature; `X-API-KEY`; 300 req/min
shared. Decision: read-sync is a "conditional go"; in-OS send is "a no-go until
the exact account proves access"; "If it is not reliable, LinkedIn launch cannot
be considered suppression-safe." `TECH_STACK.md`: "without one, V1 requires a
documented manual emergency stop in HeyReach".

**The HeyReach CSV column format is recorded nowhere in the repository.** The
schema reserves `app.exports` (`type = 'heyreach_candidates'`, `format_version`)
and `app.export_rows` (`linkedin_url_snapshot`), and the Inngest contracts doc
lists "CSV format" as a required HeyReach contract, but no document names the
columns HeyReach's import accepts.

### 3.6 Build plan and product-contract questions the dossier says to answer first

Dossier "Product-contract questions to resolve before mutation slices":
"**Campaign launch:** define whether 'launch' means a local approved intent,
provider draft creation, lead publication, or provider activation. These must
be distinct durable states even if the UI presents one action." · "**Bounce
pause semantics:** define whether a threshold pauses one mailbox, one provider
campaign, one Provena campaign, or every company campaign, and which observed
event window drives it." · "**Emergency bypass:** if operations can override
readiness or suppression-adjacent controls, specify who, which controls are
never bypassable, expiry, audit […]" · "**Role pause:** define whether pausing a
role stops local publication only or also pauses every active Instantly/HeyReach
campaign".

`BUILD_PLAN.md` B3 "Done when": "No code path adds a member except explicit
publish; the button reads 'Publish 28 candidates'" · "Every published candidate
resolves within minutes; the hit-rate is queryable from the first batch;
suppressed-after-approval is caught at send" · "real email arrives with
variables resolved; replying stops step 2; a bounce pauses within one sync
cycle; an unsub blocks the person for every role at that company" · "A second
publish mid-flight adds members without touching existing ones; the banner's
LinkedIn-only count matches the export". Never-cut list: "suppression (both
checks), the warmed-inbox gate, explicit publish, the required Pass feedback,
the event log."

Recommended build order ends: "Add launch/send vertical slices last, after
suppression, approval, contact verification, plan entitlements, and recovery
paths pass."

---

## 4. Open questions, amendments and cuts the product owner may need to rule on

| #   | Item                                                                                                                                                                                                                                          | Source                                                    | Projects        |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------- |
| Q1  | US outreach-compliance question — "tracked in the full PRD's Open Questions"; that section does not exist in the repo. CAN-SPAM posture, sender identification, physical address, opt-out mechanism.                                          | PRD V1-OUT-24, line 42; V1-OUT-30 "stays open in the PRD" | C               |
| Q2  | No unsubscribe footer, ever (D5, "Personal mail, not marketing"); the "not interested" reply is the unsubscribe path. Interacts with Q1.                                                                                                      | campaign-sequences D5, V1-OUT-30                          | C               |
| Q3  | Link and open tracking off; "V1 is measured on reply rate, not open rate." Instantly's campaign must be created with tracking disabled.                                                                                                       | V1-OUT-30, S6                                             | C               |
| Q4  | Hiring manager's own mailbox as sender: "an open product question, not planned behaviour."                                                                                                                                                    | V1-OUT-3                                                  | C (later)       |
| Q5  | Warm-up 4–5 days is "a measured assumption"; bounce and spam-complaint rate per mailbox must be tracked "from the first send" and the number "goes back up before a second client is onboarded." Nothing draws or stores these rates yet.     | V1-OUT-27                                                 | C               |
| Q6  | Health floor 70 is "a placeholder chosen for coherence, not evidence"; to be reviewed "against R1's series".                                                                                                                                  | spike plan progress log; sending plan open decisions      | C               |
| Q7  | Daily cap 15 is Provena's, stored, never written to Instantly, display of provider figure only; "the dispatcher that eventually pushes sends to Instantly is what has to read it and stay under it." The wireframes still say 30.             | V1-OUT-5 amended; memory 2026-09-05                       | C               |
| Q8  | Slow ramp "around 10/day on the first sending day, rising to the 15 ceiling" via Instantly's feature — Instantly's documented ramp "beginning around 2/day and adding 2/day" differs.                                                         | V1-OUT-5; dossier "Daily limit and slow ramp"             | C               |
| Q9  | Clay threshold: "~70% over the first ~100 published" — cohort definition (eligible published, errors excluded?), who decides, and whether Clay is an automatic waterfall or an operator switch ("not an automatic 70%-threshold switch yet"). | V1-OUT-17; dossier Clay; DB arch open Q8                  | B               |
| Q10 | Verification vendor and "personal vs work" classification "remain provider-spike decisions".                                                                                                                                                  | TECH_STACK                                                | B               |
| Q11 | Crust Contact Enrich entitlement (Enterprise-gated) and lock ownership A vs B — "unresolved since the 2026-08-29 review".                                                                                                                     | spike plan Open decisions                                 | B               |
| Q12 | V1-TRI-13 "use my other email" — no provider path; options are "an observed safe step, or a manual provider workflow with the campaign paused. Never a local 'resumed' state".                                                                | dossier; spike P4                                         | B/C             |
| Q13 | `Re:` threading — follow-ups must be true replies; "if Instantly cannot, that is a constraint to surface, not to fake with 'Re:'". Preview currently composes `Re:` "for display rather than implemented".                                    | V1-OUT-32, S2; README                                     | C               |
| Q14 | Launch semantics — "a one-time campaign status, a batch action, or simply provider activation"; four durable states must be distinct.                                                                                                         | DB arch open Q16; dossier                                 | A/C             |
| Q15 | Bounce pause scope — one enrollment, one mailbox, one campaign, or every Company campaign; "'Pauses the candidate' must mean a Sequence Enrollment operational pause because the exact Candidate enum has no pause state."                    | DB arch open Q14; dossier                                 | C               |
| Q16 | Ninety-day "contacted" definition for V1-SRC-18 — "Successful first send is recommended; decide whether publishing, provider enrollment, failed attempts, or LinkedIn export count."                                                          | DB arch open Q6                                           | A/C             |
| Q17 | LinkedIn `in_sequence` — what proves enrollment in HeyReach before a reply arrives; "Never infer it merely from a successful bulk-count response."                                                                                            | DB arch open Q3; dossier                                  | A               |
| Q18 | HeyReach stop — if unreliable, "V1 requires a documented manual emergency stop in HeyReach in addition to Provena's immediate internal suppression."                                                                                          | TECH_STACK; dossier                                       | A/C             |
| Q19 | DNC scope — resolved in the dossier ("Build both"), still listed open in DB arch Q5; Create Role's CSV remains "a disabled, non-submitting fallback".                                                                                         | dossier; AGENTS.md                                        | C (suppression) |
| Q20 | Reply-rate metric definition — "unique Candidates replying versus replies/messages, whether LinkedIn and email combine".                                                                                                                      | DB arch open Q10                                          | C               |
| Q21 | Retention/legal — "Approve exact PII, message, transcript, suppression, AI, audit, and backup retention before real outreach." Field-level encryption for contact/message content (Q22).                                                      | DB arch open Q19, Q22                                     | B/C             |
| Q22 | Emergency bypass — whether any operator override of readiness or suppression exists; spike plan already says "No operator override, since V1-OUT-4 is a hard block".                                                                          | dossier                                                   | C               |
| Q23 | Role pause vs campaign pause — "whether pausing a role stops local publication only or also pauses every active Instantly/HeyReach campaign".                                                                                                 | dossier                                                   | A/C             |
| Q24 | Cut: V1-OUT-29 personalization (2026-09-05), `{hook}`, `{current_company}`; V1-TRI-12 auto-reply re-queue and the Auto-reply tab. The baseline schema still carries `campaign_memberships.personalized_hook` and `personalization_ai_run_id`. | PRD; dossier "Address replacement"                        | A/C             |
| Q25 | Amended 2026-09-05: V1-OUT-7…12, 28; new V1-OUT-30…39. PRD §3.4 "Campaigns" text "is stale where it disagrees" with `docs/plans/campaign-sequences/requirements.md`.                                                                          | requirements.md header                                    | shared          |
| Q26 | Wireframe `2v` "Pause" is "not a PRD requirement — standard control"; the sequence slice has since made pause the sanctioned edit path (V1-OUT-12). Whether Pause also pauses the Instantly campaign is unstated.                             | wireframe; V1-OUT-12                                      | C               |
| Q27 | V1-INT-3 keyword alert and V1-TRI-21 in-OS LinkedIn send are the first two cut lines; Copy reply is "the committed path".                                                                                                                     | BUILD_PLAN cut lines                                      | A (export only) |
| Q28 | Crunchbase no-go and the Slack two-workspace gate are unrelated to A/B/C except that B5 (Slack approval) consumes replies C ingests.                                                                                                          | dossier                                                   | —               |

---

## 5. Coverage against AGENTS.md / README at `5f00f87`

Legend: DONE = live against PostgreSQL/provider per AGENTS.md or README;
PARTIAL = part live, part fixture or schema-only; NOT BUILT = fixture-backed
or absent (tables from the default-deny V1 baseline do not count as built).

### 5.1 Project A — Publish

| Requirement                                      | Status       | Evidence                                                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1-REV-10 Ready pool                             | NOT BUILT    | Review queue is "fixture-backed focused review queue" (README route table); no candidate has ever reached `cpl_approved` through a live path. A publish flow has no live source of members.                                                                                                                                                          |
| V1-INT-17 / V1-SCR-5 publish checklist           | PARTIAL      | "publish checklist is exactly JD, Slack channel, and warmed mailbox; all three currently render unavailable while the A1 setup projection and B-A1-READ are absent" (AGENTS.md).                                                                                                                                                                     |
| V1-OUT-16 Publish to Outreach                    | NOT BUILT    | `outreach-screen.tsx:93` "The Members card is still a fixture-backed placeholder owned by a later"; Publish dialog and `PUBLISHED_RESULTS`/`LIVE_MEMBERS` are constants. Schema exists: `campaign_publication_batches`, `campaign_memberships` (status enum `pending_enrichment / email_eligible / linkedin_only / blocked / enrolled / completed`). |
| Fourth launch gate (published members)           | PARTIAL      | `private.launch_campaign` already appends `published_members` when `count(campaign_memberships) = 0` (`20260904080000_launch_gate_requires_sequence.sql:224-229`) and the Launch card renders the row (`gateOrder` = warmedInbox, clientReview, publishedMembers). Nothing can satisfy it.                                                           |
| Pipeline `published` / `in_sequence` transitions | PARTIAL      | States exist in `packages/domain/src/candidate-pipeline.ts` and `private.transition_candidate` with event log (README); no command drives them.                                                                                                                                                                                                      |
| V1-OUT-18 LinkedIn-only flag (surface)           | NOT BUILT    | Enum value exists; nothing writes it.                                                                                                                                                                                                                                                                                                                |
| V1-OUT-19 HeyReach CSV export                    | NOT BUILT    | `app.exports` / `app.export_rows` exist; no command, no route, no column spec; drawer button on `2h` is fixture.                                                                                                                                                                                                                                     |
| V1-SCR-9 Candidates tab + drawer                 | NOT BUILT    | README: "candidate table and detail drawer" with no live claim; `candidates-screen.tsx` renders fixture rows ("ready for publish-time enrichment").                                                                                                                                                                                                  |
| V1-DSH-1 Contacted / In-sequence                 | NOT BUILT    | "Contacted/In-sequence remains explicitly unavailable until Engineer B publishes B-A1-READ" (AGENTS.md).                                                                                                                                                                                                                                             |
| V1-SRC-18 90-day recontact                       | NOT BUILT    | `contact_safety_checks` (phase `surface`/`send`, `contact_window_days`) exists; no caller.                                                                                                                                                                                                                                                           |
| V1-OUT-12 pause → edit → re-tick → resume        | DONE (local) | `private.pause_campaign`, `private.resume_campaign` live (README); "Nothing sends, so pausing stops nothing that was running."                                                                                                                                                                                                                       |
| V1-OUT-28 client review pointer                  | DONE         | `private.set_campaign_client_review`; gate shuts by arithmetic (README).                                                                                                                                                                                                                                                                             |
| V1-PLT-2 event log                               | DONE         | Guarded transition function + append-only event log (README).                                                                                                                                                                                                                                                                                        |

### 5.2 Project B — Contact Enrichment

| Requirement                                                                      | Status       | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------------------------------------------------------------------------------- | ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1-OUT-17 Crust contact enrichment at publish                                    | NOT BUILT    | No Crust adapter in `packages/integrations/src` (dirs: campaign-copy, company-brain, jd-extraction, outreach, role-brain, strategy). `app.enrichment_attempts` (provider, attempt_number, outcome, `provider_cost_minor`, `raw_payload_ref`, idempotency) and `app.contact_methods` (`kind = 'email'`, classification, `verification_status`) exist. Event `provena/publication.enrich.requested.v1` and function `enrich-publication-v1` are listed as targets in `INNGEST_AND_INTEGRATION_CONTRACTS.md`, not implemented. |
| Verification pass                                                                | NOT BUILT    | No vendor selected (TECH_STACK). `contact_verification` enum: `unverified / verified / invalid / risky`.                                                                                                                                                                                                                                                                                                                                                                                                                    |
| V1-OUT-18 LinkedIn-only after failed verification                                | NOT BUILT    | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Hit-rate tracking ("from candidate #1")                                          | NOT BUILT    | DB arch metric row defines it: "Crust `verified_personal` outcomes / eligible published Candidates in the locked first-~100 cohort; report errors separately." No projection exists.                                                                                                                                                                                                                                                                                                                                        |
| Clay contingency                                                                 | NOT BUILT    | `provider_key` allows `clay`; nothing else.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Results "stored on the Candidate record" / drawer "contact info (once enriched)" | NOT BUILT    | Drawer is fixture.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| V1-TRI-13 replace address and resume                                             | NOT BUILT    | Provider path unresolved (Q12).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Crust entitlement / data rights                                                  | NOT VERIFIED | Documented only; "Conditional go".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

### 5.3 Project C — Sending

| Requirement                                                                 | Status    | Evidence                                                                                                                                                                                                                                                          |
| --------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V1-OUT-1/2/3 domain, three person-mailboxes, closing                        | DONE      | `setup_role_sending`, `add_role_sending_mailbox`, `update_sending_inbox_identity`, `retire_role_sending`, `provision-role-sending-v1`, `composeSenderClosing` (AGENTS.md). Pilot order (R1) not yet placed.                                                       |
| V1-OUT-26/27/4 warm-up state, safe date, hard block                         | DONE      | `reconcile-provider-v1` every 15 min; gate reads observed state; no key → `provider_not_configured`.                                                                                                                                                              |
| V1-OUT-27 bounce/spam-complaint rate per mailbox                            | NOT BUILT | No column, sync or card.                                                                                                                                                                                                                                          |
| V1-OUT-5 15/day cap enforced; slow ramp                                     | PARTIAL   | Cap is a stored row, "deliberately never written to the provider"; "Nothing enforces that cap yet because nothing sends yet." Whether `enable_slow_ramp` is set on configure-once is for the code brief.                                                          |
| V1-OUT-20 campaign, leads, copy to Instantly                                | NOT BUILT | "no campaign, lead, or send call exists" (README). `sequence_enrollments`, `sequence_step_executions`, `provider_object_mappings` exist.                                                                                                                          |
| V1-OUT-21 stop on reply; "sequence completed — no response"                 | NOT BUILT | `sequence_status` has `completed_no_response`, `replied`, `bounced`, `suppressed`, `stopped`. DB arch: not a Candidate pipeline state ("dispositions or operational conditions, not PRD funnel stages").                                                          |
| V1-TRI-1 Instantly reply webhooks                                           | NOT BUILT | `webhook_inbox`, `webhook_dedupe_keys`, `message_delivery_events` (statuses `queued … bounced … unsubscribed`) exist; "Webhook inbox […] are still targets" (INNGEST doc); route `POST /api/webhooks/instantly/[connectionPublicId]` is a target.                 |
| V1-OUT-22 unsubscribe / not-interested → company suppression                | NOT BUILT | `company_suppressions.reason` allows `unsubscribe`, `not_interested`, `bounce`; only manual apply/revoke are live. Triage is fixture.                                                                                                                             |
| V1-OUT-23 bounce → email invalid + candidate paused                         | NOT BUILT | —                                                                                                                                                                                                                                                                 |
| V1-OUT-25 manual suppression                                                | PARTIAL   | Live on the Company page (`apply_company_suppression`, `revoke_company_suppression`, `find_active_company_suppressions`); the Outreach tab suppression card and modal remain fixture (`outreach-screen.tsx:161`). "Stop in-flight sequences" on add is not built. |
| V1-SRC-20 send-time suppression check                                       | NOT BUILT | `find_active_company_suppressions` exists as a read; `contact_safety_checks` phase `send` has no writer.                                                                                                                                                          |
| V1-OUT-24 honored "everywhere, instantly"                                   | PARTIAL   | Only the stored list; no enforcement point exists downstream.                                                                                                                                                                                                     |
| V1-OUT-30/32/34/35 tracking off, threading, sticky mailbox, version-on-send | NOT BUILT | Preview-only (`Re:` "composed for display rather than implemented").                                                                                                                                                                                              |
| V1-TRI-7 / V1-SCH-2 reply and intro from the Role mailbox                   | NOT BUILT | Reply endpoint Documented only.                                                                                                                                                                                                                                   |
| V1-TRI-16/17/24 HeyReach read sync, URL match, Unmatched                    | NOT BUILT | Triage screen fixture; Settings HeyReach card is a placeholder constant.                                                                                                                                                                                          |
| V1-SCR-13 Instantly connection card                                         | DONE      | `private.load_sending_connection_summary`; "Not configured" without a probed row.                                                                                                                                                                                 |
| V1-SCR-12 sending register, suppression list                                | DONE      | Read-only projection; live suppression card.                                                                                                                                                                                                                      |
| Archive stops campaign                                                      | PARTIAL   | Trigger `roles_archive_stops_campaign` exists; "no command archives a Role yet".                                                                                                                                                                                  |
| North-Star reply rate                                                       | NOT BUILT | No send, no reply, no metric.                                                                                                                                                                                                                                     |

---

## 6. Ambiguities a requirements pass must close

Each item is one sentence; the tag names the project that must answer it.

1. **[A]** Whether Publish is allowed with no warmed mailbox — the PRD's life-of-a-campaign says publish happens "once at least one mailbox is warmed", V1-SCR-10 gates only Launch, and the wireframe `2s` copy says "publishing unlocks when the inbox is warmed".
2. **[A]** Whether Publish is allowed before the sequence is client-reviewed, given V1-OUT-28's "whatever order the CPL does publish and launch in".
3. **[A]** Whether Publish requires an approved (exact-current) Role Brain, since A2 relocks the Outreach tab controls on any Brain edit.
4. **[A]** Whether a member can be un-published or removed from a campaign before Launch, and what that does to a paid enrichment result already stored.
5. **[A]** Whether a candidate can be published twice (a second batch after a `blocked` or `linkedin_only` outcome), given `campaign_memberships_campaign_candidacy_key unique (campaign_id, candidacy_id)`.
6. **[A]** Whether the Ready pool is "CPL-Approved and not yet a member of this Role's campaign", and whether a candidate approved on another Role of the same Company is eligible or blocked by V1-SRC-18.
7. **[A]** Which screen owns publish — the Outreach tab modal (`2t`) — versus what the Candidates drawer's "Change state" manual override may do to `published`/`in_sequence`.
8. **[A]** Whether `Published` and `In-Sequence` are two Candidate transitions or one, since wireframe `2h` shows "Published → In-Sequence — Aug 16, 08:00" as one timeline row.
9. **[A]** What Candidate state a LinkedIn-only member sits in (still `published`?), since `linkedin_only` is explicitly not a pipeline state and nothing in HeyReach reports enrollment.
10. **[A]** Whether the HeyReach export moves anyone to `in_sequence`, records "exported to HeyReach Aug 30" on the candidate, and is repeatable for the same member.
11. **[A]** The HeyReach CSV column contract (which columns, which LinkedIn URL normalization, `format_version` semantics) — recorded nowhere.
12. **[A]** Whether a publish batch can proceed when only some selected candidates pass the pre-publish suppression check, and whether the suppressed ones are shown, skipped, or refused.
13. **[A/C]** What "runway math" is — a definition, its inputs (members remaining vs weekly target?), and where it is displayed.
14. **[A/B]** Whether the publish transaction writes memberships and the enrichment outbox row atomically, and what the member shows while `pending_enrichment` lasts longer than the wireframe's "~minutes".
15. **[B]** Whether suppression is checked before paying for enrichment (publish time) as well as at send, since the PRD mandates exactly two checks — surface and send — and publish is neither.
16. **[B]** Whether "verification pass" is Crust's `deliverable` status alone, a second vendor, or both, and how `catch_all` (risky) is treated when it is the only address found.
17. **[B]** Whether a business email is stored at all when Crust returns one, given "Work emails are off-limits" and the 2-credit personal-email projection.
18. **[B]** Retry policy for enrichment — provider 429/5xx, credits exhausted (402), entitlement 403 — and whether a candidate stays `pending_enrichment`, becomes `blocked`, or falls to LinkedIn-only on a provider failure rather than a true miss.
19. **[B]** Whether an unresolved provider outcome (batch lost, job failed unbilled) may be re-submitted and billed twice, and who owns the "list/reconcile jobs before retrying" step.
20. **[B]** The exact hit-rate cohort — denominator (published, or published-and-attempted), error exclusion, first-100 lock, per-Company or global — and who is told when it crosses 70%.
21. **[B]** Whether Clay, once enabled, runs automatically on every Crust miss or only when an operator flips a stored switch, and whether existing LinkedIn-only members are re-tried.
22. **[B]** Whether an email found for a person on one Role is reused for the same person on another Role of the same Company without a second paid call (`contact_methods` is per person).
23. **[B]** How enrichment matches identity — by LinkedIn URL only, and what happens when Crust returns multiple matches or a match with confidence below 1.
24. **[B]** Whether a verified address has a validity TTL after which it must be re-verified before a later send.
25. **[B/C]** V1-TRI-13 — whether replacing an address creates a new lead at step 1, resumes at the next step manually in Instantly, or is a manual-only workflow with the enrollment paused.
26. **[C]** Whether one Provena campaign maps to one Instantly campaign per Role, and how Instantly lead identity (lead id, email, campaign id) maps to `campaign_memberships`/`sequence_enrollments` when the same email exists in another Role's campaign.
27. **[C]** Whether the 15/day cap is per mailbox across everything that mailbox sends, or per mailbox per campaign, and whether Provena releases leads to Instantly daily (dispatcher) or pushes all and relies on Instantly's `daily_limit`.
28. **[C]** Whether Provena writes `daily_limit` to Instantly at all now that C exists, since AGENTS.md says the cap is "deliberately never written to the provider" and V1-OUT-5 says "the lower one governs, and the lower one is always ours".
29. **[C]** The send window and timezone — Instantly's schedule must be set explicitly; the PRD says only "US-based […] simplifies […] email timing".
30. **[C]** Whether Instantly can send steps 2–3 as true replies with `In-Reply-To`/`References` (S2), and what happens if it cannot.
31. **[C]** Which mailbox gets which member — round-robin over ready mailboxes, fill-first, or capacity-weighted — and what happens to a member whose sticky mailbox is retired or loses health mid-sequence.
32. **[C]** What "launch" is durably — campaign `launched` locally, provider campaign created, leads pushed, provider activated — and how a failure between those states is shown and recovered.
33. **[C]** Whether Pause pauses the Instantly campaign (stopping sends) or only blocks Provena-side release, and whether Resume can re-push a changed sequence version to leads already mid-sequence.
34. **[C]** Whether a sequence version change after launch (pause → edit → re-tick → resume) applies to existing members at their next step, or only to members enrolled after resume, given V1-OUT-35's version-on-send.
35. **[C]** Whether "sequence completed — no response" is a `sequence_enrollments` status only, or also a Candidate transition, and whether such a candidate returns to the Ready pool or to a terminal disposition.
36. **[C]** Bounce scope — hard vs soft bounce, whether it invalidates the `contact_methods` row (email) or suppresses the person, whether the candidate becomes LinkedIn-only, and what "pauses the candidate" means when the pipeline has no pause state.
37. **[C]** Whether a bounce writes a `company_suppressions` row with reason `bounce` (V1-SRC-19 lists "bounced" as suppressed) or only marks the email invalid (V1-OUT-23), which are different scopes.
38. **[C]** Who writes the unsubscribe suppression — an Instantly `unsubscribe` webhook event, the CPL's Not Interested button, or both — when no unsubscribe link exists in the copy.
39. **[C]** How "stop in-flight sequences" on manual suppression is executed at Instantly (interest-status update, lead delete, blocklist) and how the stop is reconciled before Provena reports it.
40. **[C]** Which webhook events are required (sent, reply, bounce, unsubscribe, sequence completed, account error) and what Provena does with unknown or renamed event types and duplicate deliveries without a delivery id.
41. **[C]** How an Instantly reply is matched to a Candidate — lead id, email, or thread id — and what happens when the reply comes from a different address than the one sent to.
42. **[C]** Whether a reply from a candidate on one Role stops only that enrollment or every active enrollment for that person across the Company.
43. **[C]** Whether the campaign can launch, or keep sending, when the only ready mailbox later drops below the health floor, and whether existing members pause or continue.
44. **[C]** Whether the V1-SRC-20 send-time check runs in Provena before each release (per step) or once at enrollment, and whether Instantly's blocklist is also written as a belt-and-braces measure.
45. **[C]** What bounce-rate and spam-complaint thresholds per mailbox trigger a pause and who is alerted, since V1-OUT-27 requires tracking "from the first send" and the dossier asks for the scope.
46. **[C]** Whether the `Contacted / In-sequence` dashboard counts (B-A1-READ) count members, enrollments, or sends, and whether LinkedIn-only members count as contacted.
47. **[C]** What the CPL sees when `INSTANTLY_API_KEY` is absent or the connection is `disconnected` after launch — the campaign is `launched` locally but nothing can be released.
48. **[A/B/C]** Whether the existing baseline columns `personalized_hook` and `personalization_ai_run_id` on `campaign_memberships` are dropped with the cut of V1-OUT-29 or left unused.
