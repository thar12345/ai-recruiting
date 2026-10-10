# Route Handler order

Contents: choosing the kind, proxy, human route order, provider ingress order, operational routes, tests.

Read `apps/web/node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/route.md` first. `params` is a Promise. `after` from `next/server` runs work once the response is sent (`apps/web/node_modules/next/dist/docs/01-app/03-api-reference/04-functions/after.md`).

## Pick the kind

| Kind             | Example                                                                                         | Who proves identity                       |
| ---------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------- |
| Human, session   | `apps/web/src/app/(workspace)/roles/[roleId]/outreach/exports/[exportId]/route.ts`              | `requireActiveMember()` inside the route  |
| Provider ingress | `apps/web/src/app/api/slack/events/route.ts` and `apps/web/src/app/api/slack/events/handler.ts` | A signature over the raw body             |
| Operational      | `apps/web/src/app/api/health/route.ts`, `apps/web/src/app/api/ready/route.ts`                   | None for health, a bearer token for ready |
| Auth callback    | `apps/web/src/app/auth/callback/route.ts`                                                       | The one-time code in a strict query       |

## The proxy is a first gate, not the only gate

`apps/web/src/proxy.ts` redirects or rejects anonymous requests for every path except static assets, `/api/health`, `/api/ready` and `/api/slack/events`. Its `config.matcher` repeats those exclusions. A route must still authenticate itself.

A new machine-to-machine route needs a deliberate change to `operationalPaths` or `providerIngressPaths`, the `matcher`, and `apps/web/src/proxy.test.ts`. Treat that as a security review item and say so in the PR. A human route needs no proxy change.

## Human route order

From the export route:

1. `const actor = await requireActiveMember();` first. The policy test checks this runs before `await context.params` and before `database = createDatabase(`.
2. Parse `await context.params` with a strict schema (`z.strictObject({ roleId: z.uuid(), exportId: z.uuid() })`). A failure is a 404 with no body.
3. Open the database in `try`, using `createDatabase(loadWebServerConfig().databaseUrl, { runtime: "web" })`.
4. Call application or database methods with `{ actorAuthUserId: actor.authUserId, actorMemberId: actor.id }`. Map `actor_forbidden` to 403, missing to 404, an unreadable dependency to 503.
5. `catch` returns 503. `finally` closes with `.catch(() => undefined)`.
6. Every refusal carries `Cache-Control: private, no-store`. Downloads add `X-Content-Type-Options: nosniff`.

## Provider ingress order

From `apps/web/src/app/api/slack/events/handler.ts`, function `handleRequest`. The order is a security property:

1. `dependencies.loadConfig()`. A throw is 503 `configuration_unavailable`.
2. Gate: `!config.slackClientApprovalEnabled || signingSecret === undefined` is 503 `gate_closed`. Nothing is read from the body before this.
3. `await readBoundedBody(request, maximumSlackRequestBodyBytes)`. Too large is 413, invalid UTF-8 is 400.
4. `verifySlackSignature(secret, { signature, timestamp }, body.bytes, now)` over the exact bytes. Failure is 401 and stores nothing.
5. `parseSlackRequest({ contentType, rawBody })`, then a `switch` on `parsed.kind` that ends in `unreachable(parsed)` so a new kind fails to compile.
6. Event callbacks go to `acceptEventCallback`: create the store (503 on failure), `store.acceptSlackEvent({ ... payloadSha256 ... })`, answer 202, `finally` close. A revoked connection is still 202 so Slack keeps delivering.
7. Interactions in `apps/web/src/app/api/slack/events/interactions.ts` commit a decision (`recordSubmissionDecision`) before the acknowledgement. Only then `deps.scheduleOutboxWake({ correlationId, outboxEventId })`, wrapped so a wake failure never turns a commit into a refusal.
8. After `handleRequest`, log one content-free line: elapsed ms, event type, outcome, reason. Never the body, a provider id or a secret.

Also:

- Responses are empty bodies with `Cache-Control: no-store`, except the URL verification challenge.
- Dependencies (config, store, clock, id source, `schedule`) are injected through a factory so tests run without a network. `route.ts` stays short: `runtime = "nodejs"`, `dynamic = "force-dynamic"`, `maxDuration`, a `handle` built with `schedule: (task) => after(task)`, and a `POST` that calls it.
- The policy test forbids importing `@provena/integrations/slack/execution` in `handler.ts`. Web may import only the `ingress`, `slack/interactive` and `slack/compose` subpaths (`apps/web/eslint.config.mjs`).

## Operational routes

- `health` returns a fixed JSON body with `Cache-Control: no-store` and reads nothing.
- `ready` loads `loadWebReadinessConfig()`, compares the bearer token with `timingSafeEqual` over SHA-256 digests, checks schema compatibility through `createDatabase(..., { runtime: "web-readiness" })`, closes the handle, and logs failures with `webLogger`. It wraps work in `runWithObservabilityContext(contextFromHeaders(request.headers), ...)`.

## Waking background work from a route

Persist the outbox row in the command first, then call `scheduleCommittedOutboxWake({ correlationId, outboxEventId })` from `apps/web/src/server/a2-outbox-wake.ts`. It validates the envelope, schedules with `after`, and sends `provena/outbox.scan.requested.v1` with identifiers only. It logs and returns on any failure because the dispatcher sweep owns recovery. Never send message bodies or profile data in the event. Hand off to `adding-an-inngest-function` for the consumer.

## Tests

- First line `// @vitest-environment node`.
- Ingress: a table of refusals proving nothing is stored (`apps/web/src/app/api/slack/events/handler.test.ts`).
- Export route order is checked as source order by the policy test, so keep `await requireActiveMember()` textually first.
- Operational route: `apps/web/src/app/api/ready/route.test.ts` mocks config and database.
