# Provena OS TypeScript Architecture

**Status:** Accepted target contract; both deployables and the workspace/config/import boundaries are implemented across the live feature-owned slices through A3 Company Brain. Remaining target behavior and fixture/live route status are owned by the README and feature contracts.<br>
**Last updated:** September 17, 2026<br>
**Authority:** [MVP PRD](./PRD.md), then accepted [ADRs](./adr/README.md)

This document makes the TypeScript modular-monolith boundary executable. A new engineer should be able to scaffold packages, place code, and review imports without inventing another architecture.

Sections describing business commands, Slack/providers, outbox
delivery, or business workflow behavior are contracts for the full-stack feature
that owns that capability. The checked Auth and Member-administration slices
provide normalized Member identity types, application authorization, binding and
allowlist operations, protected database adapters, SSR session handling,
callback/actions, continuing page guards, and the authoritative Settings member
surface. Later A2–A3 slices follow the same domain/contract/application port,
database/integration adapter and thin-app composition boundaries; their current
behavior belongs in the feature contract rather than this package map. A
remaining target file or route shown below should not be created early merely
to satisfy this document.

## Target repository tree

Keep deployables thin and move reusable business behavior into workspace packages.

```text
provena-os/
├── apps/
│   ├── web/                         # existing Next.js operator app and signed ingress
│   │   ├── src/app/
│   │   ├── src/instrumentation.ts   # Node OTel + server Sentry composition
│   │   ├── src/instrumentation-client.ts
│   │   ├── src/features/            # UI composition by product surface
│   │   ├── src/components/ui/       # shadcn/ui primitives
│   │   ├── src/components/product/  # shared shell and product composition
│   │   ├── messages/en.json         # sole runtime interface-copy catalogue
│   │   ├── src/lib/auth/
│   │   ├── src/lib/supabase/
│   │   ├── src/server/actions/      # thin authenticated Server Actions
│   │   ├── src/server/routes/       # thin Route Handler composition
│   │   └── src/proxy.ts             # one optimistic Auth/route-session proxy
│   └── workflows/                   # Next.js service deployed separately on Vercel
│       ├── src/app/api/health/route.ts
│       ├── src/app/api/ready/route.ts
│       ├── src/app/api/inngest/route.ts
│       ├── src/instrumentation.ts   # Node OTel + server Sentry composition
│       └── src/inngest/
│           ├── client.ts
│           ├── infrastructure-canary.ts
│           └── ...                   # registered feature workers and dispatchers
├── packages/
│   ├── application/                 # use cases, commands, ports, unit-of-work contract
│   ├── config/                      # runtime-specific Zod environment schemas
│   ├── contracts/                   # transport/event schemas and serializable DTOs
│   ├── database/                    # server-only Prisma client and repository adapters
│   │   ├── prisma/schema.prisma
│   │   └── src/generated/
│   ├── domain/                      # pure business state, rules, values, errors
│   ├── integrations/                # server-only provider adapters and signature verification
│   │   └── src/outreach/execution.ts   # provider-neutral send/stop/reconcile/probe contract
│   ├── observability/               # logger, tracing, Sentry, correlation context
│   └── testkit/                     # synthetic factories, fakes, clocks, contract harnesses
├── supabase/
│   ├── config.toml
│   ├── migrations/
│   ├── seeds/
│   └── tests/
├── scripts/                         # checked-in verification and release helpers
├── .github/workflows/
├── tsconfig.base.json
├── tsconfig.next.json
└── tsconfig.node.json
```

Do not add a service for each product domain. Companies, Roles, sourcing, outreach, Triage, and submissions remain modules in one application and one database. `apps/workflows` is a deployment/credential boundary, not a second business system.

## Package dependency rules

