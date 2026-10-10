# Diff review checklist

Run this before the first commit. It follows `AGENTS.md` ("Work and debugging loop" step 6, and "Code review rules"). Use `reviewing-a-diff` for a deeper pass.

## Get the right diff

- Base is `origin/main`, or the predecessor branch of a stack. Run `git diff origin/main...HEAD --stat`, then read it in full.
- Also read `git diff` and `git diff --cached` for work not yet committed, and `git status --short` for untracked files.
- If `origin/main` is missing, ask the user for the base. Do not guess.
- Reason about changed behavior, including failure and concurrency paths, not only changed lines.

## Scope and content

- Every changed file is part of the task. Unrelated or pre-existing work from another contributor is left out.
- No dead code, commented-out code, vague `TODO`, or narration comments.
- No debug output, `.only`, skipped tests, loosened assertions, or longer timeouts to hide a failure.
- No generated output, logs, `.env*` files, or local settings. `/packages/database/src/generated/prisma/` is ignored and must stay out.

## Boundaries and architecture

- No deep import of another package's `src` or generated files. Public `@provena/*` exports only.
- Domain code stays framework-free. Application code owns use cases and ports.
- Pages and Route Handlers stay thin.
- Untrusted input has a runtime schema: forms, routes, CSV, webhooks, provider or AI output, events, environment variables. No `any` or broad cast added to silence the compiler.

## Authorization and data scope

- Company and role data-access scope is enforced on every new read and write.
- Suppression, approval, and state transitions fail closed. No bypass added to make a test pass.
- New tables have grants and RLS, and pgTAP covers them.

## Secrets and personal data

- No secret values, tokens, or real personal data in code, fixtures, tests, logs, commit messages, or the PR body.
- Events and logs carry identifiers, not message bodies, profiles, or transcripts.

## Retries and side effects

- Durable intent is persisted before a provider side effect or Inngest handoff.
- Retry, idempotency, concurrency, and `step.*` boundaries are explicit.
- No provider network call inside a database transaction.
- No durable state in module memory, `/tmp`, or an in-process queue.

## Database changes

- Created with `pnpm db:migration:new`. DDL only in `supabase/migrations/`. No Prisma Migrate or `db push`.
- The new migration file is tracked, not left untracked.
- Product tables in `app`, protected functions in `private`.
- Schema revision, compatibility, backup classification (`scripts/backup/classification.ts`), and Prisma projection (`packages/database/prisma/schema.prisma`) are updated when the change needs them.

## UI and accessibility

- Semantic colour utilities and registered `type-*` roles only. No literal colours, palette utilities, or ad hoc sizes.
- User-visible and accessibility copy comes from `apps/web/messages/en.json`.
- Keyboard operation, focus visibility, labels, landmarks, contrast, responsive layout, reduced motion, and loading, empty, and error states are present.
- Meaning is not carried by colour alone.

## Tests and evidence

- Behavior and failure paths have tests at the right layer. A bug fix has a regression test where practical.
- Validation evidence exists for this diff (see `validating-a-change`). Do not run checks from this skill.
- Relevant documentation is updated when behavior or contracts changed.

## Result

Report each finding with file and line, the triggering scenario, impact, and severity. If no material finding remains, say so and name any validation gap. Fix defects before committing, or tell the user what remains.
