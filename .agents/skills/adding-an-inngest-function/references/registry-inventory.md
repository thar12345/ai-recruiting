# Function registry inventories

Read this after the function is written and registered in `route.ts`. Several files list every function id by hand. The deploy workflows assert the exact set, so a missing or stale entry fails the release gate, not the build.

Contents:

- What counts as an entry
- Find every place
- File by file
- Order and edits
- Changing an existing function
- Verify

## What counts as an entry

Each registered function appears as an id and a trigger count.

- The id is the `id` you pass to `createFunction`, for example `send-triage-reply-v1`. The Inngest app id is `provena-workflows` (`apps/workflows/src/inngest/client.ts`). Only `route.test.ts` prefixes it: `provena-workflows-send-triage-reply-v1`.
- The trigger count is the length of `triggers`. An event plus a cron is 2. A function with no triggers, such as `infrastructure-canary`, is 0.
- A function with `onFailure` registers a second function named `<id>-failure` with one trigger (`inngest/function.failed`). Add both. The SDK derives that id, so you list it but do not declare it.
- The total function count appears in many places. Adding a function adds 1, or 2 with `onFailure`.

## Find every place

Pick a sibling id that is already registered, such as `send-triage-reply-v1`, and list every file that names it:

```
grep -rlE 'send-triage-reply-v1' --exclude-dir=node_modules --exclude-dir=.next .github scripts apps packages supabase infrastructure
```

The files that carry the id list are the inventories below. Files under `supabase/`, `apps/web/e2e/`, `apps/workflows/testkit/` and the function's own source or test name the id for other reasons.

Then find every place that carries the total. Read it from `workflowRuntimeFunctionCount`, then search for that number:

```
N=$(grep -oP 'workflowRuntimeFunctionCount = \K[0-9]+' scripts/local/verify-workflow-runtime.ts)
grep -rnw "$N" apps/workflows/src/app/api/inngest/route.test.ts scripts/local .github/workflows/deploy-staging.yml .github/workflows/deploy-production.yml scripts/infrastructure/staging-deployment-workflow.test.ts scripts/infrastructure/production-deployment-workflow.test.ts | grep -v VERCEL_CLI_VERSION
```

Ignore lines that match the number for another reason, such as the Vercel CLI version. Change every line that is a function count, an Inngest `limit=`, or a length check.

## File by file

| File                                                              | What to change                                                                                                                                                                                                                                                                                                                                |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/workflows/src/app/api/inngest/route.test.ts`                | In "registers exactly the function ids the deploy workflows assert", add `["provena-workflows-<id>", n]` and the `-failure` pair. Bump `function_count` in the GET test. If the test now fails on a missing export or method, add it to the `@provena/database` or integration mocks.                                                         |
| `scripts/local/verify-workflow-runtime.ts`                        | Add `["<id>", n]` entries to `workflowRuntimeExpectedFunctions` and bump `workflowRuntimeFunctionCount`.                                                                                                                                                                                                                                      |
| `scripts/local/verify-workflow-runtime.test.ts`                   | Bump the count in "local workflow smoke expects the current function registry".                                                                                                                                                                                                                                                               |
| `.github/workflows/deploy-staging.yml`                            | Step "Sync and verify staging workflow registry": the sorted id list, the sorted `[id, n]` list, `.data.functionCount ==`, `functions?limit=` and `(.data \| length) ==`. The `.function_count ==` checks in the candidate and canonical workflow steps.                                                                                      |
| `.github/workflows/deploy-production.yml`                         | Step "Sync and verify production workflow registry": the same lists and counts as staging. `.function_count ==` in the candidate and canonical checks. `functions?limit=` in "Preflight production Inngest API", and the ceiling on the previous registry's count (`. <= N and floor == .`) beside it. The recovery manifest in the next row. |
| `.github/workflows/deploy-production.yml` recovery manifest       | In step "Restore canonical deployments after failure", `recovered_workflow_registry_manifest='[["id",n],...]'` is one line of JSON, and `recovered_workflow_function_count=` sits beside it. Add the pairs in sorted position and bump the count.                                                                                             |
| `scripts/infrastructure/observe-release-health.sh` and `.test.ts` | The sorted id list, the sorted `[id, n]` list, `.data.functionCount ==`, `functions?limit=` and `(.data \| length) ==` of the release-health observer, and the `functions.length` assertion in its test.                                                                                                                                      |
| `scripts/infrastructure/staging-deployment-workflow.test.ts`      | Bump the counts, edit the id-list regex (it spells out every id in order) and the `expectedFunctionIds` length assertion, and add `assert.match(sync, /\["<id>", n\]/u)` beside the neighbours.                                                                                                                                               |
| `scripts/infrastructure/production-deployment-workflow.test.ts`   | The same as staging, plus the regex that embeds the recovery manifest, the `recovered_workflow_function_count=` match and `retainedManifest.length`.                                                                                                                                                                                          |
| `supabase/migrations/*.sql`                                       | A `job_type` value equal to the function id, in the migration that creates the job row (`adding-a-migration`). Check constraints on `app.job_runs` can name it, as `job_runs_reply_classification_shape_check` does in `20260917010000_triage_intake_and_inbox.sql`.                                                                          |
| `packages/config/src/internal/runtime-env.ts`                     | Doc comments on gate fields name the functions a gate selects an adapter for. Update them when a new gate or adapter changes that (`adding-a-feature-gate`).                                                                                                                                                                                  |

## Order and edits

- Lists are sorted by byte order, as `jq sort` does. A hyphen sorts before letters and digits, so `foo-v1` comes before `foo-v1-failure`, and `foo-bar-v1` before `foo-v1`. Insert in sorted position.
- Do not hand-count. Edit, run the tests, and let the failing assertion show the diff.
- The YAML id lists are indented inside a `jq` program. Keep the existing indentation and trailing commas.
- Do not rewrite the regexes in the infrastructure tests into something looser. Add your id to the literal sequence.

## Changing an existing function

- Retries, concurrency, name, step ids and step bodies are not in any inventory. Change the function and its unit test only.
- A changed trigger count (adding a cron, removing an event) changes that function's `[id, n]` pairs in every file above.
- Adding or removing `onFailure` adds or removes the `-failure` entry and moves the total by one.
- A new id is a new function. Renaming or version-bumping an id means the old id leaves the registry. Surface that to the user before editing, because the release gates compare the live registry with these lists.

## Verify

Run the narrow tests, then hand the rest to `validating-a-change`:

```
pnpm --filter @provena/workflows exec vitest run src/app/api/inngest/route.test.ts
pnpm exec tsx --test scripts/local/verify-workflow-runtime.test.ts scripts/infrastructure/staging-deployment-workflow.test.ts scripts/infrastructure/production-deployment-workflow.test.ts
```

`pnpm test:integration` also asserts the registry against a real Inngest dev server. It needs a disposable local stack, so run it only as `validating-a-change` directs.
