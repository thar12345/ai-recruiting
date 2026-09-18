# Triage

**Status: requirements, screens, mockups and architecture reviewed with the
product owner 2026-09-16; open questions settled; the cross-document audit
reconciled; `plan.md` drafted; Linear tickets being minted.**
No code, migration or ticket is merged yet; the Linear project and plan exist.

| File                                                   | Purpose                                                                                                                 |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- |
| [`outreach-handoff.md`](./outreach-handoff.md)         | The Sending QA session's handoff: what exists at the Triage boundary and what Triage must decide                        |
| [`understanding.md`](./understanding.md)               | Evidence brief verified against `main` `df7561e1`: live paths, unwritten foundations, gaps, risks                       |
| [`requirements.md`](./requirements.md)                 | Product requirements and end behaviour, decisions T1–T35, amended and new `V1-TRI-*` IDs                                |
| [`screens.md`](./screens.md)                           | Every screen state (TS1–TS59), the seven flows, every control, disabled reason and verbatim string                      |
| [`mockup-audit.md`](./mockup-audit.md)                 | The 52 choices the screens left open, what was drawn for each, and how to change it                                     |
| [`mockups/`](./mockups/README.md)                      | The mockup source: `node build.mjs` rebuilds all 126 artboards from `screens.md`                                        |
| [`architecture.md`](./architecture.md)                 | Systems S1–S10, persistence, commands, workers, migrations 1–3, cross-lane requests X1–X6, phases                       |
| [`plan.md`](./plan.md)                                 | Delivery graph: TRI-01…17 in three phases, SND-T1…T4, gates, validation lanes, traceability                             |
| [`reply-spike-evidence.md`](./reply-spike-evidence.md) | TRI-13's evidence: the owner-run Instantly reply spike, run 2026-09-18; every step passed but the cross-mailbox refusal |

Mockups: [Triage Inbox Mockups](https://claude.ai/artifact/FtCxBMTZw1RdjrpDWL3zCT)
(126 artboards — every TS state, the seven flows, 768/390, dark, 200% text) and
the [Triage Mockup Audit](https://claude.ai/artifact/GiUxFScFaHArPUjftVjXQQ).
Their source lives in [`mockups/`](./mockups/README.md) so a later session can
see how the screens should look, and rebuild them, without that link.

Next: assign TRI-01; SND-T1 is unblocked (PR #473 merged 2026-09-16). The mockup source under
`mockups/` predates the 2026-09-16 audit reconciliation (TS57–TS59, the row
badge order, the badge count of 5, the provider word); rebuild it against
`screens.md` § "Amendments from the audit" before the mockups are cited as
current.
Scope is email only; the LinkedIn / HeyReach lane is deferred to a later
project. The sending QA in PRs #473, #477 and #480 is merged; `02383c49` is the verified base.
