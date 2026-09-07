# Screens review — round 2 (Sending)

Reviewed `docs/plans/sending/screens.md` against Sending requirements rev 4 (Final), decisions
S0–S12, `docs/plans/outreach/instantly-spike-findings.md`, Publish screens rev 2, Enrichment
screens rev 2, and platform-conventions §6. Shipped facts checked in code: `launch-card.tsx`
`gateOrder` = `warmedInbox`, `clientReview`, `publishedMembers`; `set_campaign_client_review`
and `resume_campaign` both refuse `sequence_not_sendable` (`20260904120000:345`, `:631`);
`en.json` has `readyFooter` "All launch gates are complete." and `noSequence`.

## Summary

- **Blockers: 0. Should-fix: 5. Nits: 6.**
- Every requirement with a visible consequence has a state; the gate list is verbatim from
  requirements §4·A (`email_eligible` only); no unsubscribe or blocklist copy; the stop path
  is the interest-status stop (SS34, §F); `campaign_completed` has no state (informational);
  SS8 and §H say the new copy reaches in-flight members; the ramp reads "day N of 6" with the
  "of" computed from policy, which matches requirements V1-OUT-73 (S0's "over the first week"
  is prose — **decision 9 is right**); thresholds are shown as stored text; "contacted" is not
  drawn anywhere it could be wrong.
- The one real risk is a verbatim promise in the Reassign dialog ("on the same thread") that
  neither the requirements nor the spike support (F1).
- Ready for product-owner review: **yes, after F1–F3** (F4–F5 can ride along).

## 1. Findings

