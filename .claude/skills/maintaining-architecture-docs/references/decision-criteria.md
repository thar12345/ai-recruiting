# Decision criteria

Contents

- The question
- Update the docs
- Do not update the docs
- Edge cases
- The Unclear protocol

## The question

Does the change alter how a system works, where its data comes from, or what state and invariants it holds? If yes, the docs change. If the change only alters how well or how prettily an existing thing works, they do not.

Judge the code, not the title. A PR named "refactor" that adds a table is an update. A PR named "feature" that only adds a button label is not.

## Update the docs

Each item has one example. The example names the kind of row or section it touches.

| Trigger                         | Example                                             |
| ------------------------------- | --------------------------------------------------- |
| A new AI tool or capability     | A new tool the sourcing chat can call               |
| A new data provider or endpoint | A new Crust endpoint that sourcing reads            |
| A new integration               | A new webhook source with its own inbox             |
| A new subsystem                 | A new product area with its own tables and jobs     |
| A new background job            | A new Inngest function or cron                      |
| A new table                     | A new `app` table that holds product state          |
| A new or changed state machine  | A new status value or a changed transition          |
| A changed data flow             | A reply now passes through a new step before triage |
| A changed security boundary     | A new role may now read another company's rows      |
| A changed authority boundary    | A step that needed approval now runs without it     |
| A new deployable or environment | A new app, worker or environment class              |

## Do not update the docs

| Case                                  | Example                                         |
| ------------------------------------- | ----------------------------------------------- |
| A bug fix                             | A retry that double-counted a send              |
| A copy change                         | A new label on a button                         |
| A colour or type change               | A new semantic token                            |
| A refactor that keeps behaviour       | Moving a function between files in one package  |
| A test-only change                    | A new pgTAP case or Playwright spec             |
| A prompt version with the same schema | A reworded instruction, same output JSON schema |
| A dependency bump                     | A new minor version of a library                |
| A CI tweak                            | A changed cache key in a workflow               |

A fix that reveals the docs were wrong is a different case. Correct the doc as a fix to the doc, and say so in the verdict.

## Edge cases

- A prompt version that changes the output schema is a doc change. Touch the AI inventory row and the subsystem doc that reads the output.
- A prompt version that adds a capability, such as a new tool the model may call, is a doc change for the same reason.
- A gate that only toggles an existing path is not a doc change. A gate that guards a new path or a new provider is.
- A new table that is a pure cache or projection for an existing flow is one row in the data-model entity map. It is not a new doc.
- A new table with a status column adds a state machine entry as well.
- A new operator script is not a doc change, because procedures live in skills. A new authority boundary the script introduces is a doc change.
- A new column on an existing table is a doc change only if it changes a state machine, an invariant or a data flow.
- A removed subsystem is a doc change. Delete its sections and rows.
- A provider swap that keeps the port and the flow changes only the provider row.
- A new feature in the web app with no new data or authority change touches the web features map only.
- A migration that only adds an index or a grant to an existing object is not a doc change, unless it changes who can read or write.

## The Unclear protocol

Use "Unclear" only when one fact decides the verdict and the code and `$ARGUMENTS` do not show it.

1. Read the code again. Most unclear cases resolve there.
2. Write the one question whose answer decides it. Make it answerable with yes or no or a single name.
3. Stop. Do not edit any doc until the answer arrives.
4. Never ask more than one question. If two facts matter, ask the one that decides the verdict first.

Examples of good questions:

- Does the new cron write to a table, or only read?
- Does the new script run with a role that can reach another company's rows?