| Package or app           | May import                                                                                                                                                                                                                                       | Must not import                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `packages/domain`        | TypeScript standard library                                                                                                                                                                                                                      | React, Next.js, Prisma, Inngest, provider SDKs, environment variables         |
| `packages/contracts`     | Zod and domain value types that contain no behavior                                                                                                                                                                                              | Prisma types, provider SDK response types, Next.js                            |
| `packages/application`   | `domain`, `contracts`; ports defined in this package                                                                                                                                                                                             | Prisma, Next.js, Inngest, Slack/OpenAI/provider SDKs                          |
| `packages/database`      | `application` repository ports, `domain`, generated Prisma client                                                                                                                                                                                | React, Next.js, provider SDKs                                                 |
| `packages/integrations`  | `application` ports, `contracts`, `domain`, provider SDKs                                                                                                                                                                                        | React, Next.js, direct UI imports                                             |
| `packages/config`        | Zod                                                                                                                                                                                                                                              | Product modules and deployable code                                           |
| `packages/observability` | OpenTelemetry context, Pino, safe Sentry event scrubbing                                                                                                                                                                                         | Domain decisions or provider-specific business behavior                       |
| `packages/testkit`       | Any package's public test contract                                                                                                                                                                                                               | Production deployables importing `testkit`                                    |
| `apps/web`               | public exports from `application`, `contracts`, `database`, `config/web-*`, `observability`, web components, `@provena/integrations/<provider>/ingress`, and the exact server-only `@provena/integrations/jd-extraction` composition in ADR 0007 | workflow functions, other execution adapters, or an integrations package root |
| `apps/workflows`         | public exports from all server packages and `config/workflows`                                                                                                                                                                                   | React UI or browser-only modules                                              |

Enforce these rules with package `exports`, ESLint `no-restricted-imports`, and a pinned dependency-cruiser configuration in `pnpm check`; dependency-cruiser is the single repository graph/cycle tool. Cross-package imports use declared `@provena/<package>` subpath exports, never another package's undeclared `src/` or generated-file path. `@provena/config` and `@provena/integrations` intentionally have no root export. Within an app, its existing `@/*` alias is allowed.

[ADR 0007](./adr/0007-bounded-web-document-extraction.md) permits the JD
resolver only in its designated `apps/web/src/server` composition module. The
exception is credentialless, read-only, bounded, and server-only; it does not
permit another integration execution subpath, a Client Component import, or
access to workflow/provider credentials.

## Toolchain and compiler contract

- Keep Node.js and pnpm at the exact repository-pinned versions. Do not use a global package manager to mutate the lockfile.
- Workspace packages are source-export private packages: package `exports` point at reviewed `.ts` entry points, and both Next.js apps list them in `transpilePackages`. There is no checked-in `dist/`, package build pipeline, or project-reference emit graph.
- `@provena/domain/first-name-gender` is the one domain subpath. It carries
  a large generated name table and is deliberately absent from the domain
  barrel, which Client Components import. A dependency-cruiser rule allows
  only the checklist evaluator to import it, and the provider-free web build
  fails if the table's marker appears in a client chunk.
- Every package has a `tsconfig.json` extending the appropriate root config and a `typecheck` script that runs `tsc --noEmit`. Root typecheck runs all package/app checks. Repository scripts execute TypeScript through pinned `tsx`.
- `tsconfig.base.json` enables `strict`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `useUnknownInCatchVariables`, `noImplicitOverride`, `noFallthroughCasesInSwitch`, `isolatedModules`, and `verbatimModuleSyntax`.
- `tsconfig.next.json` owns Next.js/DOM/bundler settings. `tsconfig.node.json` targets the repository's Node runtime and has no DOM library.
- Packages expose ESM source only and declare `"type": "module"`. Use explicit type-only imports. Never depend on CommonJS-only global state.
- Pin framework, infrastructure, data-access, security, and other
  version-sensitive production dependencies exactly. Reviewed UI leaf libraries
  may use intentional compatible ranges; the frozen lockfile remains the exact
  install authority. Dependency upgrades must arrive as isolated, reviewed pull
  requests rather than incidental lockfile churn; configure Renovate or
  Dependabot separately if the team chooses to automate them.
- Root scripts use `pnpm --filter` or `pnpm -r --workspace-concurrency` and remain the documented interface. CI must not call undocumented package internals.

## Runtime rules

All server code uses the Node.js runtime. Do not use the Edge runtime for Prisma, Supabase SSR cookie handling, Slack signature verification, provider SDKs, OpenTelemetry initialization, or Inngest functions.

