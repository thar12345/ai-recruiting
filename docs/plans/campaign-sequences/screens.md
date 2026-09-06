# Campaign sequences — screens

| Field                    | Value                                                                |
| ------------------------ | -------------------------------------------------------------------- |
| Status                   | `Draft`                                                              |
| Companion to             | [`requirements.md`](./requirements.md)                               |
| Screen                   | V1-SCR-10 — Role Outreach tab, the Sequence card                     |
| Verified repository base | `56e1717`                                                            |
| Last verified            | `2026-09-04`                                                         |
| Rendered mockups         | https://claude.ai/code/artifact/42c932e1-8330-4e21-9f58-d53bf7187230 |

**No new routes.** Everything is the second card on
`/roles/[roleId]/outreach`, plus two dialogs and one drawer. Twenty-five states.
The Launch card needs nothing built.

The wireframe handoff's screen `2i` is stale for this card in three ways — it
shows a per-campaign sending identity, a single inbox, and two launch gates
rather than three. The PRD and the shipped `launch-card.tsx` are authority where
they disagree.

---

## Where the card sits

The Outreach tab is four cards in a fixed order that never changes; only their
states do:

```
Sending setup   ▼ collapsed one-liner / ▲ expanded    (shipped)
Sequence        ▼ collapsed one-liner / ▲ expanded    (this slice)
Members         publish, enrichment, live table       (later slice)
Launch          three gate rows                       (shipped)
```

Setup and Sequence are disclosures. Once a sequence is client-reviewed it
collapses, so a live Role's tab leads with Members.

---

## A · The collapsed card — the line a CPL scans

At thirty roles this line is read far more often than the editor is opened.
Follow the pattern the sending card set: a discriminated union in the view model
decides the one line, so the card and any future register cannot phrase the same
state differently.

**No actions on a collapsed row.** Every row carries a status and nothing else;
expanding is the action. A "Draft it" button on the first row would break that
rhythm and imply drafting is the only way forward when writing it by hand is
equally valid.

| State               | The one line                                           | Status pill       | What it leads to                        |
| ------------------- | ------------------------------------------------------ | ----------------- | --------------------------------------- |
| Not drafted         | No sequence yet                                        | —                 | Expand — draft it, or write it yourself |
| Drafting            | Drafting from Role Brain v2 · Company Brain v1 · JD v1 | Working           | Wait — leave and come back              |
| Draft failed        | Drafting failed — _reason_                             | Failed            | Retry, or fix the cause                 |
| Drafted, unreviewed | 3 steps · day 0, 3, 7 · not client-reviewed            | Needs review      | Read it, then tick after the sync       |
| Reviewed            | 3 steps · reviewed by Sam, 2 Sep                       | ✓ Client reviewed | None — Launch waits on other gates      |
| Live                | 3 steps · live since 4 Sep · v4                        | Live              | None — pause to change                  |
| Paused for editing  | Paused to edit — nothing is sending                    | Paused            | Finish and resume                       |

The last row is the operational trap in P3: it must say _nothing is sending_, not
merely "paused".

---

## B · The expanded card

| Id  | State         | Detail                                                                                                                                                                                                                                   |
| --- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SC1 | No sequence   | Two actions, no empty form: _Draft the sequence_ and _Write it myself_. With auto-draft on Brain approval (P1) a CPL reaches this only after a failed auto-draft, or on a Role predating the feature. The normal first arrival is SC2.   |
| SC2 | Drafting      | The normal first arrival. Progress with the provenance line, editor read-only, and the CPL free to leave the page while it runs.                                                                                                         |
| SC3 | Draft failed  | Six distinct states, matching the set the Role Brain adapter established: configuration missing, provider out of credit, refusal, timeout, invalid output, retries exhausted. Each names what to do next and keeps the manual path open. |
| SC4 | The editor    | Steps on the left, preview on the right, the client-review checkbox beneath. The screen this section exists for.                                                                                                                         |
| SC5 | Launched      | Read-only, with one action: _Pause to edit_.                                                                                                                                                                                             |
| SC6 | Archived Role | Read-only, no actions.                                                                                                                                                                                                                   |

---

## C · Inside the editor

Card header carries, left to right: the title and provenance line, an
unsaved-changes marker, **Redraft all**, **History**, **Save**.

| Id   | Element                                                                                                                                                                                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SC7  | **Step card.** Day offset, subject (step 1 only), rich-text body, remove, redraft. Steps 2 and 3 show the `Re:` subject they inherit as read-only dashed text — visible without being editable, because there is nothing to decide.                                      |
| SC8  | **Add step**, and its disabled state at three with the reason.                                                                                                                                                                                                           |
| SC9  | **Link insert.** The Role's JD URL, when the JD came in as a URL, and the Company's domain, as one-click inserts on the toolbar.                                                                                                                                         |
| SC10 | **Validation refusals**, each naming the step and the offending token. Never a general "invalid sequence".                                                                                                                                                               |
| SC11 | **Unsaved changes** marker, and the leave-page warning.                                                                                                                                                                                                                  |
| SC12 | **Save conflict** — someone else saved while this editor was open. Says so, and does not overwrite.                                                                                                                                                                      |
| SC24 | **Redraft form** (V1-OUT-39) — reached from _Redraft_ on a step or _Redraft all_ in the header. Chips for the common complaints, a free-text field beneath them, and a box for what the CPL wants instead. Names which step it is about. Required before the agent runs. |
| SC25 | **Redraft all** in the card header, so a wholesale rewrite is not assembled one step at a time.                                                                                                                                                                          |

