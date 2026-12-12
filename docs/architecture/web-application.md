# Web application

`apps/web` is the Next.js product app. It renders the UI, runs server actions,
hosts the Slack ingress, streams the agent chat turn and exposes probes. Its only
model call is that turn. It holds no provider credentials except the Slack pair
and `OPENAI_API_KEY`.

## App Router structure

| Path                                                 | File under `apps/web/src/app/`                             | Purpose                                                                                                                                                                                                                  |
| ---------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/`                                                  | `route.ts`                                                 | Public marketing page with a waitlist form and a shared Member sign-in link.                                                                                                                                             |
| `/login`, `/not-authorized`                          | `(auth)/login/page.tsx`, `(auth)/not-authorized/page.tsx`  | Google sign-in form and denial copy.                                                                                                                                                                                     |
| `/auth/callback`                                     | `auth/callback/route.ts`                                   | OAuth code exchange, Member binding, redirect.                                                                                                                                                                           |
| `/privacy`                                           | `privacy/page.tsx`                                         | Public privacy policy, including the Google API Limited Use statement. Linked from the public home footer.                                                                                                               |
| `/dashboard`                                         | `dashboard/page.tsx`                                       | Requires a Member. Opens `/chat` for every active Member.                                                                                                                                                                |
| `/v2`, `/v2/*`                                       | `v2/`                                                      | UI preview behind the proxy session gate. Wired screens read through `-data.ts` and write through `-actions.ts`; none is wired yet (see [/v2 screens](#v2-screens)).                                                     |
| `/roles`                                             | `(workspace)/roles/page.tsx`                               | Roles dashboard.                                                                                                                                                                                                         |
| `/roles/[roleId]`                                    | `(workspace)/roles/[roleId]/(role-tabs)/page.tsx`          | Overview with Role Brain.                                                                                                                                                                                                |
| `/roles/[roleId]/sourcing`, `outreach`, `candidates` | `(role-tabs)/<tab>/page.tsx`                               | Role tabs. The Sourcing tab is the chat landing with Calibration, and the Candidates tab names the chat that found a candidate as text.                                                                                  |
| `/roles/[roleId]/review`                             | `(workspace)/roles/[roleId]/review/page.tsx`               | Redirect into Sourcing.                                                                                                                                                                                                  |
| `/companies`, `/companies/[companyId]`               | `(workspace)/companies/`                                   | Register and Company page. The parameter holds a slug.                                                                                                                                                                   |
| `/settings`, `/tasks`, `/triage`                     | `(workspace)/<name>/page.tsx`                              | Settings, operator tasks, reply inbox.                                                                                                                                                                                   |
| `/beta/autonomous-sourcing`                          | `(workspace)/beta/autonomous-sourcing/page.tsx`            | Beta page. Active Roles with an autonomous sourcing switch. See [autonomous-sourcing.md](autonomous-sourcing.md).                                                                                                        |
| `/beta/market-signals`                               | `(workspace)/beta/market-signals/page.tsx`                 | Beta page. Tracked companies with live signals and score, and the signals changed today. See [market-signal-screens.md](market-signal-screens.md).                                                                       |
| `/beta/market-signals/[marketCompanyId]`             | `(workspace)/beta/market-signals/[marketCompanyId]/`       | One company: live signals, 90 days of changes, and the listing day with its form. See [market-signal-screens.md](market-signal-screens.md).                                                                              |
| `/beta/autonomous-sourcing/[roleId]/review`          | `(workspace)/beta/autonomous-sourcing/[roleId]/review/`    | The Role's review queue: approve or reject one person at a time. The Role address redirects here. See [autonomous-sourcing-review.md](autonomous-sourcing-review.md).                                                    |
| `/beta/autonomous-sourcing/[roleId]/companies`       | `(workspace)/beta/autonomous-sourcing/[roleId]/`           | One Role's cycle state, Start cycle and company list. See [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md).                                                                                                  |
| `/beta/autonomous-sourcing/[roleId]/searches`        | `(workspace)/beta/autonomous-sourcing/[roleId]/searches/`  | The search persona of each company of the latest cycle, read-only. See [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md).                                                                               |
| `/beta/autonomous-sourcing/[roleId]/learnings`       | `(workspace)/beta/autonomous-sourcing/[roleId]/learnings/` | The Role's numbered learnings, with the decisions behind each, and the way to add, change or delete one. See [autonomous-sourcing-learnings.md](autonomous-sourcing-learnings.md).                                       |
| `/beta/autonomous-sourcing/[roleId]/activity`        | `(workspace)/beta/autonomous-sourcing/[roleId]/activity/`  | The month's spend against the Role's cap, every cycle with its cost, spend outside cycles, and the cap form. See [autonomous-sourcing-activity.md](autonomous-sourcing-activity.md).                                     |
| `/beta/autonomous-sourcing/[roleId]/metrics`         | `(workspace)/beta/autonomous-sourcing/[roleId]/metrics/`   | The Role's review quality, cost per approved candidate and what came of approval: approval rates, the reject sample, decision time and the splits. See [autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md). |
| `/beta/autonomous-sourcing/metrics`                  | `(workspace)/beta/autonomous-sourcing/metrics/`            | Review quality, cost per approved candidate and what came of approval across Roles, linked from the Beta page, with no Role layout. See [autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md).                |
| `/chat`, `/chat/[conversationId]`                    | `(workspace)/chat/`                                        | Chat home and one conversation. `/chat?role=<id>` preselects that Role. See below.                                                                                                                                       |
| `/dev/design-system`                                 | `dev/design-system/page.tsx`                               | Colour and type specimen. Returns 404 outside development.                                                                                                                                                               |
| `/dev/design-system/chat`                            | `dev/design-system/chat/page.tsx`                          | Every chat component in every state. Returns 404 outside development.                                                                                                                                                    |
| `/api/chat/turns`                                    | `api/chat/turns/`                                          | Streams one agent turn and finishes it after a disconnect. See [agent-chat.md](agent-chat.md).                                                                                                                           |
| `/api/chat/conversations`                            | `api/chat/conversations/`                                  | POST only: the Member's own chats, recent or archived, optionally searched. The query is in the body and never logged.                                                                                                   |
| `/api/chat/conversations/[id]/packs/[packId]`        | `api/chat/conversations/[conversationId]/packs/[packId]/`  | GET only: one pack tab, or counts and up to four faces for a pack bound to the chat. Owner only. See [agent-chat.md](agent-chat.md#pack-panel).                                                                          |
| `/api/chat/conversations/[id]/jobs`                  | `api/chat/conversations/[conversationId]/jobs/`            | GET only: where the background searches a chat started are, for the status card's poll. Ids, tokens, counts and times.                                                                                                   |
| `/api/companies/[companyId]/logo`                    | `api/companies/[companyId]/logo/route.ts`                  | Uploaded Company logo bytes for the avatar.                                                                                                                                                                              |
| `/api/health`, `/api/ready`                          | `api/health/route.ts`, `api/ready/route.ts`                | Probes. See [system-overview.md](system-overview.md).                                                                                                                                                                    |
| `/api/roles/[roleId]/candidates/detail`              | `api/roles/[roleId]/candidates/detail/route.ts`            | Read-only candidate profile and history for the Candidates slide-over.                                                                                                                                                   |
| `/api/roles/[roleId]/role-brain/status`              | `api/roles/[roleId]/role-brain/status/route.ts`            | Read-only Role Brain extraction poll for the chat transcript card. See [agent-chat.md](agent-chat.md#tools).                                                                                                             |
| `/api/roles/[roleId]/sourcing/profile`               | `api/roles/[roleId]/sourcing/profile/route.ts`             | Read-only profile of one card. See [sourcing.md](sourcing.md).                                                                                                                                                           |
| `/api/beta/autonomous-sourcing/[roleId]/profile`     | `api/beta/autonomous-sourcing/[roleId]/profile/route.ts`   | Read-only saved profile of one review card. See [autonomous-sourcing-review.md](autonomous-sourcing-review.md).                                                                                                          |
| `/api/sending-domain-suggestions`                    | `api/sending-domain-suggestions/route.ts`                  | Lookalike sending-domain suggestions for Setup sending, asked of the workflows sending-orders route. See [outreach-and-sending.md](outreach-and-sending.md).                                                             |
| `/api/shell/badges`                                  | `api/shell/badges/route.ts`                                | Triage and Tasks badge counts for the shell.                                                                                                                                                                             |
| `/api/slack/events`                                  | `api/slack/events/`                                        | Slack ingress. See [slack-client-approval.md](slack-client-approval.md).                                                                                                                                                 |
| `/api/search-requests`                               | `api/search-requests/`                                     | Public POST for waitlist signups and full search requests. See [Search request intake](#search-request-intake).                                                                                                          |

Chat:

The chat turn, its tools and its storage are in [agent-chat.md](agent-chat.md).

- Every active Member gets the chat. The web reads neither
  `app.chat_pilot_members` nor `app.chat_rollout_policy`, so the pilot
  enrollment commands and the switch to everyone (`pnpm members:chat-pilot`,
  `pnpm members:chat-rollout`) change rows nothing in the web reads. The tables,
  `private.load_chat_pilot_enrollment` and the operator tooling stay in place
  until a later change removes them.
- The sidebar has a Beta group below More. It holds two links, `/beta/autonomous-sourcing` and
  `/beta/market-signals`, each marked `aria-current` as the page or the location like the More links.
- The Sourcing tab is `SourcingChatLanding` for every active Member: a link to the
  Member's newest chat about the Role (`private.find_agent_conversation_for_role`)
  or to `/chat?role=<id>`, a notice for an archived Role, and Calibration. When
  the chat lookup fails the landing offers to start a chat. The tab holds no
  composer, list of chats or status route of its own. The Candidates tab words the
  chat that found a candidate as text.
- `(workspace)/chat/layout.tsx` mounts one runtime provider for the chat segment.
  It keeps each conversation's live turn, notice and idempotency key apart, so a
  turn started on `/chat` keeps streaming while the page moves to `/chat/[id]`.
  Turns in different chats run independently under the server's per-Member limit.
  The pages, the turn route, the list route and every conversation action check
  the active Member. The conversation doors decide who may open a shared chat.
- A confirmed paid search is followed under its proposal card. The conversation
  page reads the chat's job watches
  (`apps/web/src/features/chat/job-watch-data.ts`) and mounts one poller for the
  chat (`features/chat/runtime/job-watch-poller.tsx`). While a watch is unsettled
  it asks the jobs route on the shared schedule in `apps/web/src/lib/poll-schedule.ts`
  (2, 5, then 10 seconds), waits while the tab is hidden, resumes from the page's
  own watches after a reload and stops once every job has settled. A refusal, an
  answer that is not the contract or two hours without a change stop it and the
  card asks for a reload. When a job settles while the chat is open the owner's
  chat is marked viewed and the page is read again. The card
  (`components/job-status-card.tsx`) draws the steps as icon and words and an
  ended search as Done, Stopped or Failed with its reason, says each change
  once through one live region that stays mounted, and links only to the Role's
  Candidates tab.
- The pack panel keeps its place in the conversation URL. `pack`, `role` and
  `call` name the run, its Role and the tool call whose card opened it, `tab` is
  `matches`, `near_misses`, `approved` or `rejected`, and `candidate` is a result
  id. Opening and closing push a history entry, so Back closes the panel, and a
  tab or candidate change replaces the entry, so a reload reopens in place
  (`apps/web/src/features/chat/pack-panel-url.ts`). An invalid `pack`, `role` or
  `call` leaves the panel closed.
- The chat home's "Waiting on you" (`chat-waiting-data.ts`) lists the Member's
  finished candidate packs from `private.list_agent_waiting_jobs`, the unread
  triage replies and the open operator tasks (where Slack client decisions
  arrive), on one database handle. The triage read runs only when the triage
  inbox gate is open. The tasks count adds the Slack read when Slack client
  approval is open and the LinkedIn sender task read when that gate is open, so
  a closed gate shows nothing. With both open, either failed read makes the
  tasks group unavailable. The two counts come from
  `components/product/shell-badge-reads.server.ts`, which the shell badges route
  shares. A group whose read failed adds no item and the list says that some
  items could not be loaded, rather than claiming nothing is waiting. Failed and
  stopped searches are not listed; they show only as the chat's unread mark and
  their card.
- The sidebar's unread mark comes from the workspace layout's data. `ChatShell`
  treats the open chat and the chats opened since that data last changed as read.
- Conversation changes (`conversation-actions.ts`) pass the version the Member
  saw, so a change made elsewhere is refused. The actions revalidate the workspace
  layout after a write or conflict to refresh the sidebar and conversation. After
  a turn the live view hands over to the saved turn when the page is read again.
  A saved turn that is still running and is not streaming in this tab is polled
  every two seconds.

Layouts:

- `layout.tsx` is the root: intl provider, theme provider, tooltip provider, font
  and metadata from the `App` catalog.
- `v2/layout.tsx` is the shell of the UI preview. It defines its own Figtree and
  Fraunces font variables and renders the sidebar. The sidebar's held-reply count is
  `sampleHeldReplyCountPlaceholder` from `features/v2/shell/`, a sample value until
  the Triage screen is wired. The layout imports no auth, database, workflow or
  sample-data code.
- `(workspace)/layout.tsx` checks the active Member and loads their recent chats.
  `ChatShell` stays mounted across chat, companies, roles, settings, tasks and
  triage. The sidebar keeps its search and More state across workspace
  navigation. Archived chats, search and further pages use the conversation
  list route. The layout also mounts the Member's sequence draft provider.
- The workspace layout reads the Triage and Tasks badge counts when their gates
  are open. More includes each of these links only when its gate is open. The
  shared sidebar requests both counts with one `fetch` to `/api/shell/badges` on
  each pathname change when either gate is open. A count from a newer layout
  render replaces an earlier read. A failed read leaves the badge absent. The
  route verifies the Member once and opens one database handle for the enabled
  reads. The request runs independently of the router's action queue. The Tasks
  gate is open when either the Slack or the LinkedIn sender task source is open.
- `(role-tabs)/layout.tsx` loads the Role workspace, calls `notFound()` on
  `not_found` and renders the header.
- State files: `loading.tsx`, `error.tsx`, `global-error.tsx`, `not-found.tsx`.
  `(role-tabs)/loading.tsx` draws the tab body under the Role header while a
  tab loads. The Sourcing tab has none: its own Suspense boundary shows the
  landing's skeleton.

`apps/web/src/proxy.ts` replaces middleware. Its matcher excludes static assets,
`/api/health`, `/api/ready` and `/api/slack/events`. It refreshes the session with
`refreshProxySession` (`apps/web/src/lib/supabase/proxy-session.ts`), returning
`authenticated`, `anonymous` or `unavailable`. For protected routes, unavailable
is 503 and anonymous redirects to `/login` or returns JSON 401 under `/api`.
The public home and `/privacy` are reachable in every session state. The proxy is an optimistic
check. The authoritative Member check runs on the server.

## Authentication and membership

- Sign-in is Google only. `signInWithGoogle` in `apps/web/src/lib/auth/actions.ts`
  starts PKCE OAuth and validates the returned authorize URL strictly before
  redirecting.
- A Supabase Auth hook, `private.before_user_created`, refuses signup unless the
  email matches an active Member. See
  [roles-companies-and-brains.md](roles-companies-and-brains.md).
- The callback (`apps/web/src/app/auth/callback/route.ts`) parses exact query keys,
  exchanges the code with deferred cookie writes, requires a verified Google
  identity (`apps/web/src/lib/auth/google-identity.ts`), binds the first login and
  authorizes the active Member. Success redirects to `/dashboard`. Any failure
  signs out locally and redirects to `/not-authorized`. A visit to `/login`
  with a session also redirects to `/dashboard`, where the Member guard runs.
- Guards in `apps/web/src/lib/auth/require-member.ts`: `readActiveMember`
  (session check, claims check, Member check, answered as `active`,
  `unauthenticated`, `forbidden` or `unavailable`), `requireActiveMember` (the
  same check with redirects) and `requireMember` (shell identity only, projected
  from `requireActiveMember`). Pages use `requireMember`. Actions and loaders use `requireActiveMember`. The chat turn route uses
  `readActiveMember` so it can answer JSON 401, 403 or 503.
- The public home and the `/landing-assets` route serve files from `landing-page`.
  The home presents Provena as a recruiting firm. `/intelligence` serves the
  earlier talent-intelligence page from `landing-page/intelligence`, with its own
  stylesheet, script and `Product.IntelligenceLanding` copy, so the two pages
  can change apart. Each route fills the template's `{{key}}` placeholders from
  its message namespace and fails the request if a placeholder has no message.
  The footer links to `/privacy` and, for sign-in, to `/login` for every visitor. Both
  public page responses are private and uncached and contain no Member data.
  The login route handles the redirect for signed-in Members.
- The home's "Start a search" form and the intelligence page's waitlist both
  accept anonymous submissions through [search request intake](#search-request-intake).
  A submission does not grant Member access.
- The session check calls `getClaims()`. With asymmetric signing keys it verifies
  the signature against the cached JWKS and the expiry locally, with no Auth
  network call while the token's signing key is in the cache. With symmetric keys,
  as on the local stack, or a token without a key id, the client falls back to a
  server round trip and the success diagnostic carries the code
  `AUTH_SYMMETRIC_FALLBACK`.
- `parseVerifiedGoogleClaims` (`apps/web/src/lib/auth/google-identity.ts`) then
  requires the audience, role, a non-anonymous user, a Google-only provider, a
  verified matching email and a session id. The signing keys come from the
  configured Auth URL, so the token is bound to this project without an issuer
  comparison. A failure reports the content-free code `AUTH_CLAIMS_INVALID` and
  redirects to `/not-authorized`. The Member lookup `private.find_active_member`
  stays the authorization source of truth.
- The verified Member is memoised per HTTP request in a `WeakMap` keyed by the
  request's `headers()` object. A Server Action and the re-render after it share
  one request, so they verify once. Without a request store the check runs on every
  call.
- Revoking a Member or deleting its Auth user fails closed on the next request,
  because every request rechecks the Member. Revoking an Auth session or banning a
  user without touching the Member stays valid until the access token expires,
  because local verification does not ask Auth.
- `apps/web/src/lib/auth/route-authorization-policy.test.ts` pins the rules: every
  page except the two auth pages and those under `v2/` calls `requireMember`, a
  page under `v2/` imports a `-data` loader and carries the Member guard if and only
  if the test's `wiredV2Pages` set lists it (the set is empty today), an unlisted
  page contains neither `requireMember` nor a backend import (see below), the
  `route.ts` inventory is exact, `requireActiveMember` runs before params, query and database in the
  status, candidate detail, badges and Company logo routes, the domain
  suggestions route calls `requireActiveMember` before it reads the body or calls
  workflows, the Slack handler checks gate, bounded body, signature, parse and
  store in that order, the chat turn handler checks Member, origin, content type,
  body, model key and database in that order, and the `"use server"` module
  inventory is exact with a `requireActiveMember` call in each listed exported
  action.
- Every `/v2` page is behind the proxy's verified session check like every other
  non-public path. An unwired page is a sample-data preview: it calls no
  `requireMember`, so a Member revoked while their session is still valid can
  open its synthetic screens and nothing else. A wired page calls `requireMember`
  like any workspace page, and its loader and actions call `requireActiveMember`.
  The backend boundary is described under [/v2 screens](#v2-screens).
- Test users are synthetic. No Google account is involved.
- `apps/web/e2e/synthetic-member-session.ts` inserts a Google identity, an
  active Member and a password, then turns a password grant into session
  cookies. It accepts only the local Supabase URL.
- The browser suites use it through `apps/web/e2e/authenticated-test.ts`.
- `pnpm agent:session` uses it to sign an agent into the local app, and
  `pnpm agent:session:end` removes that Member.

## Feature module pattern

Directory `apps/web/src/features/<area>/`.

| File kind                    | Role                                                                          |
| ---------------------------- | ----------------------------------------------------------------------------- |
| `*-actions.ts`               | `"use server"` and `server-only`. Each exported action re-authenticates.      |
| `*-action-state.ts`          | Serializable result unions for `useActionState`. No server imports.           |
| `*-data.ts`                  | `server-only` loaders returning `ready`, `unavailable` or `not_found` unions. |
| `*-view-model.ts`            | Pure projections from application types to UI props, unit tested.             |
| `*.server.ts`                | Server-only helpers that are not actions, such as gate readers.               |
| `components/`                | Components with colocated tests.                                              |
| `*-browser-contract.test.ts` | Pins Playwright suite config: ports, gates, spec ownership.                   |

Worked example: `apps/web/src/features/company-brain/company-brain-actions.ts`.

1. The action is `"use server"` with signature `(previousState, formData)`.
2. `requireActiveMember()` yields the actor.
3. `exactInput(formData, allowedKeys)` rejects extra, missing or repeated keys,
   then a `.strict()` Zod schema validates the values.
4. `correlationId = randomUUID()` is minted per command, not taken from headers.
5. `createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" })` returns
   a per-call facade over the web server's shared pool.
6. The application use case runs. `catch` maps to `unavailable` and `finally`
   closes the facade. Closing leaves the pool open.
7. The outcome maps to a result: `forbidden` redirects to `/not-authorized`,
   `not_found` and `conflict` become error states.
8. On success it calls `scheduleCommittedOutboxWake`, then `revalidatePath`, and
   returns a frozen success state.

### /v2 screens

`/v2` code reaches the backend only through two kinds of file directly inside
`apps/web/src/features/v2/<area>/`. Every other `/v2` file keeps the preview rules.
`apps/web/src/features/v2/boundary.test.ts` runs
`apps/web/src/test/policies/v2-boundary-policy.ts` over every file under
`app/v2` and `features/v2` and fails on any breach.

| File kind                        | May import                                                                                                                                                            | Rules                                                                                                                                                                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `<name>-data.ts` (loader)        | The preview imports plus `server-only`, `node:crypto`, `@provena/application`, `config/web-server`, `database`, `domain`, `contracts` and `@/lib/auth/require-member` | Starts with `import "server-only"`, has no directive, exports only async functions and types. Each function awaits `requireActiveMember()` at the top level of its body, outside `try` and before `createDatabase`.      |
| `<name>-actions.ts` (action)     | The loader imports plus `@/server/a2-outbox-wake`                                                                                                                     | Starts with `"use server";` then `import "server-only"`, imports `zod`, exports only `export async function`. Each function is guarded as a loader is.                                                                   |
| `page.tsx` under `app/v2`        | The preview imports plus `@/lib/auth/require-member`                                                                                                                  | May value-import a loader. A page that imports a loader imports no sample data. A wired page is listed in `wiredV2Pages` and calls `await requireMember();`.                                                             |
| Components, hooks, state, layout | The preview imports                                                                                                                                                   | Import a loader with `import type` only, so nothing server-side is bundled. May import an action, whose export is a server action reference. No `@provena/*` import, even type-only, no `fetch` or other network client. |
| Tests                            | The preview imports plus Vitest, Testing Library, `node:*` and `@/test/*`                                                                                             | A loader or action test may also import the loader imports, so `vi.mock` targets resolve.                                                                                                                                |

No file under `/v2` is a Route Handler, and `app/v2/layout.tsx` and the files in
`features/v2/sample-data/` stay out of a loader or action. A file named `-data` or
`-actions` anywhere else under `/v2`, or with a `.tsx` extension, fails the scan.
`features/v2/sample-data/` and `features/v2/kit/` hold no boundary files.

A loader returns a frozen union a page can draw in full: `ready` with plain,
serialisable view data, `empty` when the read succeeded and found nothing,
`unavailable` when the read failed or the actor was refused, and `not_found` where
a record is addressed. A failed read never renders as an empty list. A wired
screen drops its `?state=` preview and covers those states with component tests on
fixtures. The remaining screens keep their sample data until they are wired.

| Route                                                    | Data source                        |
| -------------------------------------------------------- | ---------------------------------- |
| `/v2`                                                    | Sample data                        |
| `/v2/chat`                                               | Sample data                        |
| `/v2/clients`                                            | Sample data                        |
| `/v2/companies`, `/v2/roles`                             | Redirect to `/v2/clients`, no data |
| `/v2/sourcing`                                           | Sample data                        |
| `/v2/candidates`                                         | Sample data                        |
| `/v2/outreach`                                           | Sample data                        |
| `/v2/triage`                                             | Sample data                        |
| `/v2/metrics`, `/v2/database`, `/v2/mcp`, `/v2/settings` | Sample data                        |

## Features map

| Feature directory              | Surface                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `features/companies`           | Register, Company page, logo upload, manual suppression, Slack channel card, LinkedIn sender incidents card.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `features/chat`                | Chat shell (sidebar, home, conversation view, details panel, loaders, `conversation-actions.ts`), the component kit (tool result renderer, view models, notices, proposal card shell, side panel, stored call mapper, suppression gate that offers a contact action only for a checked person who is not suppressed) and `runtime/`: `turn-request.ts`, `turn-stream.ts`, `turn-client.ts`, `use-agent-turn.ts`, `stop-agent-turn-actions.ts`.                                                                                                                           |
| `features/company-brain`       | Panel, editor, start, retry, refresh, edit actions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `features/autonomous-sourcing` | Beta page, Role switch, Role page with cycle panel, company list, Searches list, Review queue, Activity page with the cap form and the Metrics pages, loaders, actions. See [autonomous-sourcing.md](autonomous-sourcing.md), [autonomous-sourcing-cycle.md](autonomous-sourcing-cycle.md), [autonomous-sourcing-personas.md](autonomous-sourcing-personas.md), [autonomous-sourcing-review.md](autonomous-sourcing-review.md), [autonomous-sourcing-activity.md](autonomous-sourcing-activity.md) and [autonomous-sourcing-metrics.md](autonomous-sourcing-metrics.md). |
| `features/market-signals`      | Market signals page and company page, the listing day dialog and action, the score and signal components, loaders. See [market-signal-screens.md](market-signal-screens.md).                                                                                                                                                                                                                                                                                                                                                                                             |
| `features/roles`               | Dashboard, create dialog, Role workspace, Role Brain, sourcing, candidate decisions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `features/outreach`            | Members, publish, enrichment retry, sequence, sending setup, review, launch, LinkedIn authoring and account setup.                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `features/settings`            | Member allowlist and read-only loaders.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `features/tasks`               | Operator task list from Slack and LinkedIn sender sources, dismiss, restore, badge.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `features/triage`              | Inbox, decisions, drafts, submission and unmatched handling. Three gates.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

Details are in the subsystem docs: [roles-companies-and-brains.md](roles-companies-and-brains.md),
[sourcing.md](sourcing.md), [agent-chat.md](agent-chat.md),
[outreach-and-sending.md](outreach-and-sending.md), [triage.md](triage.md).

## Data access rules

- All product data goes through `createDatabase(url, {runtime})`. Runtimes are
  `web`, `web-readiness` and the `slack-interaction` profile. Every helper
  opens a facade, calls the use case and closes it. The `web` runtime reuses one
  pool per server instance. Readiness and the `slack-interaction` profile build
  a private pool per call. See [database-access.md](database-access.md).
- `apps/web/eslint.config.mjs` allows only `@provena/config/web-public`,
  `web-server` and `web-readiness`, and only ingress, Slack interactive, Slack
  compose, campaign copy ingress, `jd-extraction` and `slack/image-check`
  integration subpaths. `jd-extraction` is limited to
  `apps/web/src/server/job-description-resolver.ts` and banned in Client
  Components. `slack/image-check` is limited to
  `apps/web/src/server/slack-card-image-check.ts`. It bans `@provena/*/src` and generated imports,
  `@provena/testkit`, computed dynamic imports and re-exports of integrations.
- Synchronous external calls from web: the credentialless job description fetch
  (`apps/web/src/server/job-description-resolver.ts`), the Submit card image check
  (`apps/web/src/server/slack-card-image-check.ts`), Slack interactive responses
  from the ingress route, and the sending-orders call
  (`apps/web/src/lib/workflows/sending-orders-client.ts`) with a short timeout and
  a strict response schema. It never throws and a fault returns `unverified`.
- The chat's proposal card has three Server Actions in
  `apps/web/src/features/chat/proposal-actions.ts`: load its live state, confirm
  and dismiss. Each re-checks the active Member and takes
  exact form keys. Confirm is the only caller of the confirmation subpath of
  `@provena/agent-tools`: it reads the runtime gates from configuration, runs
  `executeProposedAction` and wakes the outbox for a run it requested. The
  model has no path to it. ESLint bans the subpath outside that file, bans
  `@provena/application/agent-proposal-confirmation` throughout the web app, and
  bans the file everywhere except the chat components under
  `apps/web/src/features/chat/components/`. While another click holds the
  proposal, or after a read that failed, the card looks again with a backoff from
  2 to 30 seconds and gives up after 90 seconds; a card the Member has seen
  survives one failed read.
- The outbox wake is `apps/web/src/server/a2-outbox-wake.ts`. See
  [background-jobs.md](background-jobs.md).
- The Role Brain transcript upload uses Storage through
  `apps/web/src/server/role-brain-transcript-storage.ts`.
- A Company logo is stored in Postgres, not Storage. The route
  `apps/web/src/app/api/companies/[companyId]/logo/route.ts` serves it with the
  stored media type, `nosniff` and a same-origin resource policy. Its
  `Content-Security-Policy` is `default-src 'none'; sandbox`. Like every
  signed-in response it is `private, no-store`, so `?v=` in the avatar URL only
  makes a replacement re-render. Refusals are 403, 404 or 503. See
  [roles-companies-and-brains.md](roles-companies-and-brains.md).

## Design system and i18n

- Primitives are shadcn components on Base UI in `apps/web/src/components/ui/`.
  Product components are in `apps/web/src/components/product/`.
- `apps/web/src/app/globals.css` (Tailwind) maps semantic colour tokens as
  `--color-*`, with light values in `:root` and dark in `.dark`. The palette
  follows the public landing page: cool white surfaces, navy text and sidebar,
  and one slate-blue accent. It is the same in every environment. Staging and
  local show a badge under the sidebar wordmark and beside the phone header's,
  named from `NEXT_PUBLIC_APP_ENV` by
  `apps/web/src/design-system/environment-accent.ts`.
  Type roles are `type-*` utilities such as `type-page-title`, `type-body` and
  `type-label`. Explicit `text-sm` and `text-xs` compatibility sizes exist.
- Text uses Figtree (`font-sans`). Page, display and brand titles use Fraunces
  (`font-display`), as the landing page's headlines do. The root layout imports
  both Fontsource stylesheets, which cover Latin and Latin Extended.
- The `/v2` preview adds `--v2-*` colour tokens, `type-v2-*` type roles and the
  `font-v2-sans` and `font-v2-serif` families. They have the same value in every
  environment, so the preview keeps one green accent and shows the environment as
  a badge.
- `apps/web/src/design-system/colour-registry.ts` groups specimens, with label keys
  typed against `apps/web/messages/en.json`. `/dev/design-system` renders it.
- Policy tests: `apps/web/src/test/policies/colour-policy.test.ts` audits CSS, TSX
  and SVG for raw colours, palette utilities and registry drift. Raw colours are
  allowed only in the `:root` and `.dark` token blocks, so a block that recolours
  one environment fails it, and
  `apps/web/src/design-system/environment-accent.test.ts` checks that no such
  block exists.
  `localized-copy-policy.test.ts` runs the real ESLint config to prove raw JSX text
  and text-like props are rejected.
- i18n uses next-intl with the single locale `en`, in `apps/web/src/i18n/`. The
  catalog is `apps/web/messages/en.json`. Tests `catalogs.test.ts` and
  `catalog-usage.test.ts` check completeness, ICU validity and that every key is
  written once and rendered somewhere.
- Accessibility: `apps/web/e2e/accessibility.ts` runs axe with WCAG A and AA rules
  through WCAG 2.2 AA. `apps/web/e2e/landmarks.ts` provides landmark locators.

## Observability

- `apps/web/src/observability.ts` creates the logger. Successful sourcing reads
  are sampled on hosted environments.
- `contextFromHeaders` in `packages/observability/src/index.ts` accepts validated
  request and correlation ids or generates UUIDs. Commands mint their own
  correlation ids, persisted with the command and outbox event.
- Sentry: `apps/web/src/sentry.server.config.ts` and
  `apps/web/src/instrumentation-client.ts` scrub events and send no default PII.
  The browser also traces page loads and navigations with
  `browserTracingIntegration`, sampled by `NEXT_PUBLIC_APP_ENV` (production 0.2,
  staging 1, otherwise 0), every `dataCollection` category off, and
  `scrubSentryTransaction` and `scrubSentrySpan` removing queries, fragments,
  UUIDs and element selector attributes before send.
- `apps/web/src/instrumentation.ts` registers OpenTelemetry on the Node runtime
  with `createTraceRedactionProcessor` from `@provena/observability/trace-redaction`.
  It tags spans with the release and environment, names database spans after the
  called `private.`, `app.` or `public.` function, names outbound HTTP spans after
  client, method and host, and strips query strings, other `db.*` attributes
  and exception messages. Export runs only when both OTLP names are set. See
  [operations-and-infrastructure.md](operations-and-infrastructure.md).
- The client-bundle scan `scripts/architecture/verify-web-client-bundle.ts` proves
  the generated first-name table never reaches a client chunk. It is not a secret
  scan. Secret separation is `import "server-only"`, the `web-public` subpath and
  `assertWebDeploymentBoundary` in
  `packages/config/src/internal/environment-boundary.ts`.

## Testing

- Vitest runs in jsdom over `apps/web/src/**/*.test.{ts,tsx}`. `renderWithIntl` in
  `apps/web/src/test/render-with-intl.tsx` wraps with the English catalog and
  throws on a missing key.
- Playwright configs `apps/web/playwright*.config.ts` share
  `apps/web/playwright.shared.ts`: Chromium, one worker, provider overrides on
  every server. See [testing-and-quality-gates.md](testing-and-quality-gates.md).
- CI smoke selects named specs through `scripts/ci-browser-smoke.sh`.

## Build and deploy

- `apps/web/next.config.ts` sets a server action body size limit, typed routes,
  `transpilePackages` for the runtime workspace packages, the next-intl plugin and
  `withSentryConfig`, which pins the Sentry release to `APP_VERSION`.
- Provider-free build: root `build:test` runs `scripts/test/run-provider-free.ts`.
- `apps/web/vercel.json` sets the framework, region, build command, frozen install
  and disables Git deployments. Deploys come from GitHub Actions. See
  [operations-and-infrastructure.md](operations-and-infrastructure.md).
- Environment classes: browser (`web-public`), server (`web-server`), readiness
  (`web-readiness`). Release-only names are forbidden at runtime and worker-only
  names are forbidden in hosted web.

## Known gaps

- The `[companyId]` route parameter holds a slug.

## Search request intake

1. The public waitlist form posts a name, email address and optional company website
   to `/api/search-requests`. The endpoint also accepts earlier email-only signups and full search briefs.
   It checks the request origin, limits the body size and rejects fields outside
   the submitted format. The dialog shows a receipt or an error.
2. The web database role can enqueue submissions. Reading contact details for
   delivery requires a worker claim. Both formats share the same hourly total
   and per-email limits. Repeating a submission identifier with the same data
   returns the existing receipt.
3. The intake function writes the submission and an identifier-only outbox event
   in one transaction. Workers declare whether they can read waitlist signups
   when they claim a row. The legacy claim function selects only full search briefs.
4. The workflow checks that the configured Slack channel is private and unshared
   before posting the submitted fields as plain text. It records Slack's receipt.
   An uncertain send is terminal. A periodic sweep picks up pending submissions
   after a rate limit expires or a missing channel is configured.
   `SLACK_SEARCH_REQUEST_CHANNEL_ID` and the Slack bot token are worker-only.