- Every server-only package begins its public runtime entry point with `import "server-only"`.
- Browser-safe contracts use a separate export such as `@provena/contracts/browser`; a package root that can expose secrets is never imported by a Client Component.
- Add `"server-only"` and `"browser"` export conditions where useful, but do not rely on conditions alone—ESLint and build tests must fail a server-to-client leak.
- Client Components are used only for interaction. Fetch canonical business data in Server Components or authenticated Server Actions.
- Authenticated product routes are dynamic and uncached across users. Do not place user-specific results in a shared Next.js cache.
- Every database/provider Route Handler explicitly exports `runtime = "nodejs"`. Web ingress must complete within its provider acknowledgment budget; durable work moves to the outbox.
- Never use module-level mutable business state, an in-memory queue, or `/tmp` as durable storage. Vercel instances are disposable.

## Domain and application shape

The domain layer owns vocabulary and valid state changes. It returns decisions; it does not write the database or call providers.

```ts
type CommandContext = {
  actor: ActorRef;
  requestId: string;
  correlationId: string;
  idempotencyKey?: string;
  now: Date;
};

type CommandResult<T> =
  | { ok: true; value: T; newVersion: bigint }
  | { ok: false; error: DomainError };
```

Application commands coordinate domain decisions through ports and one unit of work. Names are imperative and business-specific: `approveRoleBrain`, `recordCplReview`, `publishCandidates`, `recordClientDecision`. Avoid generic repositories exposed directly to a route.

A state-changing request follows one sequence:

1. Parse an untrusted transport payload with a Zod schema.
2. Authenticate and authorize its actor.
3. Execute one application command inside a database transaction.
4. Lock or compare `lock_version`, validate the exact state transition, update the current projection, append immutable events/audit, and insert outbox rows.
5. Commit before calling Inngest or a provider.
6. Return a serializable DTO and issue a best-effort outbox wake.

The application layer declares repository, clock, ID, object-storage, provider, and transaction ports. `packages/database` and `packages/integrations` implement them. Tests inject in-memory fakes; production composition roots in each app inject real adapters.

## Database and Prisma boundary

[Supabase Implementation](./SUPABASE_IMPLEMENTATION.md) is authoritative. In TypeScript:

- `packages/database/src/client.ts` constructs Prisma with `@prisma/adapter-pg` and a deliberately small `pg.Pool` from the deployable's runtime URL.
- Export `createDatabase(connectionString, options)` rather than a process-global client. The Next.js composition root may memoize one client per warm instance; tests always own and close their client.
- The server-only entry point exposes schema compatibility, lifecycle operations,
  and feature-owned typed repositories for the checked live slices, not the raw
  Prisma client. Later full-stack features add only their typed repositories and
  transaction boundaries with the first queryable model that needs them.
- Map Prisma rows to domain entities/DTOs at the repository boundary. Generated Prisma enums and provider JSON never become public API contracts.
- Set transaction, statement, lock, and idle-in-transaction timeouts. Provider network calls are forbidden inside feature-owned transaction callbacks.
- SQL migrations under `supabase/migrations/` are the sole DDL authority. `schema.prisma` mirrors queryable `app` relations and never manages `auth`, `storage`, `vault`, roles, grants, or protected functions.
- Use database functions for high-risk atomic commands such as Candidate transitions, webhook acceptance, outbox claiming, suppression checks, and credential access. Prisma calls those functions through reviewed parameterized SQL wrappers; arbitrary raw SQL is prohibited.

## Supabase Auth SSR

Use `@supabase/ssr` for cookie-based Google Auth and keep the files explicit:

```text
apps/web/src/lib/supabase/server.ts       # createServerClient using next/headers cookies
apps/web/src/lib/supabase/proxy-session.ts # refresh/validate and replay cookies/headers
apps/web/src/lib/auth/actions.ts          # Google initiation and idempotent local logout
apps/web/src/lib/auth/require-member.ts   # verified user + current app.members lookup
apps/web/src/app/auth/callback/route.ts   # PKCE exchange, providerless session, member bind, safe redirect
apps/web/src/app/(auth)/login/page.tsx
apps/web/src/app/(auth)/not-authorized/page.tsx
```

There is one root `apps/web/src/proxy.ts`. It preserves the bare production
design-system `404`, operational route contracts, optimistic Supabase claim
verification, cookie refresh, and fixed human/API classifications. English is
fixed in the `next-intl` request configuration and needs no locale-routing
layer.

