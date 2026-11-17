# Provena OS

Provena OS is Provena's internal recruiting operations software. It carries one
hiring Role end to end: intake, candidate sourcing and review, email outreach,
reply triage, and client approval in Slack. PostgreSQL is the source of truth,
and AI and provider work runs as durable background jobs.

The repository is a pnpm monorepo: `apps/web` is the Next.js product app,
`apps/workflows` is the Next.js app that serves the Inngest background
functions, `packages/*` holds the shared domain, application, database and
integration code, and `supabase/` holds the SQL migrations, seeds and pgTAP
tests.

## Requirements

- Node.js `24.19.0` (pinned in `.node-version`).
- pnpm `11.24.0`, provided by Corepack from the `packageManager` field.
- Docker Desktop or Docker Engine `28.3.3` or later, with Compose and at least
  8 GiB of memory available to Docker.

Nothing else needs a global install: the Supabase CLI is a pinned dev
dependency, and the Inngest Dev Server runs from a pinned Docker image. No
hosted account or provider key (OpenAI, Crustdata, Instantly, Slack and so on)
is needed to boot; every provider path stays off without its key.

## First-time setup

Run these from the repository root.

1. Select the Node version (shown with nvm) and enable Corepack.

   ```bash
   nvm use 24.19.0
   ```

   ```bash
   corepack enable
   ```

2. Install dependencies.

   ```bash
   pnpm install --frozen-lockfile
   ```

3. Create the local stack. This starts Supabase in Docker, rebuilds the local
   database from the checked migrations and seeds (it resets local data),
   provisions the web and worker database logins, and writes `.env.local`,
   `apps/web/.env.local` and `apps/workflows/.env.local` when they are absent.
   You do not copy `.env.example`; it is the reference list of variables.

   ```bash
   pnpm local:setup
   ```

4. Check that the stack and both database logins work.

   ```bash
   pnpm local:health
   ```

5. Optional, to sign in through the browser. Sign-in is Google-only, so you
   need your own non-production Google OAuth client whose redirect URI is
   `http://127.0.0.1:54321/auth/v1/callback`, supplied to local Supabase as
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and
   `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_SECRET` through an uncommitted
   override. Then record the three Google emails allowed to sign in. They are
   stored only in the ignored `.provena-local-members.json`.

   ```bash
   pnpm local:members:configure
   ```

6. Start the web app, the workflows app and the Inngest Dev Server together.
   It also re-activates the three configured local Members, if you set them up.

   ```bash
   pnpm dev
   ```

   Open <http://127.0.0.1:3000> for the landing page. Select **Get started** and sign in
   with one of the configured accounts, or select **View dashboard** if you
   already have a session. Automated tests create synthetic users.

| Service                   | Address                                   |
| ------------------------- | ----------------------------------------- |
| Web app                   | <http://127.0.0.1:3000>                   |
| Development design system | <http://127.0.0.1:3000/dev/design-system> |
| Workflows app             | <http://127.0.0.1:3001>                   |
| Inngest Dev Server        | <http://127.0.0.1:8288>                   |
| Supabase API              | <http://127.0.0.1:54321>                  |
| PostgreSQL                | `127.0.0.1:54322`                         |
| Supabase Studio           | <http://127.0.0.1:54323>                  |
| Local mail                | <http://127.0.0.1:54324>                  |

Stopping `pnpm dev` leaves Supabase running. Next time, run
`pnpm supabase:start`, `pnpm local:health` and `pnpm dev`.

## Everyday commands

| Command                 | What it does                                                          |
| ----------------------- | --------------------------------------------------------------------- |
| `pnpm dev`              | Run web, workflows and the Inngest Dev Server                         |
| `pnpm dev:web`          | Run only the web app                                                  |
| `pnpm supabase:start`   | Start the local Supabase stack                                        |
| `pnpm supabase:stop`    | Stop it, keeping its data volumes                                     |
| `pnpm local:setup`      | Reset the local database and provision the runtime logins             |
| `pnpm local:health`     | Check the stack and runtime database access without changing them     |
| `pnpm db:seed`          | Load the demo Warp Role and Ready pool after `pnpm local:setup`       |
| `pnpm test`             | Run all unit and component tests                                      |
| `pnpm check`            | Run the full static, test and build gate before a pull request        |
| `pnpm test:e2e:install` | Install Playwright's Chromium once                                    |
| `pnpm test:e2e`         | Run the browser suites (run `pnpm local:setup` first)                 |
| `pnpm db:test`          | Run the pgTAP database tests                                          |
| `pnpm check:foundation` | Run `pnpm check` plus the full local database and workflow regression |

## Troubleshooting

- **Every page fails, or many unrelated tests fail at once.** A bare
  `pnpm db:reset` replays migrations but does not provision the web and worker
  logins. `pnpm local:health` fails in that state; `pnpm local:setup` fixes it.
- **Database and browser tests refuse to start.** They require zero active
  Members, so run `pnpm local:setup` first. The next `pnpm dev` restores your
  three configured Members.
- **The apps refuse to start with a missing-variable error.** Existing
  `.env.local` files are never overwritten. Delete the root, `apps/web` and
  `apps/workflows` ones and rerun `pnpm local:setup`.
- **`pnpm supabase:start` reports `failure: network`.** Docker has run out of
  network address pools, usually because many worktrees each own a Supabase
  network. Run `pnpm supabase:stop` in idle worktrees; it releases only that
  worktree's own network. Never run a blanket Docker prune.

## Where to go next

[AGENTS.md](AGENTS.md) holds the contributor and coding-agent rules and the
validation commands to run before a pull request.
