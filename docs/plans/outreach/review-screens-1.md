# Screens review — round 1 (Publish, Contact Enrichment)

Reviewed `docs/plans/publish/screens.md` and `docs/plans/contact-enrichment/screens.md` against
the Final rev-3 requirements, `docs/plans/outreach/decisions.md` (D1 revised, P1–P12, E1–E15),
`docs/plans/campaign-sequences/screens.md` as the precedent, and platform-conventions §6.
Shipped facts checked in code: `launch-card.tsx` `gateOrder` and its `publishedMembers` copy;
the Settings connection strings in `en.json` (statuses, reasons, "Status unavailable");
`sequence-history-sheet.tsx` exists; the suppression reason map in `en.json` has no `complaint`.

## Summary

- **Blockers: 0. Should-fix: 6** (Publish 4, Enrichment 2). **Nits: 7.**
- Both docs honour every decision checked: no Clay/threshold/vendor copy anywhere; bounced row
  verbatim and never in the automatic export; no address entry; the review-needed refusal is
  verbatim identical to requirements V1-OUT-40/C2; 15 minutes as the stored value; CSV v1
  columns exactly P6; PS39 leaves the gate's count to requirements (email_eligible only).
- Where the two docs meet, the `blocked` strings, queued/enrolled/completed facet strings, the
  bounced row and the Settings/account-stop pairing all agree. Two seams do not: the status
  word for a failed enrichment ("Enrichment failed" in both requirements and Enrichment
  screens; "Could not check" in Publish screens), and where the LinkedIn-only reason renders.
- Neither doc carries a numbered "screen decisions" section; §5 lists the defaults each author
  took implicitly.
- Ready for product-owner review: **Enrichment yes; Publish after the four edits in §6.**

## 1. Coverage — requirements with a visible consequence

Publish: V1-OUT-16, 18, 19, 40 (PS3 verbatim), 41, 43, 45, 46, 47, 48, 49 (PS39), 50, 52, 53,
54, D14–D18, E1–E10, F1–F5, G3 all have a state. Missing: the **no-campaign** state (A3,
V1-OUT-40 "With no campaign yet, the control says a sequence must be drafted or written first")
— §A has no header row for it and the dialog cannot open (F1). Loading/error inside the
Publish dialog itself is absent (F3).

Enrichment: V1-OUT-58, 61, 66, 68, 69, B9/K6 (E7/E13), G2–G3, K5, §4·L all have a state or
string. Nothing missing.

## 2. Findings

### Publish (`docs/plans/publish/screens.md`)

- **F1 · should-fix — §A table, §B.** No state for a Role whose campaign does not exist yet
  (requirements A3; refusal `campaign_not_found`). The dialog refusal list carries "Draft or
  write the sequence first", but B10's pattern is a disabled control with the sentence, and
  the header line has no row. _Add_ header state "No sequence yet · draft or write it first",
  pill —, _Publish candidates_ disabled with that tooltip. Owner: Publish screens.
- **F2 · should-fix — PS20, PS16, §A "Batch failed".** Status word **"Could not check"** and
  reason words _rate limited / out of credits / not entitled_. Requirements D3/D4 and
  Enrichment screens §C fix the word as **"Enrichment failed · {line}"** with Enrichment's
  verbatim lines ("Crust Data is rate limiting — will retry", "The Crust Data account has no
  credits left", "Contact enrichment isn't enabled on the account"). "Couldn't check — retry"
  is reserved for the `ambiguous` code (E6). _Edit_ PS20 to "Enrichment failed · {Enrichment
  line}"; PS16/§A count to "{n} failed — {reason}". Owner: Publish screens.
- **F3 · should-fix — PS11.** The Publish dialog has no loading state and no failure state for
  the Ready-pool read (a protected read that can return `unavailable`). House rule: loading,
  empty and error present. _Add_ a skeleton list and "The Ready pool could not be loaded —
  nothing was published" with the dialog's close as the only action. Owner: Publish screens.
- **F4 · should-fix — §A "Enriched, pre-launch" pill "Ready to launch"; "Export needed".**
  The Members card cannot know the other three gates; "Ready to launch" over an unwarmed
  mailbox is a false claim on the wrong card (requirements G5: Launch keeps every gate). _Edit_
  to a members-only word — "Enriched" — and let the Launch card say ready. Owner: Publish
  screens; owner attention (§5).
- **F5 · nit — PS26.** "LinkedIn-only · no verified email" reverses requirements D6 and
  Enrichment §C ("No verified email · LinkedIn-only"). Use the requirements' order.
- **F6 · nit — §D intro "Paginated at fifty".** Requirements D17 say "virtualised or paginated
  past 100 members". Stricter is fine; say it is a choice or align to 100.
- **F7 · nit — §B Batches/Exports disclosures.** Requirements V1-OUT-50 give the batch list
  "its own unavailable state"; the screens say only that a failing list "does not blank the
  table". Name the copy ("Batches could not be loaded", with retry).
- **F8 · nit — PS15.** State what a slow confirm shows (button working state, list locked,
  `aria-busy`) so the mid-request lock is assertable in e2e.

### Contact Enrichment (`docs/plans/contact-enrichment/screens.md`)

- **F9 · should-fix — §D "The bounced member" (ownership).** Specifies a new line in the
  Candidates drawer's contact section, on a tab that "belongs to no engineer" and that both
  requirements docs cross-reference only. It also strains requirements F7, which places the
  one-row address display on the Members card, not the drawer. _Edit_ §D to "a string this
  slice supplies for the drawer owner: `{address} · invalid since {date} · bounced`", and ask
  whether F7 should say "drawer" (owner attention, §5). Owner: Enrichment screens.
