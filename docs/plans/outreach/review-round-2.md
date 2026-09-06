# Cross-project consistency review — round 2 (Publish / Contact Enrichment / Sending, revision 2)

Reviewed against main `5f00f87`, `docs/plans/outreach/decisions.md` (D1 revised, D5/D8 clarified,
P1–P12, E1–E15, S0–S12), PRD §3.4 and `docs/plans/campaign-sequences/requirements.md`. Read-only.

## Summary

- **Blockers: 0.** All four round-1 blockers are closed with one mechanism each, cited identically
  in all three drafts.
- **Should-fix: 4** (Publish 2, Sending 2). **Nits: 9.**
- Every contract the lead listed agrees across the three drafts except two residues: Publish
  still says a "Clay-threshold sentence" lives on Settings (E5 removed it), and Sending's
  S8 **Reassign** is not yet requested as an amendment to campaign-sequences V1-OUT-34, which
  still says a member is never moved to another mailbox.
- Code claims checked against the migrations all hold (§4).
- Ready for sign-off: **Enrichment yes; Publish and Sending after the edits in §5.**

## 1. Round-1 closure

| Round-1 item                                                             | Status               | Where                                                                                                                            |
| ------------------------------------------------------------------------ | -------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| P1 blocker — `apply_company_suppression` writes `blocked` with no reason | CLOSED               | Publish V1-OUT-53 "The defect this fixes", H7; Enrichment §5 "Requested of Suppression"; Sending V1-OUT-24, H5                   |
| P2 `role_paused` gate contradicts D1                                     | CLOSED               | Publish V1-OUT-52, A1, F5 (P5)                                                                                                   |
| P3 no `blocked_reason` vocabulary                                        | CLOSED               | Publish V1-OUT-53 (five values); Enrichment §2, D3; Sending V1-OUT-91                                                            |
| P4 no enrollment→membership map                                          | CLOSED               | Sending V1-OUT-91 + §4·B table; Publish D5/D10/D11, §5                                                                           |
| P5 15 vs 10 minutes                                                      | CLOSED               | Publish V1-OUT-47, D2, §5; Enrichment V1-OUT-68, D8 — one stored value, 15                                                       |
| P6 Clay line on Members card                                             | PARTLY — see §2 F1   | Publish D15 drops it from the card but still asserts the sentence exists on Settings                                             |
| P7 overreach into V1-INT-17 / V1-SCR-5                                   | CLOSED               | Publish A8, §6 (P2: requests, does not make)                                                                                     |
| P8 envelope mismatch                                                     | CLOSED               | Publish §5; Enrichment A2 — `companyId`, `roleId`, `candidacyId: null`, `recordId` = batch                                       |
| P9 "waiting to enrol" vs "Queued"                                        | CLOSED               | Publish D5; Sending §5                                                                                                           |
| P10 "step 1 / day-0 clock" wording                                       | CLOSED               | Publish B8, V1-OUT-48                                                                                                            |
| P11 gate after un-archive                                                | CLOSED but see §2 F2 | Publish V1-OUT-49 counts `enrolled`                                                                                              |
| P12 bounced member in export set                                         | CLOSED               | Publish V1-OUT-54, E1, E10 (P12)                                                                                                 |
| E1 blocker — bounce double-owned                                         | CLOSED               | Enrichment V1-OUT-69, §4·L; Sending V1-OUT-23, H1; Publish V1-OUT-54 — one command, `blocked`/`email_bounced`, selection cleared |
| E2 "never by enrichment" vs A5                                           | CLOSED               | Enrichment §2, V1-OUT-57, A5, D3                                                                                                 |
| E3 normal form demanded of Publish                                       | CLOSED               | Enrichment F6, §5 "Requested of sourcing"; Publish §5, §6                                                                        |
| E4 bounce effect on hit rate                                             | CLOSED               | Enrichment V1-OUT-61, G1, G2                                                                                                     |
| E5 un-archive resume                                                     | CLOSED               | Enrichment A8, V1-OUT-65, D6; Publish F4                                                                                         |
| E6 re-check recording                                                    | CLOSED               | Enrichment V1-OUT-57, A5 (`publish` phase)                                                                                       |
| S1 blocker — worker cannot call the Member-actor function                | CLOSED               | Sending V1-OUT-92 `apply_triggered_company_suppression` (`actor_kind = 'provider'`, `provena_worker`)                            |
| S2 blocker — bounce direct write                                         | CLOSED               | Sending V1-OUT-23, H1, §5; V1-SRC-19 amended, `bounce` reason retired                                                            |
| S3 campaign `daily_limit` vs D5                                          | CLOSED               | S2 clarification; Sending V1-OUT-5, A3, C9                                                                                       |
| S4 amends 32/34/35; V1-OUT-12 certainty                                  | CLOSED in Sending    | Header cross-refs; V1-OUT-93/94/95; §5 request on V1-OUT-12 (campaign-sequences itself not yet edited — outside these drafts)    |
| S5 missing membership statuses                                           | CLOSED               | Sending §4·B facet table                                                                                                         |
| S6 complaints lumped with unsubscribes                                   | CLOSED               | S4; Sending V1-OUT-22, J1                                                                                                        |
| S7 topology consequences, lead-id matching, workspace blocklist          | CLOSED               | Sending V1-OUT-71 "Stated consequence", F2/F6/G2, H8 (S5)                                                                        |
| S8 "contacted"                                                           | CLOSED               | S12; Sending B10, I5, §5 request to Owner A                                                                                      |
| S9 archive command as Sending's requirement                              | CLOSED               | Sending V1-OUT-85, §5 "Requests of Owner A"                                                                                      |
| S10 J5 UI overreach                                                      | CLOSED               | Sending J5, V1-OUT-95                                                                                                            |
| S11 "Live" vs partially live                                             | CLOSED               | Sending V1-OUT-70, A6                                                                                                            |
| S12 `published → replied` fallback                                       | CLOSED               | Sending V1-OUT-87, F2                                                                                                            |

