# Commit message rules

Source: `.github/COMMIT_MESSAGE_TEMPLATE.md` and `AGENTS.md` (section "Git, commits, and pull requests"). The template wins over history when they differ.

## Shape

```text
<type>(<optional-scope>): <lowercase imperative summary>

<optional body: why, and the behavior that changed>

Refs: PRO-123
```

## Rules

- Allowed types: `feat`, `fix`, `docs`, `test`, `refactor`, `build`, `ci`, `chore`.
- `infra` is a valid branch type in `AGENTS.md` but not a commit type. Use `chore`, `ci`, or `build` for infrastructure work, and put `infra` in the scope if it helps.
- The scope is optional. Use one lowercase word, with hyphens if needed, naming the area changed.
- The summary is lowercase and imperative: "add", "block", "keep", not "added" or "adds".
- No trailing period on the subject.
- Keep the subject short. The longest subjects in recent history are about 107 characters, which is a ceiling, not a target. Aim for 72 or fewer so it reads in `git log --oneline`.
- Wrap body lines at 100 characters.
- Explain why the change is needed when the subject is not enough. Describe behavior, not the editing process. Do not write "I changed" or "after review".
- Add `Refs: PRO-123` as the last paragraph when an issue or Linear ticket exists. Use the real key. Do not invent one.
- Never include secrets, credentials, personal data, generated logs, or AI attribution. That means no `Co-Authored-By`, no "Generated with", no model names. `.claude/settings.json` turns commit attribution off for this repository.
- Do not use `style` or put a ticket in the subject. Older history has both. The template does not allow them.

## Good subjects

These follow shapes found in recent history.

1. `feat(outreach): enforce suppression before scheduling sends`
   Type, scope, behavior stated as the outcome.
2. `fix(database): complete deferred checks before thread table changes`
   Names the failure that is now handled.
3. `docs: clarify the local database reset contract`
   No scope when the change spans the docs as a whole.

## Bad subjects

Each is a shape to avoid, written fresh here.

1. `Fixed the review filters`: no type, past tense, capitalised, no scope.
2. `feat(web): Add candidate cards.`: capital letter and trailing period.
3. `chore: updates`: says nothing about behavior, so the log cannot be searched.

Also avoid `WIP`, `fix stuff`, `address review comments`, and a subject that only names a file.

## Scopes seen in history

The list comes from this command, run over the last 300 subjects:

```text
git log --format=%s -300 | sed -nE 's/^[a-z]+\(([a-z-]+)\).*/\1/p' | sort | uniq -c | sort -rn
```

Common results at the time of writing: `sourcing`, `web`, `slack`, `plans`, `database`, `release`, `cloud`, `backup`, `staging`, `infra`, `ci`, `workflows`, `recovery`, `sending`, `local`. The list is descriptive, not a registry. Rerun the command before choosing a scope, and prefer an existing scope over a new near-duplicate (`db` and `database` both appear in history).

## Splitting commits

- One logical change per commit. A schema migration, the code that uses it, and its pgTAP test belong together.
- A commit must leave the tree buildable. Do not split a rename from its callers.
- Documentation of the change may be a separate `docs` commit or part of the code commit. Pick whichever keeps each commit coherent.
- Use `Refs:` on every commit of a ticket, not only the last.

## Squash merges

Squash merges in history carry a `(#123)` suffix added by GitHub. Do not write it yourself.

## Filled example

```text
fix(sending): reject release requests after suppression lands

The release step read suppression before the provider handoff was persisted, so a suppression
recorded in between was ignored. Read it inside the same decision that persists the handoff
and fail closed when the lookup errors.

Refs: PRO-123
```