### The five refusals, verbatim

Each names the step and the exact token or link at fault, because at speed a
general error costs a hunt through three emails.

- **Step 2 uses a variable that doesn't exist: `{company}`.** Available:
  `{first_name}`, `{sender_first_name}`, `{sender_title}`, `{role_title}`,
  `{company_name}`.
- **Step 1 has a link that isn't https.** `http://warp.com/product` — links must
  be `https://` or `mailto:`.
- **Step 1 needs a subject.** Only the first email carries one; the follow-ups
  reply on its thread.
- **Step 3 is on day 3, the same as step 2.** Each step goes out at least a day
  after the one before it, and no later than day 14.
- **Sarah Chen saved a change while this was open.** Nothing was overwritten.
  Reload to see their version, then reapply your edits.

  > **Amended 2026-09-04.** This line previously read _"Reload to see her
  > version"_. The name in it is a live Member's, so a fixed gendered pronoun
  > misgenders a real person; the shipped string uses _their_. A second string
  > covers the case this section did not consider, where the conflicting save
  > cannot be attributed to a name at all.

---

## D · The preview

| Id   | Element                                                                                                                                                                                                                              |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| SC13 | **Rendered email**: From line, subject, body with variables resolved and links live, composed closing.                                                                                                                               |
| SC14 | **Mailbox picker.** Because the body is shared, only the From line and the closing differ per mailbox — which tempts a combined strip, but the picker stays because per-sender copy later would make a strip the wrong control (P2). |
| SC15 | **No mailbox yet** — a labelled placeholder sender, so copy is reviewable during warm-up.                                                                                                                                            |
| SC16 | **Showing unsaved copy** marker, so nobody walks a client through something that is not stored.                                                                                                                                      |

The composed closing renders greyed and labelled, because it is composed by
Provena rather than typed — which is also how a CPL who signed off by hand sees
the duplicate immediately.

---

## E · Client review

| Id   | State                                                                                                                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------- |
| SC17 | **Unticked** checkbox with its explanation of what ticking attests.                                                       |
| SC18 | **Ticked**, showing who and when: _Sam Whitfield · 2 Sep, 4:10pm · version 4_.                                            |
| SC19 | **Re-tick confirmation** with the diff against the version the client last saw. One of the two dialogs this section adds. |

The re-tick dialog shows the changed step, an inline diff of the changed lines,
and a line of guidance: _a spelling fix is not usually worth another call; a
changed claim is._

---

## F · Version history

| Id   | State                                                                                                                                                                       |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SC20 | **History list**: number, author, time, origin — agent-drafted, CPL-edited, restored — and which version was reviewed and which launched. The one drawer this section adds. |
| SC21 | **A version, read-only**, reached from the list.                                                                                                                            |
| SC22 | **Restore confirmation**, saying plainly that restoring appends a version and clears the review tick.                                                                       |

Example rows:

```
v5   Sam Whitfield edited      Today, 9:42am · current              View
v4   Sam Whitfield edited      2 Sep · client reviewed              Restore
v3   Agent redrafted step 2    1 Sep · Role Brain v2                Restore
v2   Sam Whitfield edited      1 Sep                                Restore
v1   Agent drafted             31 Aug · Role Brain v2 · Co Brain v1 Restore
```

---

## G · Outside the Sequence card

| Id   | Element                                                                                                                                                                                                                                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| SC23 | **The Launch card's client-review row.** Already built and rendering — `gateOrder` in `launch-card.tsx` is `warmedInbox`, `clientReview`, `publishedMembers`, and the copy for `sequence_version` and `client_review` is already in `en.json`. This slice writes nothing here; it makes an existing row turn green. |

---

## Paused to edit

The one state worth drawing carefully, because it is where a campaign goes dark
without saying so.

- The card border and pill are amber.
- The line reads **Paused to edit — nothing is sending**.
- An alert explains that nothing is sending while paused, and that candidates who
  enter the sequence after you resume receive this version.

  > **Amended 2026-09-04.** This line previously read _"members mid-sequence get
  > their remaining steps from the new version once you resume."_ Whether that
  > holds depends on a sending model nobody has chosen yet: it is true by
  > construction if Provena schedules each send, and unverified if the sequence is
  > pushed to Instantly and scheduled there. The wording above is true under both,
  > so the card never states something Provena may not be able to keep. See
  > `architecture.md` §10.4.

- The primary action is **Save, mark reviewed & resume**, with _Save only_
  beside it. Resume lives here so finishing the edit finishes the job.

Nothing stores a pause reason: a campaign paused with `current_version_id` ahead
of `launched_version_id` _is_ one being edited, so the state is already in the
data.

---

## Deliberately not screens

- **No sequence library, template gallery, or copy-from-another-Role.** A
  Company's second Role drafts from the same Company Brain, so its first draft
  already resembles the first Role's. The reuse is implicit; a duplicate action
  would save less than it costs to build and explain.
- **No per-sender copy.** One body, written so it is true from any seat. If the
  pilot disproves that, variants are an additive migration away.
- **No combined sends-as strip.** Tempting while one body serves every mailbox,
  and wrong the moment a sender has their own words.
- **No throughput projection.** Three steps over fifty published candidates is
  150 sends; at 45 a day that batch clears over days. That arithmetic belongs in
  the editor eventually but cannot be shown honestly before the dispatcher
  exists.
