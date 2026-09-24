# Outreach planning — settled decisions (Tharsihan, 2026-09-05)

Authority over `docs/PRD.md` §3.4 "Publishing & sending" and over earlier memory
notes where they conflict. Requirements drafts must bake these in, not re-open them.

## Shared

- D1 (revised 2026-09-05 evening) **Publish requires a client-reviewed sequence.** A CPL may
  publish from the Ready pool only when the campaign's client-review pointer equals its current
  sequence version (the same operand Launch uses) and the Role Brain is approved and the campaign
  is not archived. This restores the PRD's order (review copy → publish → enrich → launch) and
  replaces the earlier "publish any time after Brain approval". Warm-up still gates Launch only.
  Consequences: a saved sequence version always exists at publish, so no nullable-version
  question arises; publishing into a paused campaign is allowed and is refused by arithmetic
  while the CPL is mid-edit (pointer no longer equals current); LinkedIn-only candidates surface
  only after copy review — accepted.
- D3 **Suppression is checked three times:** at surface (V1-SRC-19), at publish before any
  paid enrichment call, and at send (V1-SRC-20). Publish-time refusal is per person, named,
  and never spends money.
- D7 **A hard bounce invalidates the address, not the person.** The `contact_methods` row is
  marked invalid, the member becomes "no deliverable email" (LinkedIn-only equivalent), the
  event is logged. No company-wide suppression from a bounce.
- D8 **No unsubscribe footer, no link/open tracking.** A "not interested" reply (Triage
  button) and any explicit "stop emailing me" suppress company-wide (V1-OUT-22). This is the
  V1 US-compliance position; write it into a new PRD Open Questions section.
- Requirement ID ranges (PRD V1-OUT-xx; 39 is the current max): Publish **40–54**,
  Contact Enrichment **55–69**, Sending **70–99**. Amendments to existing IDs keep their ID.

## Publish

- Ready pool = candidacies in `cpl_approved` for the Role. Publish = one
  `campaign_publication_batches` row + one `campaign_memberships` row per candidacy
  (`pending_enrichment`) + `transition_candidate` → `published` + one IDs-only outbox event
  (generic lane) in one protected transaction. No provider call.
- The Launch card's `published_members` gate must count **email-eligible** members, not all.

## Contact Enrichment

- D4 **Vendor: Crust Data contact/person-enrichment API.** Tharsihan believes the account has
  access and holds the key; a bounded probe (cheapest possible call, key from env, never
  printed, credits acknowledged) confirms it before the plan is final. Use Crust's returned
  deliverability status as verification; `catch_all`/unknown = not deliverable. A second
  verification vendor only if Crust returns none. Clay stays a measured contingency
  (<~70% verified personal-email rate over first ~100 published).
- Per-membership `enrichment_attempts` row is the paid-call ledger; result lands in
  `contact_methods`; membership moves to `email_eligible` or `linkedin_only`.

## Sending

- D2 **Launch = local status + outbox row.** A worker performs create-campaign → push leads →
  activate as separately recorded provider effects (`claim_provider_effect`; Instantly has no
  idempotency key, reconcile by listing). Mid-failure shows "launching — failed at <step>"
  with retry; never silently half-live.
- D5 **Cap is 30/mailbox/day (was 15), Provena's, stored in
  `sending_policy.inbox_daily_send_cap`, never written to Instantly's MAILBOX `daily_limit`.**
  The campaign limit enforces Provena's daily allowance under amended S2. Provena
  releases only what may go today; ramp is ~10 → 30 over the first sending week. A cap is a
  ceiling, not a target: excess demand queues and drains over more days. PRD V1-OUT-5 text
  (rationale, sizing math: 90/day with three warm) must be rewritten, not just the number.
- D6 **Follow-ups are replies in step 1's thread** (V1-OUT-32) — Tharsihan is confident
  Instantly supports this; verify against a real account before the plan is final. Fallback if
  not: subject per step (steps 2–3 gain an editable subject).
- New `email_eligible` members published while a campaign is launched are enrolled and
  pushed without re-launch; a member's mailbox is sticky (V1-OUT-34).