- **F10 · should-fix — SE3 body and §C.** SE3 promises "every member will show 'Couldn't
  check' until it is [enabled]"; §C maps `provider_not_entitled` to "Contact enrichment isn't
  enabled on the account" under Publish's "Enrichment failed" word, and reserves "Couldn't
  check — retry" for `ambiguous`. _Edit_ SE3 to the §C line. Also drop "The real state as of
  2026-09-06" — a screens doc should not embed a dated environment fact (it lives in the
  requirements §7 and the probe findings). Owner: Enrichment screens.
- **F11 · nit — SE5 vs requirements V1-OUT-66** ("the Settings card reads 'Not configured'").
  The shipped Instantly card renders `disconnected` + reason as SE5 does; SE5 is the better
  precedent — amend V1-OUT-66's sentence when it is next touched.
- **F12 · nit — SE3.** Requirements K4 should name `provider_not_entitled` as a code the
  probe can write, since discovery (H2) is what sees the endpoint disabled.
- **F13 · nit — §C LinkedIn-only lines.** §C says "Publish's row and the Candidates drawer
  render it", but Publish PS26 renders no reason in the row (requirements D2 sends the reason
  to the drawer; D6's row copy has none). Either Publish adds the reason to its Detail column
  (recommended — the column exists and the line is one word) or §C says "drawer". Owner:
  Publish screens to decide; owner attention (§5).

## 3. House rules (platform-conventions §6)

- Copy: both docs say every string lands in `en.json`; intent marked; verbatim marked. Pass.
- Colour: "word and a pill, never colour alone" in both; SE4's red is reinforced by pill text
  and reason. Pass.
- Keyboard/focus/landmarks/motion: Publish names section/table/dialog focus trap/return
  focus/`aria-checked="mixed"`/polite live region/`role="alert"`/stable sort under refresh/
  reduced-motion swap/narrow-width stacking. Enrichment names `<dl>`, live region, plain-text
  "invalid since" instead of strike-through. Pass.
- Loading/empty/error: Publish PS1–PS3, PS9, PS10, PS38 present; missing inside the dialog
  (F3) and for the two disclosures (F7). Enrichment SE1, SE6, SE10 present. Pass with F3/F7.
- Primitives: Publish names dialog, sheet ("the History sheet's pattern" —
  `sequence-history-sheet.tsx` exists), table, checkbox, disclosures; Enrichment reuses the
  Settings card shape and the existing connection status/reason strings verbatim (verified in
  `en.json`). Pass. Nit: Publish should name badge/collapsible/skeleton/alert explicitly as the
  campaign-sequences doc does not, so the plan cannot introduce a new primitive by accident.

## 4. Ownership

Publish: PS40 and the bounced caption are cross-references only. Pass. Enrichment: §D is the
one overreach (F9). Triage appears only as "Replied · in Triage". Pass.

## 5. Defaulted screen decisions (no numbered section exists in either doc)

| #   | Default the author took                                                        | Consistent?                                                                           | Owner needs to see?                        |
| --- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| P-1 | Members is not a disclosure; body always open once published                   | Yes (differs from Sequence/Setup by design)                                           | Yes — breaks the tab's rhythm deliberately |
| P-2 | Card header carries actions (_Publish more_, _Export n_)                       | Yes; contradicts the precedent's "no actions on a collapsed row" with a stated reason | Yes                                        |
| P-3 | Ready pool is a dialog, never an inline table                                  | Yes (requirements B6)                                                                 | No                                         |
| P-4 | Export is a side sheet on the History-sheet pattern                            | Yes                                                                                   | No                                         |
| P-5 | Batches and Exports as collapsed disclosures under the table                   | Yes (H4)                                                                              | No                                         |
| P-6 | Pagination at 50; pill words "Ready to launch" / "Export needed" / "Attention" | Pagination fine; "Ready to launch" no (F4)                                            | Yes (F4)                                   |
| P-7 | LinkedIn-only reason not shown in the row                                      | Ambiguous vs Enrichment §C (F13)                                                      | Yes                                        |
| E-1 | Crust card is the Instantly card's shape and reuses its status/reason strings  | Yes                                                                                   | No                                         |
| E-2 | Figures stay readable while the connection is degraded/disconnected            | Yes (G4)                                                                              | No                                         |
| E-3 | "Endpoint disabled" is a distinct Degraded state written by the probe          | Yes in spirit (F12)                                                                   | No                                         |
| E-4 | The dead address is shown once, in the drawer                                  | Ownership and F7 (F9)                                                                 | Yes                                        |

## 6. Testability

Every Publish state PS1–PS40 and Enrichment SE1–SE10 is reachable from a `pg` fixture
(memberships by status, `blocked_reason`, `export_rows`, `enrichment_attempts` codes, a
`provider_connections` row, `published_at` older than the 15-minute policy) and observable by
text, so each is assertable in an e2e spec with axe. Two are weak: PS15's mid-request lock
(F8) and SE7's locked cohort, which needs a 100-attempt fixture — acceptable, name it in the
plan.

## Ready for product-owner review

- **Publish: no** — F1 (no-campaign state), F2 ("Enrichment failed" word and Enrichment's
  lines), F3 (dialog loading/error), F4 ("Ready to launch" pill). Nits F5–F8 ride along.
- **Contact Enrichment: yes** — F9 (reframe §D as a supplied string) and F10 (SE3 line, drop
  the dated sentence) are editorial and can land with the owner's read.
- Owner's attention: P-1, P-2, P-6/F4, P-7/F13, E-4/F9, and whether requirements F7 should
  read "drawer" once E-4 is settled.
