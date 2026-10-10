# Style guide

Contents

- Rules
- Good and bad pairs
- Sizing

## Rules

- Present tense. Describe what the system does.
- Short sentences. One idea each.
- One repository path per sentence, in backticks. Write the path from the repository root.
- Tables for inventories. A numbered list for a flow. Prose for rationale only.
- No em-dashes. No banner comments. No decorative headings.
- No dates, versions, counts that change, or words such as "now", "recently", "soon", "latest" and "planned".
- Name hosted or secret things by name only. Write the variable name or the service name. Never write a value, a project identifier, a URL or a key.
- State a fact only when the code shows it. Drop anything you could not verify.
- A gap goes under "Known gaps", and only when the code shows the gap.
- No plans, runbooks, tickets, status, evidence or design history.

## Good and bad pairs

### Fluff

Bad: The sourcing engine is a powerful, flexible system that seamlessly finds great candidates for every role.

Good: A sourcing run turns a role's search plan into candidate rows. `apps/workflows/src/inngest/execute-sourcing-run.ts` executes it.

### Time-sensitive wording

Bad: We recently added a nightly job, which runs at midnight and will be replaced soon.

Good: The nightly job runs on a cron trigger. The schedule is in the function definition.

### Narrative

Bad: After the incident we decided to move the retry into the outbox, so now the dispatcher retries sends.

Good: The outbox dispatcher retries sends. A row leaves the outbox only after the provider accepts it.

### Missing path

Bad: The dispatcher reads pending rows from the outbox and publishes an event.

Good: The dispatcher reads pending rows from the outbox and publishes an event. The function is `apps/workflows/src/inngest/outbox-dispatcher.ts`.

### Unverified claim promoted to fact

Bad: Replies are always classified within one minute.

Good: Replies are classified by a background function. The code sets no latency bound.

When you cannot tell, leave the claim out. If the code shows the absence of a guarantee that readers would expect, record it under "Known gaps".

## Sizing

- A doc is 80 to 250 lines.
- Split a doc before it grows past about 250 lines. Split along a real seam, such as chat and runs.
- Link both halves from `README.md` and from each other.
- Keep a heading stable once other docs link to it. Renaming one means fixing every link to it in the same change.
