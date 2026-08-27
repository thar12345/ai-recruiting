# Provena OS

Internal recruiting operations software with a Slack-native client experience. The current workspace contains the Next.js web application in `apps/web`; product and architecture documents describe the approved system that will be added around it.

## Documentation

- [MVP PRD](docs/PRD.md) — product source of truth
- [Technology stack](docs/TECH_STACK.md) — selected technologies and ownership boundaries
- [Database architecture](docs/DATABASE_ARCHITECTURE.md) — Supabase model, invariants, and migration policy
- [Infrastructure architecture](docs/INFRASTRUCTURE_ARCHITECTURE.md) — runtime topology, credentials, releases, recovery, and operations
- [Localization](docs/LOCALIZATION.md) and [colour system](docs/COLOUR_SYSTEM.md) — frontend content and design-token contracts

## Requirements

- Node.js `24.19.0`, pinned in [`.node-version`](.node-version)
- Corepack, used to activate the repository's package manager
- pnpm `11.24.0`, pinned by the `packageManager` field in [`package.json`](package.json)

Use the exact Node version. The root `engines` field accepts Node 24 only, and using another major can produce different dependency or build behavior.

## Setup

After activating Node `24.19.0` with your preferred version manager, run the following from the repository root:

```sh
corepack enable
pnpm --version
pnpm install --frozen-lockfile
```

The version check should print `11.24.0`. Corepack reads the pinned pnpm release from `package.json`, so contributors do not need to install a separate global pnpm version. Use pnpm for dependency changes to keep `pnpm-lock.yaml` authoritative.

Start the web application with:

```sh
pnpm dev
```

It is available at <http://localhost:3000> by default.

Run the unit test suite once with `pnpm test`, or keep Vitest running during
development with `pnpm test:watch`.

Before running browser tests for the first time, install Playwright's Chromium
browser and any required Linux system libraries:

```sh
pnpm test:e2e:install
```

`pnpm test:e2e` runs the production suite followed by the development suite.
The production suite exercises core pages and route contracts, including that
the development-only colour book returns `404`. The development suite exercises
the colour book itself. The production suite starts its own server; locally, the
development suite can reuse one already running on its dedicated test port. No
external account is required.

Automated axe scans cover representative UI in light and dark themes. They are
accessibility regression checks, not proof that the application is accessible;
manual and assistive-technology testing remain necessary.

During local development, the colour book is available at
<http://localhost:3000/dev/design-system>. This route returns `404` in a
production build.

## Root commands

Run these commands from the repository root:

| Command                     | Purpose                                                      |
| --------------------------- | ------------------------------------------------------------ |
| `pnpm dev`                  | Start the Next.js development server                         |
| `pnpm build`                | Create a production build for the web app                    |
| `pnpm lint`                 | Run ESLint for the web app                                   |
| `pnpm typecheck`            | Generate Next.js route types and check the web app           |
| `pnpm test`                 | Run the Vitest unit and component tests once                 |
| `pnpm test:watch`           | Run the Vitest suite in watch mode                           |
| `pnpm test:e2e:install`     | Install Chromium and its required Linux libraries once       |
| `pnpm test:e2e`             | Run the production and then development browser suites       |
| `pnpm test:e2e:production`  | Run browser tests against a production build                 |
| `pnpm test:e2e:development` | Run browser tests for development-only UI                    |
| `pnpm format`               | Format supported files with Prettier                         |
| `pnpm format:check`         | Verify Prettier formatting without changing files            |
| `pnpm check`                | Verify formatting, linting, types, unit tests, and the build |

Run `pnpm check` and `pnpm test:e2e` before opening a pull request.
