# Handoff: Provena OS — V1 Wireframes (full CPL journey)

## Overview
Production-intent wireframes for Provena OS V1 — an internal AI-native recruiting tool where a CPL (client partner lead) takes a role from a client's Slack ask through sourcing, review, outreach, reply triage, client approval in Slack, and post-approval handoff. ~40 screens organized as 10 phases in the exact order a CPL lives them.

**Division of truth (team decision):** this wireframe is the source of truth for SCREEN requirements — layout, placement, which controls exist where. The PRD remains the source of truth for FUNCTIONAL requirements (gates, suppression rules, state machine, sync behavior). Where the two disagree on screen details, follow the wireframe. Requirement IDs (V1-XXX-n) are cited on every screen label and in the BUILD NOTES so you can trace back to the PRD.

## About the Design Files
`Provena OS Wireframes.dc.html` is a design reference created in HTML (open it in a browser with `support.js` and `uploads/` alongside). It is NOT production code — recreate these screens in the target codebase's environment (e.g. React) using its own component patterns. In this copy the dev-facing **BUILD NOTES are visible** under every screen: routes, API behavior, gating rules, interaction specs. Read them — they are the implementation contract.

## Where the Outreach wireframe is now out of date

The sequence slice shipped on 2026-09-05 and deliberately diverges from screen
`2i`. The wireframe is a generated export and is not hand-edited, so the
differences are listed here instead; where this section and the wireframe
disagree about Outreach, this section is current.

| Wireframe shows | Shipped |
| --- | --- |
| 2–4 steps with a `⋮⋮` reorder handle | 2 or 3 steps, ordered _by_ day offset — no reorder control, so position and schedule cannot disagree |
| `{hook}` and `{current_company}` | Cut. The closed registry is `{first_name}`, `{sender_first_name}`, `{sender_title}`, `{role_title}`, `{company_name}`; an unregistered variable is refused at save |
| A preview picker over candidates | A picker over the Role's **mailboxes**. One body serves every member, so switching sender changes the From line, the composed closing and `{sender_first_name}` and nothing else |
| A "Client reviewed" checkbox that clears on edit | A pointer at an exact version. Nothing clears it: a save appends a version, the pointer stops matching, and the gate shuts by arithmetic |
| No drafting controls | **Draft the sequence** / **Write it myself** before anything is written, **Redraft** afterwards, six named failure states, and a version history sheet |

Per-candidate personalization (PRD V1-OUT-29) is cut from V1, which is what most
of the above follows from. Everything else on `2i` — the sending setup card, the
publish flow, the Launch gate — is unchanged and still authoritative.

## Fidelity
**High-fidelity.** Layout, hierarchy, copy, and interaction states are
intentional; recreate them faithfully. For production styling,
[the colour system](../COLOUR_SYSTEM.md) and
[the typography contract](../TYPOGRAPHY.md) supersede the raw wireframe values
below and are enforced by the current React implementation.

## How to read the document
- Screens flow top-to-bottom in CPL journey order; a dark intro card at the top has a clickable phase index.
- Every screen has a stable id badge (2a … 4f) — use these ids in commits/discussion.
- Arrows between screens name the click (or system event) that causes the transition.
- **Phase 4 (Outreach) and Phase 5 (Triage) are ONE screen each shown in multiple states** — the card/pane skeleton never moves; only contents change per state. Build them as one route with state-driven rendering, not separate pages.
- Text starting with `#` is an annotation for the reader — never render it in the product.
- Names: Hayk G. is the signed-in CPL; Warp is the pilot client; all candidate data is sample data telling one consistent story (Dana Fox approved → introduced, Jordan Reyes passed, etc.).