## 2. Findings

### Publish (`docs/plans/publish/requirements.md`)

- **F1 · should-fix — D15 and §6 last bullet.** "No Clay-threshold wording appears here; that sentence belongs to the Settings card" and "The Clay-threshold sentence — the Settings card's, per Enrichment". E5 and Enrichment V1-OUT-61/62, G5 say no threshold, banner or vendor-naming copy exists anywhere. _Edit:_ D15 → "Publish renders Enrichment's product figure (G1) in a reserved slot; no vendor or threshold copy exists (E5)"; delete the §6 bullet.
- **F2 · should-fix — V1-OUT-49, A5, G1 (echoed by Sending §4·A, K2 and Enrichment D7).** The gate now counts `email_eligible` **or `enrolled`**; decisions.md says "email-eligible members, not all". The stated rationale is void: Sending V1-OUT-85/K1 moves every non-terminal enrollment to `stopped` on archive, which the §4·B map renders as membership `completed`, so no member is `enrolled` when Launch is re-evaluated; only still-queued `email_eligible` members survive, and they already count. _Edit:_ either revert to `email_eligible` only (matches decisions.md; Sending §4·A/K2 and Enrichment D7 follow), or keep the union and record it as a new closed decision with a true rationale (a transient archive-stop intent). Recommend revert.
- **F3 · nit — V1-OUT-53 table, row `suppressed`.** Names `apply_company_suppression` only; Sending V1-OUT-92's `apply_triggered_company_suppression` writes the same reason through the shared body. Say "the suppression cascade — both entry points (Sending V1-OUT-92)".
- **F4 · nit — B3 / V1-OUT-41.** Disabled rows show "the suppression's reason". Sending's migration adds `complaint` and retires `bounce` in `company_suppressions.reason`; Publish's reason copy map (and the live Company page's) must carry `complaint`. Cross-reference Sending V1-SRC-19.
- **F5 · nit — §6 "the definition of 'contacted' is Owner A's (P4)".** S12 defines it (first send confirmed by Instantly) and Sending §5 asks Owner A to adopt it. Cite S12.
- **F6 · nit — H7 column check.** V1-OUT-54 treats `email_bounced` with a non-null selection as a "data defect the card renders". The check constraint only forces a null selection for `linkedin_only`; add `(blocked_reason = 'email_bounced' ⇒ selected_contact_method_id is null)` to the same migration so the defect cannot be written.

### Contact Enrichment (`docs/plans/contact-enrichment/requirements.md`)

- **F7 · nit — §2 "Three existing constraints … inherited, not chosen".** `selected_contact_method_id … must be null otherwise` overstates the baseline: `campaign_memberships_status_fields_check` requires null only for `linkedin_only`; for `blocked` it is this slice's rule (L2) and Publish's proposed check (F6). Say so.
- **F8 · nit — §4·L L4/L5 with Sending G5.** A bounce arriving after a reply finds the membership `completed`; L5 answers `status_conflict`, and Sending's `invalidation_mismatch` row then raises an operator task for an expected case. Add to L4: a `completed` membership is accepted as `already_terminal` (address invalidated, membership untouched, no task), and Sending L drops that case from `invalidation_mismatch`.

### Sending (`docs/plans/sending/requirements.md`)

- **F9 · should-fix — V1-OUT-94, B9, K5 (S8 Reassign) vs campaign-sequences V1-OUT-34 and Sending's own V1-OUT-71 rationale.** campaign-sequences V1-OUT-34 says "A member is never moved to another mailbox"; S8 sanctions an explicit Member Reassign. Sending §5 "Requests of campaign-sequences" asks only for the V1-OUT-12 hedge. _Edit:_ add the V1-OUT-34 amendment request (sticky by default; a Member's explicit Reassign is the one sanctioned sender change), and soften V1-OUT-71's "sticky assignment" clause to "sticky unless reassigned (S8)".
- **F10 · should-fix — §4·L row `lead_rejected`, "a Member may correct the address through Enrichment's path".** Enrichment V1-OUT-64/I1: no Member enters or corrects an address in V1; the only future path is Triage's "use my other email" (I4), not built. _Edit:_ "Member stays `blocked`; no V1 path corrects the address (Enrichment V1-OUT-64)".
- **F11 · nit — Vocabulary block, line "stopped is an enrollment ended by an operator, an archive, or a reply on another Role".** S6/F4 now _pause_ the other enrollment as `replied_on_other_role`. Drop "or a reply on another Role".
- **F12 · nit — §2.4 "a complaint is recorded as a delivery event with its own kind".** `message_delivery_events_status_check` allows `queued, accepted, sent, delivered, bounced, failed, cancelled, unsubscribed` — no complaint value. Add the enum change to §5 "Shares with the shipped sending infrastructure" beside the `company_suppressions.reason` change; optionally retire `unsubscribed` and the suppression reason `unsubscribe`, which nothing writes under S4.
- **F13 · nit — V1-OUT-76 "a CPL can correct the name on the person".** No slice owns a person-edit command; either name the owner (Candidates drawer, unassigned) or say the member waits until sourcing/drawer supplies a name.
- **F14 · nit — §4·L row `invalidation_mismatch`.** See F8: exclude the bounce-after-reply case.

