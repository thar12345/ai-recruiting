# Provena OS V1 Build Plan — two engineers, ten weeks

**Thesis:** the V1 pipeline has a natural seam. Everything *before* a candidate is approved is one system — find people and judge them. Everything *after* is another — reach them, handle their replies, and get the client to a decision. Each engineer owns one side completely (tables, backend, AI agents, screens), and the two sides meet at a short list of agreed contracts, so they almost never edit the same code.

**Definition of done:** one live role delivers 3 client-approved candidates in one week through the system.

```
Intake → Brains → Sourcing → Review ‖SEAM‖ Publish+Enrich → Outreach → Triage → Slack approval → Handoff
└──────────── Engineer A ────────────┘     └───────────────────── Engineer B ─────────────────────┘
```

The handoff object at the seam is the **Ready pool**: candidates the CPL approved but hasn't published. A fills it, B drains it. That crossing is the only moment both tracks touch the same record, and it always goes through the shared state machine.

## Sources of truth

When documents disagree, this is the order:

| Source | Authoritative for |
|---|---|
| Wireframes (`docs/design_handoff_provena_os/`) | **Screens**: layout, which controls exist where, routes, interaction flow. Stable screen ids (`2a`…`4f`) are cited throughout this plan — use them in commits and discussion. The BUILD NOTES under each screen are the implementation contract. The wireframes are high-level and will evolve: where a state isn't drawn (errors, edge cases, some empties), fall back to the PRD plus judgment — don't wait on design. |
| PRD (`docs/PRD.md`) | **Behavior**: gates, suppression rules, the state machine, what syncs when, what the AI is and isn't allowed to do. Requirement ids (`V1-XXX-n`) come from here. |
| ADRs (`docs/adr/`) | **Architecture**: Supabase migrations (0001), deployment (0002), credential storage (0003), Slack app topology (0004), the outbox pattern (0005). |

## The two tracks

| | Engineer A — the Candidate Machine | Engineer B — the Outreach Machine |
|---|---|---|
| One sentence | Everything that turns a client's Slack ask into a pool of approved, well-understood candidates | Everything that contacts approved candidates and carries them to a client decision |
| Requirements | V1-INT, V1-SRC, V1-REV, V1-DSH, auth (V1-PLT-4…7) | V1-OUT, V1-TRI, V1-CLI, V1-SCH, V1-INT-3, V1-SRC-20 |
| Wireframes | 2a 2b 2c 2d 2r 2n 2e 2f 2g 2h 2k(top) 2l(shell) | 2s 2o 2i 2t 2u 2v 2w 2x 2y 2j 2z 3a 3b 3d 3e 3c 3f 2m 4a 4b 4c 4d 4e 4f 2k(bottom) |
| Data owned | companies, roles, brains, strategies, sourcing_runs, candidates & scores | domains & inboxes, campaigns, messages, replies, submissions, Slack refs, suppression writes |
| Agents owned | Brain extraction, Company research, Strategy generation + edit agent, Profile scoring | Copy drafting, Reply labeling, Reply drafting, Submit notes |
| Vendors owned | Crust Data search | Instantly, HeyReach, Slack, Crust person-enrichment |

Two requirements deliberately cross the PRD's section boundaries: **V1-INT-3** (keyword alert — lives in the Slack app) and **V1-SRC-20** (suppression at send — lives in the send path) both go to B. V1-INT-1/2/4/5 are human process; nothing to build.

## Glossary

- **CPL** — Client Partner Lead, the one internal operator who runs roles end to end. The product is their cockpit.
- **Role Brain** — structured knowledge about one job (must-haves, anti-patterns, salary band, selling points), extracted by AI from the intake-call transcript, verified and approved by the CPL. Every downstream AI step reads from it.
- **Company Brain** — the same idea for the client company, auto-researched by an agent on company create.
- **Strategy (Filters / Criteria)** — how sourcing thinks. Filters are database logic: who's in the pool (title, location, size). Criteria are judgment: a weighted rubric an AI applies by reading each profile, producing score and tier.
- **Ready pool** — candidates approved in review but not yet published. The bridge between the two halves.
- **Publish** — the explicit "actually contact these people" action. Approval alone never emails anyone.
- **Enrichment** — finding a candidate's *personal* email (work emails are off-limits) and verifying the mailbox is real. Runs only on published candidates because it costs money per person.
- **Warmup** — a new sending domain must send gradually for 2–3 weeks or everything lands in spam. Hard gate: no campaign launches on an unwarmed inbox.
- **Suppression list** — per-client list of people we must never contact. Checked twice on purpose: when candidates surface, and again at send.
- **Triage** — the single inbox where every reply (email and LinkedIn) lands, pre-labeled by AI, ready for one-click CPL actions.

## Week by week

B never waits on A — a seed script fakes a role with a full Ready pool from day one. "Stitch" rows are integration checkpoints where both engineers prove the seam with real data.

