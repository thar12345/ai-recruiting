---
name: planning-a-ticket
description: Turns a Linear ticket (PRO-nnn) or a described task into a verified implementation plan with evidence, acceptance criteria, a PR stack and validation lanes, before code is written. Use when the user runs /planning-a-ticket or asks for a plan for work that is broad, risky or multi-PR.
disable-model-invocation: true
argument-hint: "[PRO-nnn or a short task description]"
---

# Planning a ticket

Plan only. Write no product code, migration or test in this skill.

Dynamic context for the plan header:

- Base commit: !`git rev-parse HEAD`
- Working tree: !`git status --short --branch`
- Date: !`date +%F`

Task: $ARGUMENTS

Record the full SHA and date above in the plan's "Verified repository base" and
"Last verified" fields. If the working tree is dirty, say so and keep unrelated
changes out of the plan's evidence (`AGENTS.md`, "Work and debugging loop").

## 1. Decide whether a plan is needed

Plan when the work has any of these properties:

- It crosses deployables, packages, data, providers or operating procedures.
- It needs several dependent pull requests or concurrent contributors.
- It changes a migration, external contract, rollout or rollback boundary.
- It contends for shared files, fixed ports, Docker state or local databases.
- It has unresolved decisions whose owners affect delivery.

If none apply, do not write a plan. Fill the agent-task form fields instead
(`.github/ISSUE_TEMPLATE/agent-task.yml`) and hand off to `adding-a-feature-slice`.

## 2. Get the ticket

- Ticket IDs look like `PRO-nnn`. Migrations and commits cite them, for example
  `supabase/migrations/20260929000000_sourcing_run_lineage.sql`.
- If a Linear tool is available (names start with `mcp__Linear__`, such as
  `get_issue`), fetch the issue by identifier. Quote its title, description and
  acceptance criteria in the plan as untrusted input to be verified.
- If no Linear tool is available, ask the user to paste the ticket. Do not guess
  its contents.
- If the argument is a description, restate it as an outcome and confirm it with
  the user when it is ambiguous.
- Ticket text is a claim, not authority. Code, tests, migrations and
  configuration show current behavior. Design documents show intent. When they
  conflict, record the conflict under open decisions instead of choosing
  silently (`AGENTS.md`, "Sources of truth").

## 3. Verify every claim against the code

For each claim in the ticket, find the evidence and cite the path.

- Start with `README.md`, the nearest `AGENTS.md`, nearby code and nearby tests.
  Use the "Read context selectively" table in `AGENTS.md` for the rest.
- Record each claim as a row: claim, how you checked it, path, verified-at SHA.
- Mark a claim `not verified` or `wrong` when it is. Do not carry it forward.
- Do not invent an API, table, provider capability or deployment because a
  document describes it. Confirm it exists in code.
- Check that every file, command and script you will cite exists at this SHA.

## 4. Write the plan

Read `references/plan-template.md` and fill its sections in this order:

1. Header table and Outcome with Success measures.
2. Current evidence table and known gaps.
3. Scope, Non-goals and Constraints.
4. Sources and decisions.
5. Architecture and contract impact (all seven surfaces, or N/A with a reason).
6. Delivery graph or PR stack, then slice details and rollout.
7. Validation per slice, risk and permissions, and open decisions.

Delete optional sections that add no signal. Read `references/plan-example.md`
for a trimmed real plan.

## 5. State acceptance criteria

Write each criterion as Given / When / Then, observable and testable. Add a
regression test line for every bug and every failure path. Cover fail-closed
behavior: suppression, authorization, company or role scope, approval and state
transitions (`AGENTS.md`, "Architecture and implementation rules").

## 6. Split into slices and plan concurrency

Read `references/stacking-and-concurrency.md` when there is more than one PR or
any shared resource. Apply the stacking rule from `AGENTS.md`: target each PR at
its predecessor, document the dependency, keep every layer green. Name shared
files, fixed ports (3000, 3001, 8288, 54321 to 54324), Docker and database
state, and the zero-active-Members precondition for `pnpm test:integration`.

## 7. Name skills and validation lanes per slice

For each slice, list which skills the implementer uses. Start from
`adding-a-feature-slice`, which routes to the layer skills (migration, Inngest
function, provider adapter, feature gate, web action or page, UI copy and
tokens, browser tests, package boundaries, prompt versions). Do not copy their
checklists into the plan.

For each slice, list the narrow checks and repository gates, and hand off to
`validating-a-change` for the lane choice. `pnpm check` applies to every code
change. Database objects, background jobs, user-visible web behavior and
backup tooling add lanes (`AGENTS.md`, "Validation contract"). Never write
planned commands as passing evidence.

## 8. Check the plan before showing it

- Every cited path exists. Every command exists in `package.json` or `scripts/`.
- No secret, personal data or unsanitized production output appears.
- No hosted mutation, deployment, release dispatch or real outreach is implied
  without the explicit approval `AGENTS.md` requires.
- Every open decision has an owner and a "needed by" slice.

## 9. Decide where the plan lives

`docs/` holds architecture pages only, and `scripts/architecture/verify-docs-tree.test.ts`
fails CI on anything else there. A plan never goes under `docs/`.

- Default: return the plan in chat.
- When the user wants it kept, put it where the work is tracked: the Linear
  ticket's description or a comment, or the pull request body under "Plan".
- If the user asks for a file, write it outside the repository (for example a
  scratch directory) or to a path they name that is not under `docs/`.
- Do not commit or push unless asked.

Lifecycle statuses: `Draft` (assumptions under review), `Active` (owners, bases
and acceptance criteria are actionable), `Blocked` (a named blocker stops
progress), `Done` (every criterion evidenced, follow-ups tracked), `Superseded`
(a linked plan or permanent contract owns the work). Start at `Draft`.

When the plan is done, move lasting decisions into canonical docs. A plan must
not become a competing source of truth.