- **F1 · should-fix — §D Reassign acknowledgement (verbatim), decision 7.** "…their next step
  will be signed by Mike Delgado, **on the same thread**." Requirements B9 say Reassign
  "re-releases the member into that mailbox's provider campaign at their next unsent step";
  they claim nothing about threading, and the spike observed threading only within one
  provider campaign (step 2 references step 1's `Message-ID` in the same campaign). A lead
  started at step ≥2 in a different mailbox's campaign has no prior message there, and an
  empty-subject follow-up with nothing to thread on is unobserved. _Resolution:_ drop "on the
  same thread" from the verbatim; say "as a new email from Mike Delgado". Flag to the
  requirements owner that "start a lead at step N in another provider campaign" belongs in §7's
  verify list (it is not there). Owner attention.
- **F2 · should-fix — SS27 vs Publish PS23 and requirements §4·B facet row.** SS27 offers no
  action ("no person-edit command in V1", matching requirements V1-OUT-76); Publish PS23
  renders "_Fix name_ (person record; Sending's action)" and the requirements' own facet table
  row still says "Fix name (person record)". Sending owns the facet, so PS23 is wrong and the
  requirements row is a rev-4 erratum. _Resolution:_ Publish PS23 → no action, detail "Nothing
  is sent until the name is supplied"; note the erratum against requirements §4·B.
- **F3 · should-fix — §H steps 2 and 4, SS11 (ownership).** The paused alert, the SC19 re-tick
  guidance sentence and the resume refusal are the campaign-sequences slice's shipped Sequence
  card copy; §H writes them as replacements ("replacing the hedged line the campaign-sequences
  slice shipped"). Requirements §5 frames the same change as campaign-sequences' to make
  ("its paused-card sentence may now make the in-flight claim"). _Resolution:_ reword §H/SS11
  as requests of campaign-sequences with the proposed strings; Sending draws nothing on that
  card. Same treatment as §I's request to Triage.
- **F4 · should-fix — §F "Webhook stale > 1 h", §G line 1, decision 8.** A "stale" state
  requires the reconcile to track the last event time and a threshold; requirements V1-OUT-80/
  G7 define only "disabled" (`webhook_disabled`). _Resolution:_ either add "stale" to
  requirements G7 (last event time, one-hour threshold from the observed retry interval) or
  drop the state and keep "connected / disabled" only. Owner attention.
- **F5 · should-fix — §F table.** Missing the requirements' `invalidation_mismatch` row (§4·L:
  operator task; Publish's bounce copy if the pair was written, else "Status unavailable") and
  `serialisation_refused` appears only inside SS4's example. _Resolution:_ add both rows.
- **F6 · nit — §A intro.** `gateOrder` is (`warmedInbox`, `clientReview`, `publishedMembers`);
  `candidatesPublished` is the label string key, not the gate.
- **F7 · nit — §E trip banner (verbatim)** embeds "2.0%" and "0.10%". They are stored settings;
  make them ICU arguments so a migration cannot orphan the copy.
- **F8 · nit — loading states.** The post-launch Launch card, the mailbox sending block and the
  Reassign dialog's mailbox list name no loading state (SS15 covers unavailable only). Name a
  skeleton for each, as Publish PS9/PS11a do.
- **F9 · nit — primitives.** The doc names none; say `dialog` (Reassign, Resume-sends, Stop
  confirm), `alert` (trip banner, SS4), `badge`, `tooltip`/`aria-describedby`, `collapsible`
  (gates disclosure in SS3), `progress` or a list for per-step progress. No new primitive.
- **F10 · nit — §G lines 3–4 and "Deliberately not screens".** The Unmatched-replies count and
  the Needs-an-operator count on Settings are screen additions with no requirement (requirements
  §6 says runbook + operator task). Fine as defaults; add them to the numbered decisions.
- **F11 · nit — SS22** "7-day figures appear on hover/expand" — the accessibility section
  already makes it a real toggle; say "toggle" in SS22 so hover is never the only path.

## 2. Cross-document agreement

- Facet words: SS24–SS38 match Publish PS22–PS25 and PS29–PS31 word for word (queued variants,
  "In sequence · step 2 of 3 · from sarah@", "Replied · in Triage", "Completed · no response",
  "Stopped — Role archived / by Sam · 4 Sep", "already a lead at provider"). One orphan: PS23's
  action (F2). Bounced row is Publish's PS32; Sending draws none. Enrichment strings untouched.
- Filter chip (decision 4): Publish screens rev 2 has no filter; Sending states the fallback
  ("the line stays as text"). Owner attention, low stakes.
- Reassign vs V1-OUT-34: requirements §5 requests the amendment; §D's quiet line cites it
  correctly. Only F1's threading claim overreaches.
- Settings card: §G builds on the shipped card and reuses the shipped `reasons.*` strings in
  §F; the new description string (decision 11) is a truthful boundary change.

## 3. House rules, ownership, testability

- Copy from `en.json`, verbatim marked; colour never alone (amber paused with text; "Halted"
  word + pill); keyboard/focus/landmarks/reduced motion stated for the progress list, the
  dialogs and the disabled-button tooltips. Pass, with F8/F9.
- Ownership: Triage (§I) and Candidates (SS27) are cross-references only. The Sequence-card
  copy edits are the one overreach (F3).
- Testability: every SS state is reachable from `pg` fixtures on provider-campaign rows,
  enrollments (status + reason), the release ledger and the connection row, and is observable
  by text. Weak spots: SS3/SS7/SS10 progress (fixture the intermediate provider-campaign states),
  the trip banner (ledger rows over 50 sends), and "webhook stale" if it survives F4.

## 4. The eleven screen decisions

| #                                                      | Consistent?                                                                                                 | Owner's call or default |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------- |
| 1 Three gate rows                                      | Yes — the tick already refuses `sequence_not_sendable`, so row 2 implies the gate; matches the shipped card | Default                 |
| 2 Pause/Resume on the Sequence card, mirrored as links | Yes (shipped placement)                                                                                     | Default                 |
| 3 Per-mailbox, per-step progress                       | Yes (requirements A2/A5)                                                                                    | Default                 |
| 4 "Members on this mailbox" filter chip                | Asks Publish; fallback stated                                                                               | Owner (low)             |
| 5 Resume-sends on the mailbox card                     | Yes (V1-OUT-84, J4)                                                                                         | Default                 |
| 6 Disabled Resume with reason                          | Yes                                                                                                         | Default                 |
| 7 Reassign acknowledgement naming both people          | Yes except "on the same thread" (F1)                                                                        | Owner                   |
| 8 Webhook-stale threshold one hour                     | No requirement behind it (F4)                                                                               | Owner                   |
| 9 Ramp "day N of 6"                                    | Yes — V1-OUT-73's 10,14,18,22,26,30; S0's "first week" is prose                                             | Default                 |
| 10 Sending block only after launch                     | Yes                                                                                                         | Default                 |
| 11 Settings description string changes                 | Yes                                                                                                         | Default                 |

## Ready for product-owner review: yes, after F1–F3

Decisions worth the owner's attention: decision 7 / F1 (threading claim in the Reassign
acknowledgement, and the missing verify item behind it); decision 8 / F4 (whether "webhook
stale" becomes a requirement); decision 4 (Publish filter chip); F3 (who edits the Sequence
card's paused/resume copy); F2's erratum in requirements §4·B ("Fix name").
