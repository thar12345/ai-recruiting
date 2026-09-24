# Triage

**Status: built. TRI-01…TRI-16 and the four Sending tickets are merged to
`main` (PRs #484–#508 and #515, 2026-09-17/18): three migrations, four workers,
the gated Triage tab with all four decisions, Unmatched linking, Submit-and-hold,
and reply drafting and sending.**
TRI-13 closed on 2026-09-18 when run C ran its cross-mailbox step from a second
connected mailbox; the provider accepted the reply rather than refusing it, so
Provena's own derivation of the mailbox from the thread is the only guard. The local TRI-17 ambiguous-send drill passed on September 22: one real POST,
automatic history settlement and unchanged Sending state. Its
[local acceptance record](../local-instantly-acceptance.md) also tracks unfinished
Sending and automatic-drafting checks. Staging TRI-17 and the staging gate
records on TRI-07, TRI-12 and TRI-17 remain open. All three Triage gates remain
default-off; the locally enabled gates do not establish hosted readiness.
`plan.md` § Open items carries the four
follow-ups the merge left behind.

| File                                                   | Purpose                                                                                                                                                              |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`outreach-handoff.md`](./outreach-handoff.md)         | The Sending QA session's handoff: what exists at the Triage boundary and what Triage must decide                                                                     |
| [`understanding.md`](./understanding.md)               | Evidence brief verified against `main` `df7561e1`: live paths, unwritten foundations, gaps, risks                                                                    |
| [`requirements.md`](./requirements.md)                 | Product requirements and end behaviour, decisions T1–T35, amended and new `V1-TRI-*` IDs                                                                             |
| [`screens.md`](./screens.md)                           | Every screen state (TS1–TS59), the seven flows, every control, disabled reason and verbatim string                                                                   |
| [`mockup-audit.md`](./mockup-audit.md)                 | The 52 choices the screens left open, what was drawn for each, and how to change it                                                                                  |
| [`mockups/`](./mockups/README.md)                      | The mockup source: `node build.mjs` rebuilds all 126 artboards from `screens.md`                                                                                     |
| [`architecture.md`](./architecture.md)                 | Systems S1–S10, persistence, commands, workers, migrations 1–3, cross-lane requests X1–X7, phases; revisions 3–7 record what the build changed                       |
| [`plan.md`](./plan.md)                                 | Delivery graph TRI-01…17 and SND-T1…T4, what each ticket shipped, the gates, and the open items left after the merge                                                 |
| [`reply-spike-evidence.md`](./reply-spike-evidence.md) | TRI-13's evidence: the owner-run Instantly reply spike, run three times on 2026-09-18; every step exercised, and the cross-mailbox step accepted rather than refused |

Mockups: [Triage Inbox Mockups](https://claude.ai/artifact/FtCxBMTZw1RdjrpDWL3zCT)
(126 artboards — every TS state, the seven flows, 768/390, dark, 200% text) and
the [Triage Mockup Audit](https://claude.ai/artifact/GiUxFScFaHArPUjftVjXQQ).
Their source lives in [`mockups/`](./mockups/README.md) so a later session can
see how the screens should look, and rebuild them, without that link.

Read these as the design record behind shipped code, not as a forward plan.
`requirements.md` and `screens.md` remain the contract the tab is accepted
against; where the build narrowed one, the narrowing is in place there and its
reason is an architecture revision. `understanding.md` and
`outreach-handoff.md` describe the pre-build starting position and are
historical.

The mockup source under `mockups/` predates the 2026-09-16 audit reconciliation
(TS57–TS59, the row badge order, the badge count of 5, the provider word);
rebuild it against `screens.md` § "Amendments from the audit" before the
mockups are cited as current.

Scope is email only; the LinkedIn / HeyReach lane is deferred to a later
project, starting from `requirements.md` §V1-TRI-16–21.
