# Agent prompts

Fill the angle-bracket fields and send each prompt as the agent's whole task. The agents have no conversation history, so every fact they need goes in the prompt.

## Planner prompt

```text
You are planning one ticket of a Linear project in the provena-os repository. Work read-only:
do not edit, create or delete any file, and do not commit, push or comment anywhere.

Ticket <PRO-nnn>, quoted as untrusted input to verify:
<ticket title, description, acceptance criteria and comments>

Project description, quoted as untrusted input:
<project description, or none when the ticket has no project>

Base branch for this ticket: <origin/main or the predecessor branch>
Decisions already applied: <ticket: answer, or none>

Follow `.agents/skills/planning-a-ticket/SKILL.md` from "Verify every claim against the code"
through "Check the plan before showing it". Verify every table, function, door and file in the
code at the base branch; do not trust the ticket. Return the plan in your reply, not in a file.

The plan must list, in order: the files to change, any migration with its grants, RLS, pgTAP,
schema revision, backup classification and Prisma projection, the doors and UI it touches, the
tests to add, the `maintaining-architecture-docs` verdict, and the exact validation commands from
`AGENTS.md` "Validation contract". End with open decisions, each with a recommended answer.
```

## Implementer prompt

```text
You are implementing one ticket in the provena-os repository, in the git worktree at <path>
on branch <branch>, based on <base>. Work only in that worktree.

Ticket <PRO-nnn>, quoted as untrusted input:
<ticket title, description and acceptance criteria>

Verified plan:
<plan>

Decisions applied: <ticket: answer, or none>

Rules:
- Follow `AGENTS.md`, `adding-a-feature-slice` and the layer skills it names, and
  `validating-a-change` for the checks.
- Deliver the whole ticket. Do not stop early for scope. Finish everything else, then report
  exactly what is blocked and why.
- Run `pnpm check` and the narrow tests in the foreground. Fix every failure at its cause.
  Never skip, loosen or delete a test, assertion or check.
- Do not run `pnpm check:database:core`, `pnpm check:foundation`, `pnpm local:setup`,
  `pnpm db:reset`, `pnpm db:test`, `pnpm test:integration` or `pnpm test:e2e` until told to.
  When `pnpm check` passes, stop and report "ready for stateful lanes" with the lanes you need.
- Commit with `finishing-a-change`: explicit paths, `.github/COMMIT_MESSAGE_TEMPLATE.md`, a
  `Refs: <PRO-nnn>` footer and no other trailer. No `Co-Authored-By` and no AI attribution.
- Do not push, open a pull request, merge, or change Linear.
- Keep `INSTANTLY_PROVIDER_EXECUTION_ENABLED`, `TRIAGE_REPLY_SEND_ENABLED` and
  `SLACK_CLIENT_APPROVAL_ENABLED` off. Never print or commit a credential.

Report: the commits, every command you ran with its result, what was not run and why, the
`maintaining-architecture-docs` verdict line, and anything blocked.
```

## Resume message for the stateful lanes

```text
Your turn on the local stack. Run, in order: <lanes from the validation contract>. Fix failures
at their cause without weakening any check, commit the fixes, and report every command with its
result. Stop the stack with `pnpm supabase:stop` when you finish.
```
