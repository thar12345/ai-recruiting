# Fixture rules

Use this before adding a fixture, recording an observed call, or running a probe. Fixtures live under `packages/integrations/test/fixtures/`.

## Contents

- What a fixture may contain
- Documented and observed fixtures
- Tests that enforce the rules
- Recording an observed authorised call
- Manual probes
- AI evaluation fixtures

## What a fixture may contain

A fixture is synthetic or a closed, sanitised projection. Never a lossless provider response.

- People: invented names only. The Instantly test allows only the values in `SYNTHETIC_PERSON_VALUES` for `first_name` and `last_name`.
- Addresses: Instantly fixtures use only `@example.invalid`. Crust fixtures use `example.test` (`packages/integrations/test/fixtures/crust/contact-response.ts`).
- Profile URLs: a fixed synthetic profile such as `https://www.linkedin.com/in/provena-synthetic-probe`.
- Payment data: only the placeholder card fields (`0000`, `visa`, `Test Card`). No card-shaped digit runs.
- Never: keys, tokens, bearer values, request ids, raw header values, provider person ids, or the `<redacted` marker. The marker means a probe wrote the file and nobody finished sanitising it.
- Keep unrequested provider fields in a success fixture on purpose when the adapter must drop them. The Crust README explains why.

## Documented and observed fixtures

Say which one a fixture is, with a date, in its file name or header comment.

- Documented: written from public provider documentation. Instantly marks these with a `-documented` suffix. Crust base fixtures are documented and synthetic.
- Observed: derived from one authorised call. It proves only the facts the directory README names. It is not a freshness claim and not authority for another call.

State what a fixture does not prove. `packages/integrations/test/fixtures/crust/observed/README.md` is the model.

## Tests that enforce the rules

- `packages/integrations/test/instantly-fixtures.test.ts`: the fixture set is exactly `EXPECTED_FIXTURES` (add a new file name there), every file parses as a JSON object, carries no `<redacted` marker, names only synthetic people, uses only `example.invalid` addresses and carries no card digits.
- `packages/integrations/test/outreach/crust-probe.test.ts`: the observed Crust fixture must equal the checked projection, contain no `authorization`, `bearer`, `phone` or `business_emails`, and parse through the adapter's own `parseContactEnrichmentResponse`.
- `packages/testkit/src/personal-data-canary.ts`: `syntheticPersonalData` seeds a request, and `assertNoPersonalData` fails if any event, log or payload carries it. `packages/integrations/test/instantly/support.ts` uses the domain detectors the same way.
- A new fixture directory needs a test like the Instantly one. Do not rely on review.

## Recording an observed authorised call

A task does not authorise a provider call (`AGENTS.md`). Each recording needs explicit, task-specific operator approval, a stated spend bound, and a profile the operator owns.

1. Preview with no request and no credential read:
   `node --conditions=react-server --import tsx scripts/providers/crustdata-probe.ts --dry-run`
2. Check that the checked paid bound allows the call. In the checked revision `checkedCrustProbePaidBound` in `scripts/providers/crustdata-probe-core.ts` is `unavailable`, so the paid contact mode stays off until a reviewed bound exists. A credit balance or a past call is not a bound.
3. With approval, an operator runs the paid mode: `--phase-a` for discovery (it needs its own authorisation), or `--enrich <profile-url> --fixture-name <name>.json` for one contact call. The tool asks for the phrase `APPROVE ONE PROBE`.
4. The tool writes a `schemaVersion: 1`, `kind: sanitized_projection` file into `packages/integrations/test/fixtures/crust/observed/`. The name must match `^[a-z0-9][a-z0-9-]{0,79}\.json$`. Use a date prefix. The file is created exclusively with mode `0600`, so it never overwrites.
5. The projection replaces URLs and addresses with synthetic values, turns unknown statuses into `probe_redacted_unrecognized`, and drops request ids and header values. Only allowlisted header names remain.
6. Add or update the exact-equality test, and record in the directory README what the call proved and what stays open.

Never paste raw provider output into a fixture. Never repeat a paid call automatically. A timeout or lost paid response is possible spend and needs a new authorisation.

The key comes from `CRUSTDATA_API_KEY` through `packages/config/src/crust-probe.ts`. Do not print it, log it or pass it as an argument.

## Manual probes

- `scripts/providers/crustdata-probe.ts` is the only provider probe in the repository. Importing it makes no request.
- No script exists for recording Instantly calls. A comment in `packages/integrations/test/instantly-fixtures.test.ts` mentions a probe script that is not in this checkout. Write a documented synthetic fixture instead and label it.
- Any new probe must default to a dry run, refuse to run without explicit selection, bound its spend, and sanitise before writing. Copy the structure of `scripts/providers/crustdata-probe-core.ts` and its test.

## AI evaluation fixtures

Files such as `packages/integrations/test/fixtures/sourcing-chat-evaluation.json` hold evaluation cases for prompts and models. They follow the same synthetic-data rule. Use `running-ai-evals` to record or compare them.
