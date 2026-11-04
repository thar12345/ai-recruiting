# Exports map

Contents:

- Re-derive the list
- Conventions
- domain
- contracts, application
- database
- observability
- config
- integrations
- testkit

A snapshot of each package's public entries, taken from `packages/*/package.json`. It goes stale as subpaths change. Re-derive it before trusting it.

## Re-derive the list

```bash
node -e 'for (const p of require("fs").readdirSync("packages")) { const j = require(`./packages/${p}/package.json`); console.log(j.name, Object.keys(j.exports).join(" ")) }'
```

```bash
jq -r '.name + " " + (.exports | keys_unsorted | join(" "))' packages/*/package.json
```

Run either from the repository root. To see the file behind an entry, read the value: a string, or an object with `types` and `default` (both point at the same `./src/...ts` file in this repository).

## Conventions

- Every `exports` value points into `src/`. Consumers never see `src/` paths. ESLint bans `@provena/*/src/**` (`publicBoundaryPatterns` in `eslint.config.mjs`).
- `domain`, `contracts`, `application` and `observability` export `.` (the barrel `./src/index.ts`).
- `@provena/config` and `@provena/integrations` have no `.`. The bare name is banned by `restrictedPackageRoots` (`eslint.config.mjs`). `scripts/architecture/verify-boundaries.ts` asserts `integrations` has `./jd-extraction` and no `.`.
- A subpath exists where a consumer must not load the whole barrel or must be reviewed on its own: `domain/first-name-gender`, `database/transport-security`, `observability/sentry`, `testkit/crust-capability-discovery-fake`, and every `config` and `integrations` entry.
- Entries that reach credentials, a provider SDK or the database start with `import "server-only";`. Client-safe entries do not.
- There is no `tsconfig` `paths` entry for `@provena/*` in the repository root configs. Resolution goes through pnpm workspace links in `node_modules/@provena/`. The architecture fixtures are the exception: `scripts/architecture/fixtures/tsconfig.json` maps `@provena/*` to `./packages/*/src/index.ts`.

## domain

| Entry                 | Note                                                                              |
| --------------------- | --------------------------------------------------------------------------------- |
| `.`                   | barrel                                                                            |
| `./first-name-gender` | the inference table; one importer, see `first-name-gender-table-has-one-importer` |

## contracts, application

| Entry | Note   |
| ----- | ------ |
| `.`   | barrel |

## database

| Entry                  | Note                                                   |
| ---------------------- | ------------------------------------------------------ |
| `.`                    | repositories; starts with `import "server-only"`       |
| `./transport-security` | no `server-only`; imported by tooling under `scripts/` |

## observability

| Entry      | Note                  |
| ---------- | --------------------- |
| `.`        | barrel                |
| `./sentry` | imported by both apps |

## config

No root. Each subpath is one runtime surface.

| Entry                   | server-only | Who may import it                                                                          |
| ----------------------- | ----------- | ------------------------------------------------------------------------------------------ |
| `./web-public`          | no          | web (client-safe)                                                                          |
| `./web-server`          | yes         | web                                                                                        |
| `./web-readiness`       | yes         | web                                                                                        |
| `./workflows`           | yes         | workflows                                                                                  |
| `./workflows-readiness` | yes         | workflows                                                                                  |
| `./provider-free-test`  | no          | tests, Playwright configs and scripts (test files are exempt from the app ESLint patterns) |
| `./backup`              | no          | tooling; web and workflows ESLint reject it                                                |
| `./release`             | no          | tooling; web and workflows ESLint reject it                                                |
| `./test`                | no          | tooling; web and workflows ESLint reject it                                                |
| `./crust-probe`         | yes         | tooling under `scripts/`                                                                   |
| `./exa-probe`           | yes         | tooling under `scripts/` (the local canary and eval recorder)                              |

The web allow list is the regex `^@provena/config/(?!web-(?:public|readiness|server)$)` in `apps/web/eslint.config.mjs`. The workflows list is `^@provena/config/(?!(?:workflows|workflows-readiness)$)` in `apps/workflows/eslint.config.mjs`.

## integrations

No root. Web may import only the entries marked web. `jd-extraction` is web-allowed from one file only.

| Entry                               | server-only                                     | Web                                                    |
| ----------------------------------- | ----------------------------------------------- | ------------------------------------------------------ |
| `./campaign-copy/ingress`           | yes                                             | yes (`*/ingress` pattern)                              |
| `./slack/ingress`                   | yes                                             | yes (`*/ingress` pattern)                              |
| `./slack/interactive`               | yes                                             | yes                                                    |
| `./slack/compose`                   | no                                              | yes (pure Block Kit composition)                       |
| `./jd-extraction`                   | yes                                             | only `apps/web/src/server/job-description-resolver.ts` |
| `./slack/execution`                 | yes                                             | no (workflows only)                                    |
| `./campaign-copy/openai`            | yes                                             | no                                                     |
| `./company-brain/openai`            | yes                                             | no                                                     |
| `./role-brain/openai`               | yes                                             | no                                                     |
| `./role-brain/openai-diff`          | yes                                             | no                                                     |
| `./sourcing-chat/openai`            | yes                                             | no                                                     |
| `./sourcing-judgement/openai`       | yes                                             | no                                                     |
| `./triage/openai-message-drafter`   | yes                                             | no                                                     |
| `./triage/openai-reply-classifier`  | yes                                             | no                                                     |
| `./outreach/execution`              | yes                                             | no                                                     |
| `./outreach/reply-content`          | no                                              | no                                                     |
| `./outreach/instantly`              | yes                                             | no                                                     |
| `./outreach/crust`                  | yes                                             | no                                                     |
| `./outreach/crust/contract`         | no                                              | no                                                     |
| `./outreach/crust/account-contract` | no                                              | no                                                     |
| `./crust`                           | no (the index re-exports modules that carry it) | no                                                     |
| `./crust/account-contract`          | no                                              | no                                                     |

The web allow rule is `webIntegrationSubpaths = "[^/]+/ingress|slack/(?:interactive|compose)"` in `apps/web/eslint.config.mjs`. A new `<provider>/ingress` subpath matches it with no config change. A new web-facing subpath of any other shape needs a reviewed edit to that file. Prefer to keep the call in `apps/workflows` instead.

## testkit

| Entry                               | Note                                                       |
| ----------------------------------- | ---------------------------------------------------------- |
| `.`                                 | test-only; production `src` in both apps may not import it |
| `./crust-capability-discovery-fake` | test-only                                                  |