## 3. Contracts and decisions (checked, agreeing)

- `blocked_reason`: Publish V1-OUT-53 owns five values; Enrichment writes `suppressed`, `email_bounced`; Sending writes `send_check_blocked`, `send_check_unavailable`, `lead_rejected` (`lead_duplicate` → `lead_rejected` with detail); the cascade writes `suppressed`. Identical in all three.
- Facet map: Sending §4·B is the single source; Publish D5/D10/D11 and §5 render it verbatim; Enrichment D "row copy is Publish's" is consistent.
- Hard bounce: Sending H1 → Enrichment §4·L → `blocked`/`email_bounced`, selection cleared, no suppression, not exported; Publish V1-OUT-54; Enrichment G1/G2 count it. One mechanism.
- Pre-call re-check: Enrichment V1-OUT-57/A5 writes `blocked`/`suppressed` plus a `publish`-phase safety row; acknowledged in Publish V1-OUT-53 and §5.
- Envelope: `provena/publication.enrich.requested.v1`, `recordId` = batch id, no campaign id — all three.
- Worker suppression: Sending V1-OUT-92 with reason `complaint`; Triage's Not Interested and manual add keep the Member-actor function; Publish's `blocked_reason` fix lands first. `actor_kind` already has `provider` and `company_suppressions_actor_check` accepts a provider connection.
- 15-minute threshold: one stored policy value owned with Enrichment's policy rows, read by Publish.
- "Contacted": S12 in Sending B10/I5/§5; Publish §6 cites Owner A instead of S12 (F5).
- No draft proposes an unsubscribe footer/header (Sending sets `insert_unsubscribe_header = false` explicitly), a workspace blocklist (Sending H8/§6 negative only), a Clay trigger (Publish residue F1), or `linkedin_only` on bounce.
- Decisions: D1 revised is applied by all three (Publish V1-OUT-40 three preconditions; Enrichment V1-OUT-17; Sending §1, §4·A). D5/S2, D8/S4, S0–S12, P1–P12, E1–E15 are applied verbatim; the only extension not in decisions.md is F2.
- IDs: Publish amends 16/18/19, adds 40–54; Enrichment amends 17/18, adds 55–69; Sending amends 4/5/20/21/22/23/24/26/27, SRC-19, SRC-20, cross-references 32/34/35, adds 70–95. No duplicates in range; V1-OUT-18 dual amendment is compatible; V1-SRC-19 amended by Sending only.