## Screen index
| id | screen |
|----|--------|
| 2a | V1-SCR-1 — Login (+ not-authorized state) |
| 2b | V1-SCR-2 — App shell |
| 2c | V1-SCR-3 — Roles home (default after login) |
| 2m | V1-INT-1/3 — The ask arrives in the client Slack |
| 2d | V1-SCR-4 — Create Role (modal over Roles home) |
| 2r | V1-SCR-6 — Overview, fresh Draft: add the intake transcript (V1-INT-18) |
| 2n | V1-INT-18…22 — Overview after extraction: review & approve the Brain |
| 2f | V1-SCR-7 — Role: Sourcing tab |
| 2g | V1-SCR-8 — Review Queue (focus mode inside the shell) |
| 2s | State 1 · V1-OUT-1/2/3 — fresh Outreach tab + Order-domain modal |
| 2o | State 2 · V1-OUT-5/26 — warming: progress, safe-to-send date, cap ramp |
| 2i | State 3 · V1-SCR-10 — warmed: sequence editor expanded + preview |
| 2t | Publish modal · V1-OUT-16 — select from the Ready pool |
| 2u | State 4 · V1-OUT-17/18/19 — published: enrichment results, all gates green |
| 2v | State 5 · V1-OUT-20…25 — live: member statuses, publish more, suppression |
| 2w | The publish-more loop · V1-OUT-16/17 — same modal, mid-flight |
| 2x | After publish-more — still state 5: transient batch banner, new members at step 1 |
| 2y | Side flow · V1-OUT-25 — Add to suppression list (modal) |
| 2j | State 1 · V1-TRI-1…6 — inbox: Interested email reply open |
| 2z | State 2 · V1-TRI-9/10/11 — submit-note composer (modal) |
| 3a | State 3 · V1-TRI-7/8 — Reply: compose from the campaign inbox, agent draft |
| 3b | State 4a · V1-TRI-12 — Auto-reply: one-click re-queue |
| 3d | State 4b · V1-TRI-13/14/15 — Other tab: the manual-handling list |
| 3e | State 4c · V1-TRI-2 + V1-OUT-22 — Not interested tab: close out + suppress |
| 3c | State 5 · V1-TRI-16…21 — LinkedIn reply: copy-to-HeyReach send |
| 3f | State 5b · V1-TRI-17 — Unmatched tab: link a stray LinkedIn reply by hand |
| 4a | V1-CLI-1/2/3/12 — the submission card + its thread |
| 4b | V1-CLI-4/5/6 — the Pass modal: feedback is required |
| 4c | V1-CLI-7/8 — decided cards: approved + passed states |
| 4d | V1-CLI-9/10/11 — OS side: pending ages, the 3-day nudge, the review toggle |
| 4e | V1-SCH-1/2/3 — the intro draft on the candidate’s thread |
| 4f | V1-SCH-4/5 — the kanban: stage dropdown open |
| 2e | V1-SCR-5 + 6 — Role header & Overview tab |
| 2h | V1-SCR-9 — Role: Candidates tab (drawer open) |
| 2k | V1-SCR-12 — Company page |
| 2l | V1-SCR-13 — Settings |

## Current React skeleton

The checked frontend recreates the wireframe structure with shadcn/ui under
`apps/web`. Most of the recruiting journey remains deterministic preview data,
but narrow feature-owned slices are live against PostgreSQL. `/roles` loads
persisted lifecycle/health/identity and creates Draft Roles; Role Overview owns
persisted transcript, grounded Role Brain review/edit/approval/diff states;
Outreach owns persisted sending setup/launch gates; and Company suppression is
persisted. Google Auth, current-Member access, shell identity, and logout guard
the screens. Settings lists active Members and performs audited
add/reactivation and final-Member-safe revocation, while its provider cards stay
fixtures.

The stored `/companies/[companyId]` route is the A3 exception to the preview
Companies index. It renders persisted Company identity, five-section Company
Brain/job/source state, and exact Company Roles in independently failing slots
beside the unchanged B-owned sending/suppression island. Active Members can
start/retry bounded research, edit or clear sections into immutable versions,
and request permitted refresh/re-research work. The daily 02:17 UTC scheduler
queues at most 25 due monthly intents; completion preserves CPL/mixed sections
and loses to an intervening edit. Full, partial, unknown, safe terminal,
legacy, and unavailable states remain explicit after reload. Warp/Nimbus rows
on `/companies` are labelled, non-navigable previews and cannot masquerade as
stored detail. A3 uses deterministic initials rather than Crunchbase logos; no
Crunchbase integration or hosted provider activation has been performed.

The Role Sourcing screen keeps the `2f` composition while drawing a hard truth
boundary through it. The Strategy card is a live, independently failing
PostgreSQL-backed workspace with exact generation/retry state, provenance,
typed Filters and Criteria editors, exact-current approval, and a visible
future-A5 readiness result. An ordinary save replaces one block and requires a
reason; the dedicated hard-exclusion editor is the only bounded two-block save.
The adjacent Strategy agent is a durable private conversation with a keyboard-
operable log, controlled answer/pushback/refusal states, and explicit proposal
cards. It never treats chat text as confirmation: applying a proposal requires
the dedicated current-base confirmation control and a separate contradiction
acknowledgement when present. The page starts no Sourcing Run. The run,
candidate, expansion, review, and import composition below it remains only a
static A5 design preview: it is labelled “Sourcing preview — sample data, not
saved.” and every control is disabled and non-submitting.