## Publish — decisions closed 2026-09-05 (evening, with Tharsihan)

- P1 Version stamp on memberships/batches: moot under revised D1 (a client-reviewed version always
  exists at publish); record it, keep `not null`.
- P2 The Role header checklist (JD · Slack · warmed mailbox) gates nothing; each item is enforced by
  the step that needs it (drafting, first submission, Launch). Amend V1-INT-17 / V1-SCR-5 wording.
- P3 An approved-then-suppressed candidate stays in the Ready pool, disabled, with the reason and
  who/when. No new pipeline state in V1.
- P4 No cross-Role "already a member elsewhere at this Company" refusal at publish; the 90-day rule
  is sourcing's at surface time. Publish shows a non-blocking note on the row.
- P5 Publishing into a paused campaign is allowed; mid-edit it is refused by arithmetic (review
  pointer ≠ current version). No `role_paused` refusal; drop V1-OUT-52's paused clause.
- P6 HeyReach CSV format v1: `first_name`, `last_name`, `linkedin_url` (HeyReach's three mandatory
  fields) + `company`, `position`, `location` (its optional standard fields). HeyReach maps columns
  manually in its UI, so header names are not load-bearing. Source: help.heyreach.io custom-variables
  and leads articles, 2026-09-05. Rename the author's `title` → `position`.
- P7 The publish-time suppression check writes one `contact_safety_checks` row per candidacy with a
  new `publish` phase, pass or fail.
- P8 "Taking longer than usual" = 15 minutes, stored policy value. Enrichment aligns to 15.
- P9 Batch summary dismissal is per Member.
- P10 Drop `campaign_memberships.personalized_hook` and `personalization_ai_run_id`.
- P11 No LinkedIn URL column in the Outreach Members table; drawer and export carry it.
- P12 **Hard bounce → distinct "no deliverable email" state, not `linkedin_only`, not auto-exported.**
  Row copy "Email bounced — no deliverable address"; CPL may add to a HeyReach export manually from
  the drawer. Enrichment owns the address invalidation command; Sending calls it. Counts as a
  verification failure in the vendor hit-rate figure. Soft bounces change nothing (provider retries).

## Contact Enrichment — decisions closed 2026-09-05 (evening, with Tharsihan)

- E1 Reuse freshness: a verified address is trusted for 90 days without re-paying; adopt Crust's
  stated verifier TTL if they give one.