| Week | Engineer A | Engineer B |
|---|---|---|
| W1 | **Both:** shared foundation (F1–F5 below) — schema with per-table owners, state machine, event log, auth + allowlist, shell + design tokens, seed script. Spikes: A — Crust Data API; B — Slack Connect two-workspace test (ADR-0004 gate), HeyReach reply-send, **order the pilot Instantly domain now** (longest lead time in the pipeline). | — |
| W2–3 | Roles home + Create Role modal (A1); Overview: transcript → Brain → approve, tab unlocking (A2); Company Brain (A3). `2c 2d 2r 2n 2e 2k` | Outreach tab skeleton + order-domain + warming (B1); sequence editor + AI copy + preview (B2), on seed data. `2s 2o 2i` |
| **Stitch W3** | *A real role exists with an approved Brain; B's campaign attaches to it and drafts copy from its real Brains. The Publish checklist reads B's live warmup state.* | |
| W4–5 | Strategy generation + chat edit flow + review gate (A4); Crust runs, scoring agent, tiers, imports, surfacing checks (A5). `2f` | Publish modal → enrichment → launch → live + publish-more loop (B3); reply webhooks → Triage inbox with AI labels (B4 start). `2t 2u 2v 2w 2x 2j` |
| **Stitch W5** | *First full crossing of the seam: a candidate sourced by A, approved into the Ready pool, published by B, receives a real email at a test address, and their reply lands in Triage.* | |
| W6–7 | Review queue (A6); Health rollups + Candidates tab/drawer (A7). `2g 2c 2h` | Triage actions + edge tabs (B4 finish); Slack cards, Pass modal, decision sync, nudges (B5). `2z 3a 3b 3d 3e 4a 4b 4c 4d` |
| **Stitch W7** | *The feedback wedge closes the loop: reply → Triage → submit note → card in a real two-workspace Connect channel → Pass with required reason → Feedback Event visible to A's next strategy run.* | |
| W8 | Learning loop cheap version + Expand prompt + allowlist UI (A8). `2f 2l` | HeyReach sync + Unmatched tab (B6); intro flow + kanban + connection statuses (B7). `3c 3f 4e 4f 2l` |
| W9–10 | **Both:** W9 full rehearsal against the definition of done — punch list only, no new features. Suppression audit (both checks proven independent; one click suppresses company-wide, everywhere, instantly). Outbox/dead-letter alarms live (ADR-0005); North-Star metrics derivable from the event log. W10: live pilot role. | — |

## W1 Foundation (pair on F1–F2, split F3–F5)

Routes (from the wireframe BUILD NOTES): `/login · /roles · /roles/:id · /roles/:id/sourcing · /roles/:id/review?run=N · /roles/:id/outreach · /roles/:id/candidates · /triage · /companies/:id · /settings`.

### F1 — Core schema, one migration set, per-table owners (days 1–3, pair)

Every table gets an owner stamped in a comment; from W2 on, only the owner changes their tables.

| Owner | Tables | Notes |
|---|---|---|
| A | `companies` · `roles` (status, HM fields, JD source + text, scheduling link, Slack channel, weekly target default 3, assignee) · `role_brains` + `brain_versions` (one block per Brain field; approval; per-item transcript-line provenance) · `company_brains` · `strategies` (filters, criteria rubric, draft/reviewed, version) · `sourcing_runs` · `candidates` (profile, LinkedIn URL, tier, score, reason, state, verified email, LinkedIn-only flag) | Brain versioning from day one. Unique (role, LinkedIn URL) key on candidates — dedupe depends on it. |
| B | `domains` + `inboxes` (address, warmup status, safe-to-send date, daily cap, which campaign it serves) · `campaigns` (one per role, inbox, sends-as identity, status) · `campaign_steps` · `campaign_members` (per-member step position + status) · `messages` (direction, channel: email/linkedin/slack_thread) · `replies` (AI label + corrected label, channel, matched/unmatched) · `submissions` (note, Slack refs, decision, feedback, timing) · `edge_cases` (type-tagged log) | Slack identifiers as separate opaque columns per ADR-0004. Members need step-position tracking — the live table (`2v`) shows "In sequence · step 2 of 3". |
| Shared | `candidate_state_events` (event log, V1-PLT-2) · `feedback_events` (review rejects, strategy edits, client passes) · `suppression_entries` (email and/or LinkedIn URL, source, optional reason) · `members` (allowlist) · `app.outbox_events` (ADR-0005) | All shared tables are append-only — both write rows, nobody rewrites. That's what makes sharing safe. |

### F2 — Candidate state machine + event log (day 3, pair)

