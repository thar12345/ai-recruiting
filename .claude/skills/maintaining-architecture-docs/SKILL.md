---
name: maintaining-architecture-docs
description: Decides whether a change alters the architecture and, if it does, updates exactly the affected pages in docs/architecture in house style. Use when a change adds an AI capability, provider, integration, Inngest function or cron, table, state machine, gate, deployable or data flow, or when asked whether docs need an update.
argument-hint: "[what changed: a sentence, a PR number, or a branch]"
---

# Maintaining architecture docs

Change to classify: `$ARGUMENTS`. If it is empty, use the changed files below.

- Changed files: !`(git diff --name-only origin/main...HEAD; git status --short) 2>/dev/null || true`
- Current docs: !`ls docs/architecture 2>/dev/null || true`

## Scope rule

- `docs/architecture` holds only how the systems work: where data comes from, what state and invariants exist.
- It never holds plans, runbooks, tickets, status, evidence, design history, or agent- or user-generated content.
- It changes only when a change alters the architecture. Procedures live in skills, not here.

## Decide first

Read the diff and `$ARGUMENTS`. Read the code that changed, not the PR description. Then classify.

Update the docs when the change adds or alters:

- an AI tool or capability
- a data provider or integration
- a subsystem or background job
- a table or state machine
- a data flow
- a security or authority boundary
- a deployable or environment class

Do not update the docs for:

- a bug fix
- copy or colour changes
- a refactor that keeps behaviour
- a test-only change
- a new prompt version with the same output schema
- a dependency bump
- a CI tweak

Answer with exactly one of these lines, before touching any file:

- `No documentation change: <one-line reason>`
- `Documentation change needed: <docs and sections>`
- `Unclear: <the one question whose answer decides it>`

Read `references/decision-criteria.md` for the full lists, the edge cases and what to do on "Unclear".

### Worked examples

| Change                                 | Verdict                                                                                                        |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| New Crust endpoint that sourcing calls | Documentation change needed: `providers-and-integrations.md` provider table, `sourcing.md` data sources        |
| New Inngest cron                       | Documentation change needed: `background-functions.md` group table, the owning subsystem doc's functions table |
| Button colour change                   | No documentation change: copy and colour changes do not alter the architecture                                 |

## Update procedure

Run this only after the verdict is "needed".

1. Read `references/change-to-doc-map.md` to find the doc and section for the kind of change. Check the headings against the real file, because the map can lag.
2. Read each affected doc in full.
3. Read the code that changed. Cite only what the code shows.
4. Edit the smallest set of sections. Update tables in place.
5. When a subsystem appears or disappears, add or remove its row in the "where things live" table in `README.md` under docs/architecture.
6. Keep cross-links valid. Check that each linked file and heading exists.
7. Record a gap under "Known gaps" only when the code shows one.
8. Never add dates, status, ticket narration, plans or procedures.
9. Read `references/style-guide.md` before writing. Read `references/doc-template.md` when creating a new doc.
10. Run `pnpm exec prettier --write docs/architecture`, then `pnpm exec prettier --check docs/architecture`.
11. Verify every path you cite exists with `ls` or `git ls-files`.
12. Report what changed and why in two lines, then the verdict line and the files changed.

## Style rules

- Present tense. Short sentences. No fluff.
- One repository path per sentence, in backticks.
- Tables for inventories. Lists for flows.
- No em-dashes. No dates, counts that change or time-sensitive words.
- Name hosted or secret things by name only. Never write a value, identifier or URL for them.
- Drop a claim you did not verify in code.
- Keep a doc between 80 and 250 lines. Split a doc before it passes about 250 lines and link both halves from `README.md`.

## Hand-offs

- The doc edit rides in the same PR as the code. Hand off to `finishing-a-change` to stage and commit it.
- Layer skills own the code side of the change: `adding-a-feature-slice`, `adding-a-provider-adapter`, `adding-an-inngest-function`, `adding-a-migration`.
- `shipping-a-prompt-version` governs prompt rows. A new version normally needs no doc change. It does when the output schema or the capability set changes.

## References

- Read `references/decision-criteria.md` when the verdict is not obvious.
- Read `references/change-to-doc-map.md` to find the doc and section for a kind of change.
- Read `references/style-guide.md` before writing.
- Read `references/doc-template.md` when creating a new doc.