Rules:

- Google OAuth is the only sign-in method and uses PKCE.
- The callback runs `exchangeCodeForSession(code)`, then re-persists only the
  Supabase access/refresh pair through `setSession()` before binding a Member.
  The verified user returned by that operation is authoritative; Google provider
  tokens from the one-time exchange are never committed to the session cookie.
  Continuing guards use `getUser()` before the current-Member lookup; only the
  optimistic proxy uses verified `getClaims()`. Never trust `getSession()` or an
  unsigned cookie.
- Proxy refreshes session cookies only. It does not make the final authorization decision; pages/actions/routes still call `requireMember()`.
- `requireMember()` verifies provider/email claims, then loads the active Member by both `auth_user_id` and normalized email. It runs on every protected page, Server Action, and human Route Handler.
- The database Before User Created hook is the first allowlist gate; `requireMember()` is the continuing gate. Revocation therefore takes effect without waiting for JWT expiry.
- Redirect destinations are selected from a fixed internal allowlist. Never redirect to an arbitrary query-string URL.
- The current browser receives only HttpOnly Auth cookies and never instantiates a Supabase client or queries `app` business tables. A later authorized private-Storage slice must add and review its browser boundary explicitly.
- Apply private/no-store response headers to any response that refreshes or handles a session.

## Boundary validation and serialization

All untrusted boundaries use runtime schemas:

- forms and Server Actions;
- Route Handler path/query/body data;
- CSV rows and uploaded document metadata;
- provider responses and webhooks;
- AI Structured Output;
- Inngest events and step inputs;
- environment variables.

Put reusable schemas in `packages/contracts/src/<domain>/`. Adapter-only wire schemas stay next to their adapter. Convert wire data into an internal DTO immediately. No provider SDK type crosses the adapter export.

JSON values include `schemaVersion`. UUIDs, URLs, normalized emails, dates, money, and controlled values use explicit schemas. Dates cross process boundaries as ISO 8601 UTC strings; bigint values cross as decimal strings. Treat absent and `null` separately rather than relying on truthiness.

## Error and retry model

Use a discriminated application error taxonomy:

| Kind                           | HTTP behavior                 | Retry behavior                                 |
| ------------------------------ | ----------------------------- | ---------------------------------------------- |
| `validation`                   | `400` or field errors         | Never                                          |
| `unauthenticated`              | `401`/login redirect          | Never                                          |
| `forbidden`                    | `403`/not-authorized          | Never                                          |
| `not_found`                    | `404`                         | Never                                          |
| `conflict` or `stale_version`  | `409`                         | Caller reloads/retries explicitly              |
| `suppressed` or `gate_blocked` | `409` with safe reason        | Never bypass automatically                     |
| `rate_limited`                 | `429` or workflow retry-after | Retry at provider time                         |
| `transient_dependency`         | `503`                         | Retry asynchronously                           |
| `permanent_dependency`         | safe failure state            | Dead-letter/manual task                        |
| `internal`                     | `500` with opaque error ID    | Alert; retry only when operation is idempotent |

Thrown errors never include tokens, raw provider bodies, message content, transcripts, or personal contact data. Convert unknown exceptions at the boundary, attach a correlation ID, and log a redacted structured cause.

## Frontend contracts

The existing frontend policies remain mandatory:

- User-visible interface copy comes from the sole English message catalogue according to [Interface copy](./LOCALIZATION.md). Database/provider values are data, but their surrounding labels and state display names remain catalogue-backed.
- Colours come from the semantic tokens and page/component registry described in [Colour System](./COLOUR_SYSTEM.md). No arbitrary colour strings enter product code.
- shadcn/ui primitives remain in `apps/web/src/components/ui`; shared shell/header/brand composition lives in `apps/web/src/components/product`; screen composition lives with its feature under `apps/web/src/features`.
- Thin App Router pages select a feature screen. The live slices listed in the
  README, including the Role Outreach tab, replace their fixtures with
  authorized Server Component data and Server Actions without embedding
  business logic in the screen. Remaining fixture surfaces still expose only
  layout, empty/loading/status states and interaction affordances.