## 4. Code claims verified against the migrations

- `apply_company_suppression` (`20260831213321:258`) sets `status = 'blocked'` with no `blocked_reason`; the file never mentions the column. `campaign_memberships_status_fields_check` requires a reason for `blocked` and a null selection only for `linkedin_only`. Publish V1-OUT-53 states this correctly.
- `company_suppressions.reason` check: `client_dnc, manual, unsubscribe, not_interested, bounce, other` — no `complaint`; Sending's migration claim is right.
- `contact_safety_checks_phase_check`: `('surface','send')`; `publish` is new, as Publish P7/H3 say.
- `transition_candidate`: `source_required` / `source_conflict` exist; refusing `published` without a batch source is new work, correctly framed as a change to a shared function.
- `exports` (`type = 'heyreach_candidates'`, `format_version`, `file_artifact_id`, `created_by_member_id`) and `export_rows` (`row_number`, `linkedin_url_snapshot`, unique per export/candidacy) match Publish E3.
- `client_review_required` exists as an outcome (`20260904120000:642`). `inbox_warmup_status` has `ready`. `sequence_enrollments` has no `sending_inbox_id` (Sending adds it). `message_delivery_events` has no complaint status (F12).

## 5. Ready for product-owner sign-off

- **Publish: no** — two edits: F1 (drop the Clay-threshold sentence from D15 and §6) and F2 (revert the gate to `email_eligible` only, or record the union as a decision with a true rationale; mirror in Sending §4·A/K2 and Enrichment D7). Nits F3–F6 can ride along.
- **Contact Enrichment: yes** — nits F7 and F8 only.
- **Sending: no** — two edits: F9 (request the V1-OUT-34 amendment for Reassign; soften V1-OUT-71) and F10 (drop "a Member may correct the address"). Nits F11–F14 can ride along.