The checked revocation guarantee is application denial on the next guarded
request. The web runtime has no Auth Admin credential and does not globally
delete Supabase sessions, so the source wireframe's stronger “signs that account
out everywhere” note remains a target rather than a claim about current code.

| Product surface           | Route                                                      |
| ------------------------- | ---------------------------------------------------------- |
| Login / unauthorized      | `/login`, `/not-authorized`                                |
| Roles home / Create Role  | `/roles`                                                   |
| Role Overview             | `/roles/[roleId]`                                          |
| Sourcing / Review Queue   | `/roles/[roleId]/sourcing`, `/roles/[roleId]/review`       |
| Candidates                | `/roles/[roleId]/candidates`                               |
| Outreach state machine    | `/roles/[roleId]/outreach`                                 |
| Triage state machine      | `/triage`                                                  |
| Companies / Company       | `/companies`, `/companies/[companyId]`                     |
| Settings                  | `/settings`                                                |

The shell and role header are shared compositions, so feature work should fill
the existing surfaces rather than creating parallel pages. Runtime UI copy is
English-only and comes from `apps/web/messages/en.json`.

## Key screens-as-states
- **Role Overview** (2r → 2n → 2e → 4d) is one screen: fresh Draft → Brain extracted → Active → with pending-nudge. Same cards always render (Role properties · transcript · Role Brain · Publish checklist · This week · Company Brain · Submissions · Post-approval kanban), with empty states before data exists.
- **Outreach tab** (2s → 2o → 2i → 2u → 2v): four cards in fixed order — Sending setup · Sequence · Members · Launch. Setup and Sequence cards are disclosures (▼ collapsed one-liner / ▲ expanded). Launch shows the two PRD hard gates only.
- **Triage** (2j, 3a, 3b, 3d, 3e, 3c, 3f): label tabs (Interested / Not interested / Auto-reply / Other / Unmatched) · grouped reply list · full thread · the constant four-button action row (Submit / Decline / Reply / Not Interested) on every tab. Tab-specific one-click actions render as banners inside the thread, never replacing the row.
- **Slack screens** (2m, 4a, 4b, 4c) use real Slack Connect chrome — these specify the Provena agent's card/modal payloads, not OS screens.

## Wireframe reference tokens (non-authoritative)

These literals document the source HTML so reviewers can interpret the handoff;
do not copy them into product code. Use the semantic tokens and named type roles
defined by the canonical colour and typography documents instead.

- Font: Instrument Sans (UI), ui-monospace for ids/variables
- Ink: #1c1917 · muted #7a746a · faint #a49d92
- Background: page #faf9f7 · cards #fff · subtle fill #fbfaf8 / #f3f1ec
- Borders: #e8e4dd / #efece6
- Brand bronze: #96693f (primary buttons, links, active tab underline) · dark sidebar #2c2620–#211d18 · accent text on dark #e8b98a
- Status: green #31693a / #e5efe4 · amber #93610f / #f7ecd7 · red #a03830 / #fbf3f2 · info-blue tags for tiers/LinkedIn
- Radius: cards 10–12px · buttons 8px · pills 99px; shadows subtle (0 4px 14px rgba(28,25,23,.08))
- Type scale: page title 18/700 · section heading 14/600 · card heading 12.5/600 · body 13px/1.45 · labels 11.5/600 · table headings 10.5/600 uppercase

## Candidate pipeline states (build exactly, per PRD §3.0)
Surfaced → CPL-Approved / CPL-Rejected(reason) → Published → In-Sequence → Replied(label) → Submitted → Client-Approved / Client-Passed(feedback) → Introduced → Scheduled → Interviewing → Offer. Every transition timestamped to the event log.

## Assets
- `uploads/provena-logo.png` — Provena logo (sidebar). Icons are inline SVG (feather-style, 1.8 stroke).

## Files
- `Provena OS Wireframes.dc.html` — all screens (BUILD NOTES visible in this copy)
- `support.js` — runtime the HTML file needs to render; keep next to it
- `uploads/provena-logo.png`