One function is the only door: `transitionCandidate(candidateId, to, actor, meta)` in `packages/domain`. Encodes the legal graph — Surfaced → CPL-Approved | CPL-Rejected(reason) → Published → In-Sequence → Replied(label) → Submitted → Client-Approved | Client-Passed(feedback) → Introduced → Scheduled → Interviewing → Offer, plus side-states LinkedIn-only, Paused (bounce), Sequence-completed-no-response. Writes a timestamped `candidate_state_events` row in the same transaction; appends an outbox row when a side effect follows; rejects illegal moves loudly. **Done when:** a unit test walks every legal path and rejects every illegal edge; any candidate's history rebuilds from the log alone. (V2 analytics is a view over this log — it must be complete from day one.)

### F3 — Auth, shell, design tokens (days 3–5, A)

- **Login** (`2a`): `/login` is the only public route — logo + "Sign in with Google" (Supabase Auth, Google only; no passwords, no self-signup). Allowlist pass → `/roles`; fail → not-authorized page with sign-out. Middleware guards every other page and API route (V1-PLT-4…6). **Done when** a random Gmail account can sign in but sees only "You're not authorized."
- **Shell + tokens** (`2b`): fixed 188px dark sidebar — Roles · Triage (live unread badge) · Companies · Settings — avatar → sign-out. Install the wireframe's design system (Instrument Sans, bronze `#96693f` primary, dark sidebar, status greens/ambers/reds, 10–12px card radius) as semantic tokens per `docs/COLOUR_SYSTEM.md` — tokens in `globals.css` + colour registry, never literals in components.

*Note (Aug 2026): a fixture-backed React skeleton of all routes already exists in `apps/web` — shell, routes, screens with shadcn/ui, no auth/data wiring. Feature work fills these existing surfaces rather than creating parallel pages; F3's remaining work is the auth/allowlist wiring.*

### F4 — Seed script (day 4, B)

