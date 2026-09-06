# Outreach: Publish · Contact Enrichment · Sending

Three plans implement PRD §3.4 "Publishing & sending" end to end: a CPL publishes
CPL-approved candidates into a Role's campaign, each published person gets a
verified personal email, and the sequence goes out through Instantly with replies
coming back. This directory holds the shared evidence and decisions the three
plans were built on; each plan lives in its own directory beside it.

| Plan                                         | Requirements  | Screens         | Architecture                                   |
| -------------------------------------------- | ------------- | --------------- | ---------------------------------------------- |
| [Publish](../publish/)                       | Final (rev 3) | Final (rev 3.1) | Draft rev 3 — reviewer verdict: ready to build |
| [Contact Enrichment](../contact-enrichment/) | Final (rev 3) | Final (rev 3.1) | Draft rev 3 — reviewer verdict: ready to build |
| [Sending](../sending/)                       | Final (rev 4) | Final (rev 3.2) | Draft rev 3 — reviewer verdict: ready to build |

Status: `Draft`. Requirements and screens are signed off by the product owner;
the three architectures are reviewed and buildable but not yet signed off, and no
delivery plan (`plan.md`) or tracking issue exists yet. Verified against `5f00f87`
on 2026-09-06.

## Read these first

- [`decisions.md`](./decisions.md) — every settled product and engineering decision,
  with the rationale. **Authority over `docs/PRD.md` §3.4** until it is folded back in.
- [`arch-alignment.md`](./arch-alignment.md) — the binding cross-project picture: one
  13-migration merge order (pgTAP 36–49), every shared object owned once, the build
  order in waves. The three architectures conform to this.

## Evidence

Dated observations, not timeless facts. Re-verify before relying on them.

- [`instantly-spike-findings.md`](./instantly-spike-findings.md) — what a live spike
  against an operator-owned mailbox established about Instantly on 2026-09-06:
  threading, webhook shape and retries, stop semantics, pacing, in-flight edits, and
  the eight things it could not observe. All spike objects were deleted afterwards.
- [`crust-probe-findings.md`](./crust-probe-findings.md) — the Crust Data account
  probe: the contact-enrichment endpoint is not enabled on the account, the
  per-address `status` field the design depends on does exist, and rate limits are
  per endpoint.
- [`understanding/`](./understanding/) — five briefs describing what the codebase
  actually did before this work started, written against checked code.

## Review record

Each document was reviewed before it was accepted; these are the reports.

- Requirements: [`review-round-1.md`](./review-round-1.md),
  [`review-round-2.md`](./review-round-2.md)
- Screens: [`review-screens-1.md`](./review-screens-1.md),
  [`review-screens-2.md`](./review-screens-2.md), and the mockup audits
  [`mockup-audit.md`](./mockup-audit.md), [`mockup-audit-2.md`](./mockup-audit-2.md),
  which checked the drawn states against the shipped UI and 27 CPL journeys
- Architecture: `arch-review-{publish,enrichment,sending}.md` and their `-2` / `-3`
  rounds — code-accuracy verification plus a principal-engineer critique each

## What is not here

No delivery plan, no PR stack, no tracking issues. Those come next, and the
hosted gates stay outside the code: Crust enabling contact enrichment, the pilot
Instantly order, and an explicit go before the first real send.
