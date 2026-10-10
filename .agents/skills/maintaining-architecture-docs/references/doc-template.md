# Doc template

Contents

- Rules
- Skeleton

## Rules

- Use this for a new subsystem doc. Keep the section names, because other docs and the change-to-doc map link to them.
- Delete every section that has no content. A doc with only a purpose, a flow and a components table is fine.
- Keep the doc between 80 and 250 lines.
- Add the doc to the "Where things live" table in `README.md` and link it from related docs.
- Write paths from the repository root, one per sentence, in backticks. Verify each with `ls`.
- Do not copy the skeleton's placeholder text. Replace every angle-bracket value.

## Skeleton

```text
# <Subsystem name>

<Sentence one: what the subsystem does.> <Sentence two: what it owns or what it hands off to.>

## Flow

1. <Actor or trigger> does <action>. The code is `<path>`.
2. <Next step.> State changes to `<status>`.
3. <Hand-off to a background function or another subsystem.> See `<other-doc>.md`.

## Components

| Layer       | File     |
| ----------- | -------- |
| Domain      | `<path>` |
| Application | `<path>` |
| Adapter     | `<path>` |
| Web         | `<path>` |
| Workflow    | `<path>` |

## Data

| Table          | Purpose        | Status                                              |
| -------------- | -------------- | --------------------------------------------------- |
| `app.<table>`  | <what it holds> | `<state>`, `<state>`, or "none" if it has no status |

## External data sources

| Source          | Data it supplies | Where it is stored | Gate          |
| --------------- | ---------------- | ------------------ | ------------- |
| <provider name> | <data>           | `app.<table>`      | `<ENV_NAME>`  |

## Background functions

| Function        | Trigger              | Purpose        |
| --------------- | -------------------- | -------------- |
| `<function-id>` | <event name or cron> | <what it does> |

## Gates and authority

| Gate or rule | What it guards | Fail-closed behaviour |
| ------------ | -------------- | --------------------- |
| `<name>`     | <path or step> | <what happens if unset or denied> |

## Invariants

- <A condition that always holds, and the code or constraint that enforces it.>

## Known gaps

- <A behaviour the code shows is missing, with the path that shows it.>
```

Delete empty sections. Delete "Known gaps" unless the code shows a gap.