`scripts/seed`: one company with approved Company Brain, one Active role with approved Role Brain (use the wireframe's sample story — Warp, Hayk as CPL, Dana Fox et al.), ~30 Ready-pool candidates with plausible profiles and LinkedIn URLs, a few in later states. **Done when** B can demo campaign → publish → send → triage on a fresh database with zero help from A's features.

### F5 — Spikes (answers, not features; days 1–5, split)

| Owner | Spike | Question it must answer by Friday |
|---|---|---|
| A | Crust Data — search + person-enrichment; write the shared client's schemas in `packages/contracts` | Filter params, profile payload shape, rate limits, whether enrichment returns personal emails with a verification signal |
| B | Slack Connect — the ADR-0004 gate: two-workspace test with a real external user | External-user buttons, modals, thread events, updates, dedupe, bot visibility all pass — or the fallback (client-workspace install) is invoked now, reshaping B5 |
| B | Instantly — order the pilot lookalike domain via done-for-you; confirm warmup API, campaign/lead push, webhooks, slow-ramp | The warmup clock starts this week; webhooks reach a dev endpoint |
| B | HeyReach — list conversations/replies on our plan; try reply-send | Read-sync confirmed; in-OS send go/no-go. No-go = the wireframe's committed "Copy reply" path (`3c`) is final — decided now, not in W8 |

## Engineer A backlog (W2–8)

### A1 — Roles home & Create Role (W2 · `2c` `2d`)

The front door: one table of roles, a modal to create one, savable half-empty — the system says exactly what's missing before it can act.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-DSH-1…4 · `2c` | Roles home at `/roles`, default after login. One table (no charts, on purpose): Role · Company · Health · Contacted/In-sequence · Assignee. Tabs Active/Draft/Archived (Active default). Health cell = three numbers, each an instruction: approved-this-week vs target (amber behind → push candidates), total submitted (climbing while approvals stall → clogged at client), pending + age (red past ~2d → chase). All computed from the event log. | Health colors follow the wireframe semantics without manual math; archived roles never clutter the default view |
| V1-INT-6…16 · `2d` | Create Role as a **modal over /roles**: searchable company picker with inline create (fires the Company Brain agent), title, HM name + email, JD as URL or pasted text (URL → server-side fetch + extraction; failures show an error and fall back to paste), scheduling link (validated Calendly/Cal.com — later used by B's intro email), Slack channel, weekly target pre-filled 3, optional do-not-contact CSV → Company suppression list. Inline validation on blur; only Company + title required — submit saves a Draft and navigates to it. Close via ✕/Cancel/esc/backdrop with dirty-confirm. | A company+title-only role opens as Draft; Google-Doc and ATS JD URLs both yield stored text; CSV entries block at both suppression checks with no extra wiring |
| V1-INT-17 · `2r` `2n` | Publish checklist + tab gating: right-rail checklist renders the gate — JD ✓ / Slack channel ✓ / warmed inbox ✓ — unmet items amber with a fix link (inbox row links to B's infra card). Sourcing/Candidates/Outreach tabs stay disabled until the Brain is approved. | Gate blocks publish server-side, not just visually; checklist reads B's live warmup state via the contract |

### A2 — Role Brain (W2–3 · `2r` `2n` `2e`)

Transcript in, approved Brain out. Two hard rules: the AI never guesses (uncovered fields stay visibly empty) and every item is grounded (points at its transcript line). Everything downstream reads from this.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-INT-18 · `2r` | Transcript intake: file drop (.txt/.md/.vtt) or paste, stored verbatim with stable line numbers. "Extract Role Brain" = async job with visible progress; on completion the Brain sections replace the empty card. | A pasted Granola transcript survives round-trip with line numbers; the CPL sees progress, not a frozen button |
| V1-INT-19, 20 · `2n` | Extraction agent (Inngest): must-haves, nice-to-haves, anti-patterns, target companies/backgrounds, salary band, location rules, seniority, selling points — schema-validated, uncovered fields explicitly empty. Each item carries its transcript line; the 🔗 icon opens a popover quoting the source. Test with real Granola transcripts. | No-salary-mention → empty comp band, not a guess; 🔗 on "no prior AEs" shows the hiring manager saying it |
| V1-INT-21, 22 · `2n` `2e` | Edit + approve: every field editable in place; every save = new Brain version. Approve → confirm → "Approved ✓ (v1)" badge and the tabs unlock. Edits after approval bump the version. Server-side: sourcing refuses an unapproved Brain even via direct API. | Tab-unlock matches the wireframe exactly; version history shows every change |

### A3 — Company Brain (W3 · `2k` top)

| Req · Screen | Build | Done when |
|---|---|---|
| V1-INT-23…25 · `2k` | Research agent on company create (web search, hard time-box; partial results beat a hung run) + Company page top half at `/companies/:id`: fixed Brain sections inline-editable, roles mini-table. Bottom half (sending infra + suppression) is B's — same route, separate components. | Creating "Warp" fills all five sections inside the time-box; a failed run shows "research failed — retry", never a blank page |

### A4 — Strategy (W4 · `2f`)

An agent reads both Brains and drafts Filters + Criteria. Nothing runs unreviewed; every human correction is stored as learning fuel.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-SRC-1, 3…6, 10 · `2f` | One "Generate from Brain" button fills both blocks, always shown for review before any run ("Generate from prompt" was cut from the PRD — don't build it). Strategy header shows version + provenance ("v3 · generated from Role Brain v2 · reviewed by Sam"). Filters = structured fields mapping 1:1 to Crust params. Criteria = readable weighted rubric (hand-it-to-the-hiring-manager test) with anti-patterns as penalties or hard excludes. | The PRD's Warp example reproduces (current-AE heavy penalty, early-stage-SDR high weight); "nothing sources on an unreviewed Strategy" holds at the API layer |
| V1-SRC-21…25 · `2f` | Editing, two paths (canonical PRD, matches wireframe). Primary — the strategy-agent chat panel: CPL types intent in plain English → agent replies with the exact proposed change, named block by block → nothing changes until the CPL confirms → the CPL's message is auto-captured as the reason; version bumps. Secondary — direct Edit links per block for mechanical changes, requiring the one-line "why this change?" note. Both paths write a Feedback Event (SRC-24). Scope fence (SRC-25): the agent edits the Strategy and nothing else — asked to diagnose rejections or analyze the pipeline, it declines and points at the relevant screen. Hold that line in the system prompt and in tests. | "Drop the fintech filter, it's too narrow" round-trips propose → confirm → applied with that sentence stored as the reason; "why are clients passing?" gets a polite refusal, not an answer |

### A5 — Sourcing runs & the scoring agent (W4–5 · `2f`)

Wide net, cheap data, our own judgment filters; the expensive per-person spend waits for B's publish step.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-SRC-7, 18, 19 · `2f` | Run executor (Inngest): Filters → Crust query → batch (100–500, default 300) stored with its Brain version. Job row in the runs list with live tier counts. Pre-scoring mechanical checks: suppression hits dropped; 90-day cross-role rule with explicit CPL override. Every exclusion stored with its reason. | The CPL watches tier counts tick up; every exclusion is auditable |
| V1-SRC-8…10 | Scoring agent, fanned out per profile with bounded concurrency and a per-run cost guard: profile vs Criteria → score + one-sentence reason; tier from fixed code thresholds. Anti-patterns hard-filter where data allows, penalize where it doesn't. Resumable. | Reasons cite rubric terms, not generic praise; a crash at profile 200 resumes at 201 |
| V1-SRC-13…17, 26 · `2f` | Run results: per-run table (tier badge, score, reason, company, title), Tier 3 collapsed, "Review this batch" → review route. Expand? banner when a run nets <20 new qualified: agent proposes specific relaxations the CPL approves or edits — never silent. Imports (CSV, paste-LinkedIn-URLs): each import is first looked up in Crust Data (LinkedIn URL, or name + company) to fill a full profile so scoring judges the same data as sourced candidates; unfindable ones score on what was provided with the reason flagged ("limited profile data — manual look recommended"). Then the identical pipeline: suppression + dedupe, scoring, same queue. | An import is indistinguishable downstream; an unfindable import is visibly flagged, never silently under-scored; declining Expand changes nothing |

### A6 — Review queue (W6 · `2g`)

Where CPL hours go; CPL-minutes-per-approved-candidate is a North-Star metric. Prefetch the next card, write optimistically, never shift layout. All clicks, no keyboard shortcuts (V2).

| Req · Screen | Build | Done when |
|---|---|---|
| V1-REV-1…8, 10 · `2g` | Focus mode inside the shell (sidebar stays, role tabs drop): one centered card — name, headline, company + tenure, tier badge, reason, matched-vs-missed criteria, LinkedIn (new tab) — progress marker ("12 of 87"), ← Exit with position saved. Approve → Ready pool + next. Reject → reason panel slides in below: chips from Brain anti-patterns + standard set, free text optional, "Save & next" requires ≥1 chip or text. Every rejection = Feedback Event; all moves through the state machine. | Reject is two clicks; no code path stores a rejection without a reason; leaving and returning resumes at card 12 |
| V1-REV-9 · `2g` | Table-view toggle for bulk: approve all Tier 1 / reject all Tier 3 (bulk reject takes one shared reason), each behind a confirm showing the count. | Bulk actions produce the same per-candidate state + feedback events as singles |

### A7 — Role home base: Overview steady-state & Candidates tab (W6–7 · `2e` `2h`)

| Req · Screen | Build | Done when |
|---|---|---|
| V1-SCR-5, 6 · `2e` | Overview, Active steady-state: left — properties inline-editable, Brain sections with Approved badge; right — health numbers (same source as /roles), Publish checklist, Submissions with ages, and the full-width kanban (B's component, mounted here). Same cards in every state; build the empty states. | The wireframe's four Overview states (2r → 2n → 2e → 4d) are one route rendering different data, not different pages |
| V1-SCR-9 · `2h` | Candidates tab: state-filter chips (single state in V1), row click opens a right drawer (✕/esc/row re-click closes). Drawer: profile summary · tier + reason · contact (post-enrichment) · state timeline from the event log · full message history incl. synced client-thread comments (B's component) · controls: Change state (via state machine), Add to suppression (confirm), Export HeyReach CSV enabled only when LinkedIn-only. | The drawer answers "what happened with this person" completely — the CPL never digs through Slack or Instantly |

### A8 — Learning loop (cheap version) + allowlist (W8 · `2f` `2l`)

| Req · Screen | Build | Done when |
|---|---|---|
| V1-SRC-11, 12 · `2f` | Before each run, the agent reads the role's last ~50 Feedback Events and proposes strategy adjustments as plain-English diffs ("Tightened: now excluding prior-AE titles — 4 rejections cited this"). Confirm applies via the A4 edit path; dismiss changes nothing. | Four "too senior" rejections produce a visible proposed tightening; nothing applies unconfirmed |
| V1-PLT-7 · `2l` | Allowlist management in Settings: add/remove by Google email; removal signs the account out everywhere immediately. | Removal locks out on next request; the last member can't remove themself |

## Engineer B backlog (W2–8)

The wireframe's big instruction: Outreach and Triage are each ONE route rendering many states — the card/pane skeleton never moves, only contents change. Build them that way from the first commit.

### B1 — Outreach tab skeleton + sending infrastructure, states 1–2 (W2 · `2s` `2o` `2y` `2k` bottom)

Four cards in fixed order — Sending setup · Sequence · Members · Launch — through five states (no domain → warming → ready → published → live). Deliverability is the asset: function-named inboxes outlive any hiring manager; the warmup gate and caps protect the domain.

| Req · Screen | Build | Done when |
|---|---|---|
| skeleton · `2s` | The four-card tab at `/roles/:id/outreach`, state-driven rendering from day one. Setup and Sequence cards are disclosures (▼ one-liner / ▲ expanded); setup collapses by default once warmed. | All five states render from one route by changing data, never by swapping pages |
| V1-OUT-1…3 · `2s` | Order-domain modal: Instantly done-for-you, `{client}careers.com` with availability check; function-named inboxes, default one with "+ Add another" (second inbox = headroom for another role + warm spare; each campaign sends from exactly one inbox, each inbox has its own 30/day cap). Sends-as identity defaults to the hiring manager, per campaign. One modal, two entry points (Outreach card and Company page infra card). | Ordering from either entry point hits the same flow; the schema can't store a person-named inbox |
| V1-OUT-4, 5, 26 · `2o` | Warming state: per-inbox warmup % + safe-to-send date from Instantly, polled daily; hard 30/day ceiling with slow-ramp from ~10 (configurable downward only); warmup permanently on. Launch disabled; the inbox gate flips green automatically on the safe date — no click. Enforced in the launch server action, not just the button. | A direct API launch on a warming inbox is rejected with the reason; the gate flips green on its own |
| V1-OUT-25 · `2y` `2k` | Suppression UI: Add-to-suppression modal (name + email and/or LinkedIn URL — either suffices; optional reason), opens from any suppression card in every state. On confirm, immediately company-wide: stops in-flight sequences, filters future sourcing, blocks at send. Full searchable list on the Company page. | One modal submit stops a mid-sequence member before their next send |

### B2 — Sequence editor & AI copy, state 3 (W2–3 · `2i`)

While the domain warms, the CPL drafts and polishes — only sending is blocked. The campaign lives in the OS; Instantly is just the engine.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-OUT-7…12 · `2i` | Sequence card expanded: one card per step (day offset, subject, body), 2–4 steps enforced, ⋮⋮ reorder, defaults day 0/3/7, last step styled as the polite breakup. Copy agent drafts every step from both Brains; variables render literally — `{first_name}`, `{current_company}`, `{hook}` — no invisible magic; everything editable. Preview pane: candidate picker rendering the email byte-identical to the send. Members card shows Publish as the only enabled primary — the second hard gate. | Preview for two candidates shows two different hooks; a fifth step can't be added; copy cites real Brain selling points |

### B3 — Publish → enrich → launch → live, states 4–5 + the publish-more loop (W4–5 · `2t` `2u` `2v` `2w` `2x`)

Publishing is where money is spent and people get contacted — explicit and gated. And it's a loop: sourcing keeps refilling the pool; new batches join the live campaign at step 1 with no relaunch, until the role is filled.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-OUT-16 · `2t` | Publish modal: Ready-pool candidates only, select-all or subset, live count in the confirm button. Approval alone never contacts anyone — this modal is the only path in. | No code path adds a member except explicit publish; the button reads "Publish 28 candidates" |
| V1-OUT-17, 18 + V1-SRC-20 · `2u` | Enrichment job per selected candidate: Crust person-enrichment → verification pass → verified email or LinkedIn-only, stored on the Candidate. Suppression re-checked at send regardless — the second, independent check. Hit-rate instrumentation from candidate #1; under ~70% over the first ~100, the Clay waterfall is proposed behind the same button (the CPL's flow never changes). | Every published candidate resolves within minutes; the hit-rate is queryable from the first batch; suppressed-after-approval is caught at send |
| V1-OUT-19…24 · `2u` `2v` | Launch + live: gates green → Launch → OS pushes campaign, leads, merged copy to Instantly; sends scheduled within the cap. Member statuses: In sequence (step N of M) · Replied → Triage · Completed-no-response · Bounced → paused · Unsubscribed → company-wide suppression, automatic. A reply stops that member's steps natively. Pause/resume (standard control; resume picks up where members left off). One-click HeyReach CSV for LinkedIn-only. | W5 stitch: real email arrives with variables resolved; replying stops step 2; a bounce pauses within one sync cycle; an unsub blocks the person for every role at that company |
| V1-OUT-16, 17 · `2w` `2x` | Publish-more loop: same modal over the live state. New batch enriches alone; verified members join at step 1 (own day-0 clock) inside the existing cap — no relaunch. Batch enrichment result renders as a dismissable summary banner above the live table (verified/LinkedIn-only blocks scoped to the batch, HeyReach export right there); new members appear "In sequence · step 1". | A second publish mid-flight adds members without touching existing ones; the banner's LinkedIn-only count matches the export |

### B4 — Triage, one inbox, one skeleton (W5–6 · `2j` `2z` `3a` `3b` `3d` `3e`)

The wireframe's key insight: **labels are guesses, buttons are decisions.** The four-button action row (Submit / Decline / Reply / Not Interested) is identical on every tab; tab-specific helpers are banners inside the thread, never replacing the row.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-TRI-1…6 · `2j` | The inbox at `/triage`: Instantly webhooks ingest email replies (deduped); labeling agent sorts Interested / Not Interested / Auto-reply / Other. Left: label tabs, list grouped Company → Role, channel tag, unread counts (also the sidebar badge). Right: full thread. Label dropdown in the thread header = correction control — one click re-files and stores the correction (V2 training data). Semantics: Decline = warm reply but CPL judgment says no — closes quietly, no suppression. Not Interested = the candidate said no — closes + company-wide suppression. | A live reply appears labeled with no manual step; duplicate webhooks don't duplicate replies; Decline and Not Interested do observably different things |
| V1-TRI-9…11 · `2z` | Submit-note composer (modal): 2–3 client-facing sentences auto-drafted from profile + actual reply only, "Grounded in: profile, reply" line always visible — no invented claims. CPL edits → Submit → Submission created, state → Submitted, Slack card posted via outbox. Identical from a LinkedIn reply. | The note never claims anything absent from its two sources; Submit lands a card in the client channel and starts the pending clock |
| V1-TRI-7, 8 · `3a` | Reply compose, inline: always from the campaign's inbox (one consistent sender) via Instantly. Drafting agent suggests responses for common types (comp, scheduling, remote policy) — one agent for email + LinkedIn. Sending never restarts the stopped sequence. | A sent reply threads onto the existing conversation and shows in message history |
| V1-TRI-12…15 + V1-OUT-22 · `3b` `3d` `3e` | Edge tabs. Auto-reply: true OOOs only, one-click "re-queue 7 days later at the same step". Other: the manual-handling list — anything unplaceable plus CPL re-labels; type tags CPL-assigned when handling (new-address · referral · third-party · …); tags with a known fix render their one-click banner ("Update email + resume"). Every edge logged — this log decides what V3 automates. Not-interested tab: the label only sorts; the button closes + suppresses. Full action row everywhere. | Each one-click banner works end to end; a sarcastic misread moves back to Interested via the dropdown, correction stored |

### B5 — Client approval in Slack, the thesis module (W6–7 · `2m` `4a` `4b` `4c` `4d` · ADR-0004)

The client never logs into anything: card in their channel, one tap, and a Pass *requires* a reason — the product's moat. One Provena-workspace app, bot invited to each Connect channel, everything through `POST /api/slack/events`, acked within 3 seconds.

| Req · Screen | Build | Done when |
|---|---|---|
| ADR-0004 | Events + interactivity endpoint: signature verify, 3s ack (1s durable target), real work via outbox → Inngest. Authorization chain on every action: channel → Company → Role → Submission → Slack actor must all resolve. W1 payload fixtures committed as regression tests. | Unmapped channel/actor actions are rejected and logged; Slack retries never double-process |
| V1-CLI-1…3, 12 · `4a` | The submission card: name (LinkedIn-linked), headline, grounded note, Approve intro / Pass. Discussion in the card's thread; every thread reply syncs to the Submission → candidate drawer history. Transcript only — threads never feed the learning loop in V1. | The card renders correctly from the client's workspace; a thread question is readable in the OS drawer |
| V1-CLI-4…8 · `4b` `4c` | Pass modal (synchronous via trigger_id): quick-picks from this role's Brain anti-patterns + free text; submit disabled until a reason exists — never skippable. Every Pass → Feedback Event + Brain learning corpus. Approve takes an optional note. Decided cards update in place: approved → green footer, buttons removed; passed → red footer with the structured reason. Real-time sync to the OS. | An empty Pass can't be submitted; the Pass reason shows in A's corpus (W7 stitch); OS state flips before the CPL can refresh |
| V1-CLI-9…11 · `4d` | OS side: pending ages (feeding A's Health cell); ≥3 business days → agent drafts a chase message the CPL copies and sends themselves. Client-review toggle in Role properties (per-role, default on); off skips the Slack step and intros go straight out. | Business-day math survives weekends; toggling off skips the card without corrupting history |
| V1-INT-3 · `2m` | Keyword alert (Should): client-channel messages matched on "new role / hiring" keywords → Slack DM to the CPL. No detection UI in the OS. | "We're hiring a PM" DMs the CPL within a minute |

### B6 — LinkedIn replies: HeyReach sync & the Unmatched tab (W8 · `3c` `3f`)

| Req · Screen | Build | Done when |
|---|---|---|
| V1-TRI-16…20 · `3c` | Read-only sync (Inngest cron): new replies matched by LinkedIn URL, then identical to email — same labels, grouped inbox with channel tag, action row, Submit flow, drafting agent. Send path: "Copy reply" is the committed path; in-OS send only if the W1 spike passed (V1-TRI-21). | A LinkedIn Interested reply reaches the client's Slack through the identical path as email; the CPL never composes from scratch |
| V1-TRI-17 · `3f` | Unmatched tab (LinkedIn only — email always matches): failed URL lookups land here. Search candidates → one click links → reply gets labeled and flows to the normal tabs, and the candidate's URL is updated so future replies auto-match. | A variant-URL reply is linkable in two clicks and never lands in Unmatched again |

### B7 — Post-approval handoff & connection health (W8 · `4e` `4f` `2l` · honestly manual)

Manual on purpose — Jooba automates this by scraping Slack and it visibly breaks; V2 does it properly with calendar detection. The OS drafts and tracks; the human presses send.

| Req · Screen | Build | Done when |
|---|---|---|
| V1-SCH-1…3 · `4e` | Approve → OS notification deep-linking to the candidate thread → intro draft on the existing thread, from the campaign inbox, always containing the scheduling link, with approve-note context folded in. CPL reviews and sends — no auto-send path exists. | The intro threads onto the prior conversation with the right link; only the CPL can send it |
| V1-SCH-4, 5 · `4f` | Kanban component — Introduced → Scheduled → Interviewing → Offer, drag or per-card dropdown, always by the CPL, every move through the state machine. Mounted full-width on A's Overview. | A drag writes a state event; A's Overview shows it with zero changes to A's code beyond the mount point |
| V1-SCR-13 · `2l` | Connection health cards in Settings: Instantly, HeyReach (read-only sync), Slack agent (health + Connect channel list + invite instructions). Nothing else on this screen. | Each card shows live green/red with the failure reason when red |

## Interface contracts

Typed contracts in `packages/contracts`, agreed in W1, versioned after. Changing one is a conversation, not a commit. This list is the entire surface where the two engineers can conflict.

| Contract | Direction | Carries |
|---|---|---|
| Candidate state machine | A ⇄ B | The only way anyone changes a candidate's state; one function in `packages/domain`; every call writes the event log. Built W1, frozen early |
| Ready pool | A → B | Approved-but-unpublished candidates, queried by B's publish modal (`2t`) |
| Suppression check | A ⇄ B | One list per company, one check function; A calls at surface, B again at send — two independent call sites by design. B owns writes (bounce, unsub, manual, in-flight stops); A writes only the intake-CSV path |
| Feedback Events | A ⇄ B | Append-only. A writes review rejections + strategy-edit reasons; B writes client Pass reasons; A reads the lot for strategy adjustment |
| Message history view | B → A | Unified email + LinkedIn + Slack-thread transcript per candidate, rendered as B's component in A's drawer (`2h`) |
| Publish-gate status | B → A | Warmed-inbox state for the role's Publish checklist (`2r` `2n`) |
| HeyReach export | B → A | The CSV export endpoint, also invoked from A's candidate drawer for LinkedIn-only candidates |
| Order-domain modal | B → A | One owner, two entry points: Outreach setup card and Company page infra card (`2s` `2k`) |
| Crust Data client | A ⇄ B | One vendor client in `packages/integrations`, two modules: search (A) and person-enrichment (B). Same auth, same rate-limit budget |

**Conflict rules:** tables have one owner (shared tables are append-only); screens have one owner (shared screens split at component boundaries — kanban and message-history are B components in A pages; Company page splits top/bottom; Settings splits allowlist/connections); Slack has one owner (B, even where a feature reads as "intake"); design tokens have one home (semantic tokens per `COLOUR_SYSTEM.md`, no literals after W1).

**Working agreements:** wireframe ids (`2a`…`4f`) name screens in commits and PRs · screens-as-states, never fork a state into a separate page · wireframe gaps don't block (fill from PRD + judgment, flag to design) · trunk-based, small PRs, cross-review only at the seam · seed fixtures are a first-class deliverable · weekly 30-minute stitch ritual running the seam with real data.

## Risks with dates attached

| Risk | When | Detail | Owner |
|---|---|---|---|
| Domain warmup lead time | Order in W1; gates W5 sends | 2–3 weeks of warmup is the longest lead time and a hard launch gate. Not ordered in W1 = the W5 stitch sends from nothing | B |
| Slack Connect compatibility | Spike W1; launch-blocking | ADR-0004's two-workspace test must prove external-user buttons/modals/threads. Failure → client-workspace-install fallback, a B5 scope change that must be known by W2 | B |
| Crust personal-email hit rate | From first publish; decision at ~100 published | Below ~70% verified, Clay comes in behind the same Publish button. The counter ships with the publish flow so the decision is data | B |
| HeyReach API reliability | Spike W1; shapes B6 | Read-only sync is required; the wireframe already commits to "Copy reply" as the send path, in-OS send only if the spike passes | B |
| Brain extraction quality | First real transcript, W2–3 | Everything downstream keys off Brain fields. Grounding + never-guess are the safety net; test with real Granola transcripts | A |
| Scoring cost & latency at batch 300 | First full run, W5 | 300 per-profile agent evals per run is the biggest recurring AI spend. Bounded concurrency, resumable fan-out, per-run cost guard ship with A5 | A |

## Cut lines, in order

What bends before the definition of done does — each degrades to a manual step the CPL can absorb for a one-role pilot:

1. **In-OS LinkedIn send** (V1-TRI-21) — the wireframe already commits to copy-reply; in-OS send was always the optional half
2. **Keyword alert** (V1-INT-3) — a Should; the CPL watches the channel in V1 anyway
3. **Feedback-driven strategy diff** (V1-SRC-11/12) — the CPL can steer the Strategy through the chat panel while reading feedback by hand; events keep accruing either way
4. **Bulk table view in review** (V1-REV-9) — one-at-a-time works for a 300-profile batch; painful, not blocking
5. **Kanban drag** (V1-SCH-5) — the per-card stage dropdown alone covers stage advance for one role
6. **Health cell nuance** (V1-DSH-2) — degrade to raw counts; with one pilot role the CPL knows its health by heart

**Never cut:** suppression (both checks), the warmed-inbox gate, explicit publish, the required Pass feedback, the event log. These are the correctness spine and the thesis.
