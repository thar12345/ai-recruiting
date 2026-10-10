# Hook recipes (proposals)

Contents:

- Format
- Recipe 1: confirm before a production-targeting command
- Recipe 2: remind after editing a migration
- Recipe 3: warn on Stop when a migration is untracked
- Recipe 4: block broad staging
- Checklist before proposing a hook

These are proposals. None is installed. Each changes every session for every contributor, so show the user the JSON, the risk and the exact file, and wait for agreement before adding it to `.claude/settings.json`. Do not add it to `.claude/settings.local.json` as a way around the review.

Every recipe needs `jq` on the path and was run by hand against sample input before being written down. Re-run it that way after any edit.

## Format

The existing hook in `.claude/settings.json` has this shape:

```json
{
  "hooks": {
    "SessionStart": [
      {
        "matcher": "startup|resume",
        "hooks": [
          {
            "type": "command",
            "command": "bash \"$CLAUDE_PROJECT_DIR\"/scripts/claude-cloud/session-start.sh",
            "timeout": 600
          }
        ]
      }
    ]
  }
}
```

New events are added as sibling keys under `hooks`. If the event key already exists, add a new matcher group to its array instead of a second key. `$CLAUDE_PROJECT_DIR` is the repository root. `timeout` is in seconds.

Hook input arrives as JSON on standard input. The fields used here are `tool_input.command` for `Bash`, `tool_input.file_path` for file tools, and `stop_hook_active` for `Stop`.

Exit codes used here:

- `0`: allow, and ignore output.
- `2`: block a `PreToolUse` call, or send standard error back to the agent for `PostToolUse` and `Stop`.

When logic grows past one line, put it in a script under `scripts/`, test it with a `node:test` file as `scripts/claude-cloud/session-start.test.ts` does, and call the script from the hook.

## Recipe 1: confirm before a production-targeting command

Evidence: `.github/workflows/bootstrap-production-member.yml` runs `pnpm members:bootstrap ... --environment production`, and `AGENTS.md` ("Security and authority") says a code task does not authorize hosted database mutation, backup/restore, or production data access.

What it does: asks the user to confirm any Bash command containing `--environment production` or `--environment=production`. Other commands pass untouched.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.tool_input.command // \"\"' | grep -qE -- '--environment[ =]production' && printf '%s' '{\"hookSpecificOutput\":{\"hookEventName\":\"PreToolUse\",\"permissionDecision\":\"ask\",\"permissionDecisionReason\":\"The command targets production.\"}}' || true",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Risk: low. It only adds a prompt. It matches text, so a command that builds the flag from a variable is not caught, and a harmless `echo` of the text will prompt. It is a guard, not a boundary. It never grants permission, and a person can still approve.

## Recipe 2: remind after editing a migration

Evidence: `lint:schema-compatibility` fails when a migration is not tracked by Git (`scripts/database/migration-contract.ts`), and the Database workflow ends with "Verify repository stayed clean" (`.github/workflows/database.yml`).

What it does: after a file tool writes a path containing `supabase/migrations/`, it sends a reminder back to the agent to run `git add` on that file.

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit",
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.tool_input.file_path // \"\"' | grep -q 'supabase/migrations/' && { echo 'A migration file changed. Run git add on it now: lint:schema-compatibility fails for an untracked migration.' >&2; exit 2; } || exit 0",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Risk: low. The edit has already happened, so exit 2 only returns the message. It repeats on every edit to a migration file, which is noise during a long edit session. It also tells the agent to stage a file before the user asked for any Git action. `AGENTS.md` says implementation authority does not imply permission to commit. Staging is not committing, but if the user wants no staging at all, use recipe 3 instead, which only warns.

## Recipe 3: warn on Stop when a migration is untracked

Evidence: the same as recipe 2.

What it does: when the agent tries to finish, it checks `git status` for untracked files under `supabase/migrations/`. If any exist, it sends the agent back once to track them or explain why not.

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          {
            "type": "command",
            "command": "jq -e '.stop_hook_active == true' >/dev/null && exit 0; git -C \"$CLAUDE_PROJECT_DIR\" status --porcelain --untracked-files=all -- supabase/migrations | grep -q '^??' && { echo 'Untracked migration files found. Run git add on each one you created.' >&2; exit 2; } || exit 0",
            "timeout": 15
          }
        ]
      }
    ]
  }
}
```

Risk: medium. A Stop hook that blocks can loop. The first clause exits 0 when `stop_hook_active` is true, so it nudges at most once per stop. A person who deliberately leaves an untracked migration there, or a migration another contributor left, still triggers it once. Tell the agent in the reminder to report such a file instead of staging it. If the nudge is too noisy, drop it, because recipe 2 and the CI check already cover the case.

## Recipe 4: block broad staging

Evidence: `AGENTS.md` ("Git, commits, and pull requests") says to stage explicit paths and never absorb another contributor's changes. `.agents/skills/finishing-a-change/SKILL.md` forbids `git add -A` and `git add .`.

What it does: blocks `git add -A`, `git add --all` and `git add .`. Explicit paths pass.

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash",
        "hooks": [
          {
            "type": "command",
            "command": "jq -r '.tool_input.command // \"\"' | grep -qE 'git add +(-A|--all|\\.)( |$)' && { echo 'Stage explicit paths with git add <path>.' >&2; exit 2; } || exit 0",
            "timeout": 10
          }
        ]
      }
    ]
  }
}
```

Risk: medium. It hard-blocks, so a person who really wants `git add .` in a clean scratch checkout is stopped until they remove the hook. The pattern is plain text, so `git add` inside a quoted string also matches. `git add -u` and `git add src/` are not blocked. Prefer a skill step (rung 4) if the user dislikes hard blocks.

## Checklist before proposing a hook

1. The rule cannot be a file check (rung 1). A hook is for behaviour, not for file content.
2. The command runs in under a second and never needs the network or Docker.
3. It cannot loop. Any `Stop` hook reads `stop_hook_active`.
4. It prints one sentence naming the failing check, not a person.
5. It was run by hand with sample JSON and with an unrelated input, and both outcomes were as expected.
6. The user has agreed, and the diff to `.claude/settings.json` is reviewed like any other change.