- E2 Reuse crosses Companies (the address is the person's; suppression is per Company regardless).
  Reverse only if Crust's licence scopes lookups per client.
- E3 Store every returned personal address with its mapped status; only a `deliverable` one is
  ever selected. Reverse only if data-minimisation terms require.
- E4 Confidence below full, or multiple matches → miss (`identity_uncertain`); measure frequency
  before relaxing.
- E5 **Hit rate is shown, never acted on.** Two figures — first-100 locked cohort and rolling
  last-100 — global, plus raw counts and credits-per-verified-email, on Settings beside the Crust
  card. No stored 70% threshold, no Clay trigger, no banner; Clay is at most "an adapter could sit
  behind the same port". Tharsihan decides when/if to add Clay.
- E6 Ambiguous provider answer (timeout, dropped connection) → one automatic re-attempt; a second
  becomes the visible "couldn't check — retry" state.
- E7 Account-level failure (401/402/403, no credits) stops the batch: one clear state on remaining
  members, one "Retry batch", Settings card red with the same reason. Per-member misses never stop
  the batch.
- E8 Raw Crust payloads are not retained; store outcome, status, credits, Crust request id.
- E9 Ledger records credits always; money pair only from a stored effective price per credit.
- E10 Pacing 10/min for enrichment (Crust 15/min may be account-shared with sourcing); tune after
  the probe.
- E11 Tharsihan runs the entitlement probe once (script prepared, key from env, never printed,
  explicit "go"); contact-enrichment adapter is Tharsihan's, sharing one Crust client module with
  sourcing's search/profile adapters.
- E12 Env var: `CRUSTDATA_API_KEY` (already in `.env.local`; add to `.env.example`).
- E13 Connection probe every 15 min via the free account/credits call; daily if it proves billed;
  the card also updates instantly on any account-level failure.
- E14 Post-bounce state: stored as membership `blocked` + `blocked_reason='email_bounced'` with the
  selected contact method cleared (Publish rev 2, V1-OUT-53/54); shown as "Email bounced — no
  deliverable address". Enrichment owns the invalidate-address command.
- E15 "Taking longer than usual" aligned to Publish's 15 minutes (P8).

## Sending — decisions closed 2026-09-05/06 (with Tharsihan)

- S0 Ramp stays as drafted: ~10 on a mailbox's first real sending day rising to 30 over the first
  week; warm-up (provider-network mail to friendly inboxes) and ramp (rate-of-change of real mail
  to strangers) protect against different things. Restart after 7+ consecutive zero-send days (S3).
- S1 Topology: one Instantly campaign per mailbox (sticky sender and per-mailbox cap by
  construction). CPL sees one campaign. Reverse only if Instantly limits campaign count or refuses
  an account in several campaigns.
- S2 **Amended by Tharsihan, 2026-09-06:** the MAILBOX `daily_limit` is never written.
  Provena chooses each mailbox's daily allowance from its stored cap and ramp;
  its one-mailbox Instantly CAMPAIGN `daily_limit` is set to that total allowance
  and acts as an enforcement backstop for **first emails and follow-ups together**.
  The target remains 30 at full ramp, starting around 10; a lower provider-reported
  mailbox cap is honored. This supersedes the former standard-ceiling,
  non-governing campaign instruction: controlling new-lead admission alone did
  not bound autonomous follow-ups. The all-email limit is the day's total, not
  remaining headroom; changing it must not reset already-spent capacity.
  Activation is gated on verified dated allowance/window controls and pilot proof
  of counting, reset, update, expiry and resume behavior. This approves the
  planning direction, not the whole architecture, provider configuration, a pilot
  order or any real send.
- S3 Ramp restarts after 7+ consecutive calendar days with zero real sends.
- S4 **D8 clarified: no unsubscribe footer, no `List-Unsubscribe` header, no open/link tracking.**
  It must look like personal email. Consequence: the only "stop" signals are a reply (Triage → Not
  Interested → company-wide suppression) and a spam complaint (company-wide suppression + health).
  `insert_unsubscribe_header = false`.
- S5 Do NOT write Instantly's workspace blocklist (it is cross-Company; suppression is per
  Company). Provena's send-time check is the barrier.
- S6 A reply on Role A stops the same person's other active enrollments at the same Company,
  paused as `replied_on_other_role` and surfaced for the CPL. Other Companies unaffected.
- S7 No new pipeline states; completed-no-response and bounced are enrollment dispositions read by
  the Members table and runway math.
- S8 Enrollments paused for `mailbox_unusable` stay paused until a Member presses Resume (same
  mailbox) or Reassign (another warm mailbox, accepting the sender change).
- S9 Release run every 30 minutes inside the send window.
- S10 (revised 2026-09-23) Send window 08:00–19:00 America/Chicago, Mon–Fri,
  equivalent to 09:00–20:00 Toronto; window and zone are stored policy values.
- S11 Auto-halt a mailbox at bounce ≥ 2.0% or complaint ≥ 0.10% after ≥ 50 sends; all three stored
  settings. Halt stops releases to that mailbox, members show "paused — mailbox health", Settings
  and Outreach show the tripping rate; a Member resumes. Complaints are now the only non-reply
  stop signal, so this carries weight.
- S12 "Contacted" (V1-SRC-18 ninety days; Roles home stat) = first send confirmed by Instantly. A
  HeyReach export never counts; a synced LinkedIn reply (V1-TRI-16) may count later.
- Cross-refs: hard bounce per P12/E14 (Enrichment's invalidate command; membership `blocked` +
  `email_bounced`); Sending must not amend V1-OUT-32/34/35 (campaign-sequences owns them) — cross-
  reference and add its own IDs instead; complaints and unsubscribes are no longer lumped (there is
  no unsubscribe signal).

