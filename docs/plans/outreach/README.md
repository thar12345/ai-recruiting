# Outreach: Publish · Contact Enrichment · Sending

**Status: implementation in progress, 2026-09-06 (Toronto).**
The owner authorized autonomous implementation, parallel project work and merges
after exact-head CI and Database checks. The planning baseline is merged (PR298),
and the first Publish contract ticket is merged (PR300). The
[implementation checkpoint](./implementation-state.json) records current
branches, commits, leases and validation; [execution-state.md](./execution-state.md)
retains the planning handoff and links to that live checkpoint.

| Project            | Accepted product / architecture                   | Implementation plan                      | Linear                                                                                                          |
| ------------------ | ------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Publish            | Requirements rev 3; screens 3.1; architecture 4   | [plan.md](../publish/plan.md)            | [Outreach — Publish](https://linear.app/provena-os/project/outreach-publish-2588053c8959)                       |
| Contact Enrichment | Requirements rev 3; screens 3.1; architecture 4   | [plan.md](../contact-enrichment/plan.md) | [Outreach — Contact Enrichment](https://linear.app/provena-os/project/outreach-contact-enrichment-8956c804177b) |
| Sending            | Requirements rev 4; screens 3.2; architecture 4.1 | [plan.md](../sending/plan.md)            | [Outreach — Sending](https://linear.app/provena-os/project/outreach-sending-524fd0686679)                       |

Each project owns `requirements.md`, `screens.md`, `architecture.md` and `plan.md`.
Product signoff remains final with the dated clarifications. No product code,
provider activation or real-send permission is implied by planning acceptance.
The [root README](../../../README.md) establishes what actually runs today.

## Start or resume work

1. Read [settled decisions](./decisions.md), authoritative over stale PRD §3.4.
2. Read [alignment revision 3.2](./arch-alignment.md): thirteen logical migrations,
   unique pgTAP **37–50**, shared ownership and four waves. Main now owns suite 36;
   this numbering reconciliation preserves migration order and product decisions.
3. Read [execution-plan.md](./execution-plan.md) for parallel work, shared resource
   leases, integration gates and release boundaries, then the selected project plan.
4. Use [ticket-manifest.json](./ticket-manifest.json) for the checked dependency
   graph and [linear-map.json](./linear-map.json) for durable IDs/links.
5. Maintain [execution-state.md](./execution-state.md) with actual branch/PR/SHAs,
   leases, tests and next work. [qa-runbook.md](./qa-runbook.md) owns full-stack
   automated/browser/computer-use acceptance and the final human CPL walkthrough.

There are 44 project phases, one focused prerequisite in Campaign/Sequences
(SEQ-DIFF), and a separate Crust live-proof gate. The existing infrastructure
pilot order PRO-32 is reused. Triage classification/tab, production candidate
creation and future Candidates drawer remain separately owned work. Sending
captures replies, confirms stops and persists pending Triage handoffs.

## Evidence and unresolved external gates

[Architecture due diligence](./architecture-due-diligence.md) preserves the
historical adversarial review and its evidence limits; its earlier unsigned
status/SHA/test allocation is not the current execution status.
[Instantly spike findings](./instantly-spike-findings.md) and [Crust probe
findings](./crust-probe-findings.md) are dated observations, not timeless provider
facts. [Understanding briefs](./understanding/) explain the earlier code baseline.

Crust endpoint/field entitlement and approved live proof remain unavailable.
Instantly cap/window/reset/reopening, exact historical attribution and complaint
capability require explicit evidence before activation. The pilot order and the
first real send require their separate release authority. Local fake-backed
implementation/QA proceeds while those gates remain open; it does not certify
provider behavior or an absent Triage consumer.

## Historical reviews

- Requirements: [round 1](./review-round-1.md), [round 2](./review-round-2.md).
- Screens: [round 1](./review-screens-1.md), [round 2](./review-screens-2.md),
  [mockup audit 1](./mockup-audit.md), [mockup audit 2](./mockup-audit-2.md).
- Architecture: the existing `arch-review-{publish,enrichment,sending}.md`
  reports and their `-2`/`-3` rounds remain historical, unchanged evidence.

The visual guide published earlier is a historical architecture snapshot; use
these repository plans and current Linear records for implementation scheduling.