- Forms use React Hook Form plus the same Zod schema used by the Server Action when safe to share once feature logic lands. Static skeleton controls do not invent a client-side data contract; server validation remains authoritative.
- TanStack Table owns dense client-side table behavior when sorting/filtering/selection logic is introduced. The static skeleton may compose shadcn table primitives directly; data access and authorization remain server-side.
- English is the only runtime language. Do not add locale-prefixed routes, translated catalogues, language cookies, or a switcher without a new product decision.

## Observability context

`packages/observability` uses `AsyncLocalStorage` on Node.js for the currently
implemented `request_id`, `correlation_id`, and optional `inngest_run_id`.
Readiness routes create this context from bounded safe request headers with UUID
fallbacks; workflow middleware binds it to the Inngest run. Pino automatically
adds the active context and valid OpenTelemetry `trace_id`/`span_id`.

Pino emits JSON outside local development and pretty logs locally. Central
tests cover context propagation, stable service/environment/version fields,
credential/request-body redaction, and Sentry transport scrubbing. Add future
actor, domain, outbox, or provider fields only with the full-stack boundary
that owns them and its redaction tests.

Each deployable's `instrumentation.ts` registers `@vercel/otel` only when
`NEXT_RUNTIME=nodejs`, with automatic instrumentation and
`PrismaInstrumentation`. This is the sole OpenTelemetry provider. The same
composition root loads server Sentry with `skipOpenTelemetrySetup: true`; web
also initializes browser Sentry from `instrumentation-client.ts`. Next request
errors, web render/global errors, and final Inngest failures are captured.

Sentry release/source-map upload occurs only during the Next.js build. The
protected workflow maps `SENTRY_ORG`, an app-specific project slug, and
`SENTRY_AUTH_TOKEN` to the build, then excludes those values from the deployed
runtime. Feature code uses the shared logger/context and does not instantiate
console loggers, Sentry clients, or OpenTelemetry exporters directly.

## Testing contract

| Layer             | Tool                                | Required coverage                                                    |
| ----------------- | ----------------------------------- | -------------------------------------------------------------------- |
| Pure domain       | Vitest                              | state transitions, gates, metric time semantics, error branches      |
| Application       | Vitest with ports/fakes             | transaction orchestration, idempotency, outbox intent, authorization |
| Database          | Supabase CLI + pgTAP + Vitest       | DDL replay, grants/RLS, protected functions, Prisma repositories     |
| Provider adapters | Vitest fixture contracts            | signature parsing, schema conversion, error classification, retries  |
| Workflows         | Inngest test/dev tooling + Vitest   | step boundaries, retries, cancellation/rechecks, PII-free events     |
| Web components    | Testing Library/Vitest              | catalogue-backed English UI states and interactions                  |
| Browser           | Playwright/axe                      | login/access shell and critical operator paths                       |
| Release smoke     | protected staging/production script | Auth, readiness, database command, inbox/outbox/workflow path        |

Use fixed clocks, deterministic UUIDs, synthetic US candidate data, and recorded redacted provider fixtures. No unit or pull-request test calls a live provider.

## Foundation acceptance checklist

TypeScript infrastructure is ready for product code only when:

- the target workspace packages and both apps exist with public exports and dependency lint rules;
- root/app/package `tsc --noEmit` checks and Next `transpilePackages` builds pass from a clean clone without generated `dist/` output;
- `server-only` leak tests fail intentionally when a server package is imported by a Client Component;
- environment schemas fail fast for missing or cross-deploy secrets;
- database composition works with both web and worker roles;
- the workflow app serves a signed empty/platform registry and a PII-free local infrastructure canary completes;
- readiness logs attach validated/generated correlation IDs, workflow handlers
  receive run-scoped correlation context, and active Node spans add trace/span
  IDs;
- current English-copy catalogue, colour, unit, browser, and accessibility checks still pass;
- `pnpm check:foundation` runs all static, database, integration, and build gates documented in [Local Development and Testing](./LOCAL_DEVELOPMENT_AND_TESTING.md).

Checked feature-owned slices have local unit, database, browser, concurrency and
accessibility coverage appropriate to their boundary. Each new business command,
outbox consumer and end-to-end product path remains an acceptance obligation of
the full-stack feature that introduces it, not of the neutral infrastructure
foundation alone.