## Mockup audit decisions — closed 2026-09-06 (with Tharsihan; source `docs/plans/outreach/mockup-audit.md`)

- M1 Pause / Resume are real buttons on the Launch card (the "campaign is live" surface); the
  Sequence card keeps "Pause to edit" as a shortcut. Both cards must show the paused state.
- M2 "Save, mark reviewed & resume" opens the re-tick diff first (the shipped editor skips it —
  a change request to the campaign-sequences slice; Sending's screens draw the diff step).
- M3 "Resume sends" also on the halt/trip banner, not only inside the collapsed mailbox card.
- M4 Unmatched-reply count shown on the Members card header as well as Settings.
- M5 One vocabulary everywhere: pill "LinkedIn-only", words "no verified email"; Launch gate-row
  strings, Members header and suppression copy drawn exactly as shipped (from en.json / code).
- M6 A mailbox added after launch joins sending automatically when it reaches ready; it gets a
  drawn state on the sending block and the Launch card.
- Also fix: variables use the shipped single-brace registry (`{first_name}`, `{company_name}`);
  Reassign only on members whose mailbox is unusable; no per-member Resume for a campaign pause;
  excluded names persist in the batch record after the summary is dismissed; counts must add up;
  no invented Launch tooltip (footer + refusal alert as shipped); the Sequence card in every
  launched/paused depiction keeps its preview, History and client-review row (locked, not hidden).
- M7 (2026-09-06) **Triage UI lives in the Triage tab, never the Outreach tab.** Outreach shows
  only a count/link ("N unmatched replies → Triage") and a member's "Replied — in Triage" state;
  the Unmatched tab, reply rows and reply actions belong to the Triage slice. Sending §I is a
  request to Triage plus the Outreach count/link only.
- Screens signed off 2026-09-06 (Publish 3.1, Enrichment 3.1, Sending 3.1 + M7 trim). Next: architecture.

## Architecture-stage confirmations — lead, 2026-09-06 (engineering, not product)

- A1 Publish's members/batches reads and dismissal command live in Publish migration 2; migration 6
  carries the HeyReach export objects only and depends on 2 alone (halt pair reaches the card via
  Enrichment's `load_enrichment_member_facets`).
- A2 Sending calls Enrichment's invalidation as the use case over `ContactInvalidationStore`, never SQL.
- A3 Inngest-only fan-out event for per-member enrichment (not an outbox event).
- A4 Launch = create provider campaigns → activate; the release cron owns every lead push (D2's
  "push leads" step becomes the first release; the CPL still sees a multi-step launch with retry).
- A5 A stop is confirmed by provider read-back only, never by absence of a send.
- A6 Halt/resume are per-mailbox effects, never the campaign-level pause.
- Binding sequence: [architecture alignment revision 3.3](./arch-alignment.md)
  (13 logical migrations, pgTAP 37–50, plus reviewed M9.C1–C4 forward
  corrections before M10; no M14–M17).

## Corrective architecture review status — 2026-09-06

The [due-diligence ledger](./architecture-due-diligence.md) records engineering
repairs and remaining proof obligations. Publish and Enrichment revision 4 and
Sending revision 4.1 are accepted by the owner as the delivery-planning baseline.
**The owner approved the S2 amendment and subsequently requested the three
implementation plans and Linear tickets on 2026-09-06.** The campaign-limit backstop is the selected planning direction;
its provider behavior still requires proof before activation. The cap/ramp,
complaint protection, exact-history and Triage promises are not waived by this
policy approval, the review or a pilot.
Historical ready-to-build summaries do not certify the corrective drafts.

The historical delivery baseline included main
`9bd06cefa8b7f7d51907e24c0560e63782d31cc5`. Alignment revision 3.3 was reviewed
against main `6e52836cfcc022682defa77499e7ca8f5c11b57b`; it retains pgTAP 37–50
and M1–M13 ownership while allocating M9.C1–C4 as serial forward corrections.
Product decisions do not change, and the amendment claims no hosted application.
