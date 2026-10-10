# Stacking and concurrency

Use this file when a plan has more than one pull request, more than one
contributor, or any shared local resource. The rules come from `AGENTS.md`
(sections "Git, commits, and pull requests" and "Validation contract") and
`.github/ISSUE_TEMPLATE/agent-task.yml` (the "Planning and concurrency" field).
`AGENTS.md` wins if this file ever disagrees with it.

## Contents

- When to split into slices
- Stack rules
- Shared files and generated artifacts
- Fixed ports and local services
- Docker and database state
- Preconditions for each suite
- Handoff contract

## When to split into slices

- Split by independently coherent outcome, not by layer. A slice includes its
  own tests and documentation (`AGENTS.md`, "Implement product capabilities as
  coherent vertical slices").
- Do not split one invariant across schema, service and UI pull requests when an
  intermediate state would be unsafe or impossible to review.
- A verification-only slice is valid when evidence shows the behavior exists.
- A dropped database function cannot merge before the web code that calls it is
  gone. Record that edge as a dependency, not as a hope.

## Stack rules

`AGENTS.md` ("Keep PRs independently coherent and reviewable") requires:

- Target each pull request at its immediate predecessor.
- Document the dependency in the PR template's Stack section
  (`.github/PULL_REQUEST_TEMPLATE.md`: Base, Plan, Depends on, Follow-ups).
- Keep every layer green.

The plan adds these:

- Give each slice a stable ID (P1, P2) and record its exact base branch or PR
  and full base SHA. The plan-level verified base dates the evidence. It is not
  every slice's branch point.
- Each slice has exactly one Git base. Other prerequisites go under "Depends on".
  Name an owner for any fan-in.
- Rebase and re-verify the evidence when a base changes materially.
- Parallel slices need disjoint contracts or one named integration owner.
- Commit messages follow `.github/COMMIT_MESSAGE_TEMPLATE.md`. Add the ticket as
  a `Refs: PRO-nnn` footer.
- Planning does not authorize commit, push, PR creation or merge. Do only what
  the task asks (`AGENTS.md`, "Implementation authority does not imply
  permission").

## Shared files and generated artifacts

Name the owner and the rule for every row that applies:

| Resource                                              | Rule                                                                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `supabase/migrations/`                                | One slice per migration. Reserve the timestamp in the plan. A later slice rebases and re-picks a later value. |
| Schema head and runtime floor copies                  | Only the slice that carries a migration moves them. See `raising-the-schema-floor`.                           |
| `pnpm-lock.yaml`                                      | Serialize slices that add dependencies.                                                                       |
| `apps/web/messages/en.json`                           | Parallel slices may edit disjoint key groups. Whoever merges second rebases.                                  |
| Package `exports`, `dependency-cruiser.config.mjs`    | One owner per change. See `changing-package-boundaries`.                                                      |
| `.github/workflows/`                                  | One owner. Changes alter every other slice's CI.                                                              |
| `AGENTS.md`, `README.md` and other cross-cutting docs | Assign one slice to rewrite each paragraph. Other slices touch only their own lines.                          |
| Generated files (Prisma client, catalogues)           | Regenerate in the owning slice. Never hand-edit generated notices.                                            |

## Fixed ports and local services

These are fixed, so two stacks cannot run at once on one machine:

| Port          | Service                        | Evidence                                      |
| ------------- | ------------------------------ | --------------------------------------------- |
| 3000          | Web app                        | `APP_ORIGIN` in `.env.example`                |
| 3001          | Workflows app                  | `WORKFLOWS_ORIGIN` in `.env.example`          |
| 8288          | Inngest dev server             | `INNGEST_BASE_URL` in `.env.example`          |
| 54321 - 54324 | Supabase API, DB, Studio, mail | `supabase/config.toml` (shadow DB uses 54320) |

Rules:

- `AGENTS.md` says the local Supabase, web, workflow and Inngest services use
  fixed ports and shared Docker state. Serialize destructive database or
  server-backed tests when agents share a checkout.
- Stop only processes you started.
- Use the repository scripts to start and stop services. Never start `dockerd`
  by hand or touch container marker files (`AGENTS.md`, cloud session notes).
- In a cloud session without Docker, the plan must say that database and browser
  validation moves to GitHub CI, and name which workflow (`ci.yml`,
  `database.yml`).

## Docker and database state

- `pnpm check:database:core` and `pnpm check:foundation` reset local Supabase
  data. A slice that runs them blocks every other local database user.
- `pnpm db:reset` is not an equivalent reset. It does not provision the local
  web and worker logins. `pnpm local:setup` does. `pnpm local:health` detects
  the gap.
- Never use a hosted database to make a local reset pass. Hosted commands need
  explicit approval and target verification (`AGENTS.md`, "Security and
  authority").

## Preconditions for each suite

Put the right precondition in the slice's validation list:

- `pnpm test:integration` refuses a database with any active Member. Run
  `pnpm local:setup` immediately before it.
- `pnpm test:e2e` needs `pnpm local:setup` first. Run `pnpm db:test` before it
  as well, or reset between them, because browser fixtures leave rows that
  pgTAP reads as unexpected state.
- `pnpm backup:recovery:smoke` clears the local web and worker logins. Run
  `pnpm local:setup` again before `pnpm test:e2e`.
- Run the recovery smoke before the integration and browser suites, or reset
  after it.

For which lane covers which change, hand off to `validating-a-change`.

## Handoff contract

State in the plan what each slice reports before the next one starts:

- The final signatures, types or contracts the next slice imports.
- The merge commit or head SHA the next slice branches from.
- Exact validation commands and results, and what was not run.
- Who resolves shared-file conflicts.
- That local processes and disposable state were stopped.
