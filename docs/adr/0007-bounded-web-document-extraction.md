# ADR 0007: Permit bounded document extraction in the web deployable

- **Status:** Accepted
- **Date:** September 1, 2026
- **Decision owners:** Provena engineering, architecture, and security
- **Supersedes:** The execution-adapter prohibition in ADR 0002 only for the
  boundary described here

## Context

Create Role must resolve a public job-description URL synchronously so an
extraction failure can preserve the modal and offer pasted text before any Role
write. The fetch is read-only, has no provider account or credential, and runs
before the product transaction. Sending it through the workflow deployable
would add an authenticated synchronous service boundary and a second network
hop without making this input operation durable.

[ADR 0002](./0002-vercel-deployment-topology.md) otherwise prohibits the web
deployable from importing integration execution adapters. Accepted ADRs are
historical records, so this ADR records the narrow superseding decision rather
than rewriting ADR 0002.

## Decision

`apps/web` may compose exactly one execution adapter through the server-only
`@provena/integrations/jd-extraction` public subpath. Only the designated web
server composition module may import it. The adapter implements an
application-owned read port and may make only a credentialless HTTPS read of a
public JD. It performs no product write, durable handoff, provider mutation,
browser automation, or authenticated request.

The application command normalizes the complete intake and runs a protected,
read-only idempotency preflight first. A completed same-intent replay returns
without a network call. Only a missing command invokes the adapter, outside a
database transaction; a safe failure writes nothing. The final protected Role
command still arbitrates concurrent first calls and commits the Role roots, JD
provenance, audit, and completed idempotency result atomically.

The V1 boundary is fixed:

- input is a public HTTPS URL on the default port; exact public Google Docs
  view/edit URLs and generic static ATS/text pages are supported;
- the total deadline is 10 seconds, the connection deadline is 2 seconds, and
  at most five manually validated redirects are followed;
- both compressed and decoded response bodies are limited to 2 MiB, and
  normalized extracted text is limited to 250,000 Unicode code points;
- every connection and redirect repeats DNS and destination validation, rejects
  the destination if any answer is non-public, pins one validated address, and
  verifies the connected peer;
- credentials, credential-bearing query or fragment parameters, IP literals,
  non-default ports, malformed raw characters, downgrade redirects, loops,
  private/reserved/link-local/multicast/CGNAT/IPv6 ULA addresses, mapped private
  addresses, and DNS rebinding fail closed;
- only UTF-8 HTML, XHTML, or plain text is accepted; markup is parsed inertly and
  scripts, styles, forms, controls, resources, hidden content, and page chrome
  do not enter the stored text; and
- requests send no credentials, cookies, authorization, or ambient session
  data, execute no JavaScript, and perform no automatic retry.

The exact fixture corpus, extraction order, provenance, safe error codes, and
redaction rules are owned by
[Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md).
Runtime limits are checked code, not environment configuration. Telemetry may
contain only the correlation ID, extractor version, source family, result code,
and coarse duration/size buckets—never a URL, host, address, header, or body.

No other `@provena/integrations` execution subpath or package root becomes legal
in `apps/web`. Bulk/outbound adapters and every adapter requiring a credential,
provider mutation, browser renderer, or longer execution remain in
`apps/workflows`. This exception grants no access to Engineer B's outreach,
suppression, activity, Slack, or warm-up adapters. Expanding it requires a
superseding ADR.

## Consequences

- The modal receives a bounded synchronous success or stable paste-fallback
  error without creating partial Role state.
- The web deployable gains a deliberately small outbound-fetch attack surface;
  SSRF, rebinding, redirect, decompression, content, parser-complexity, and
  error-leakage tests are merge gates.
- Web still receives no worker database login or bulk/outbound provider
  credential. This decision adds no secret, environment variable, hosted
  provider activation, or live network call to pull-request tests.
- If direct extraction proves inadequate, URL intake remains disabled or falls
  back to paste until a new ADR selects another reviewed boundary. The
  implementation must not add credentials or broaden the exception as a
  fallback.

## Verification

The implementing feature proves the synthetic Google Docs, generic ATS HTML,
XHTML, and plain-text corpus without live requests. Architecture tests reject
Client Component imports, dynamic bypasses, adapter internals, integrations
roots, and imports outside the single composition module. Adapter tests prove
deadline/socket cleanup, DNS and redirect pinning, byte and output limits, inert
extraction, and absence of URL/body/address markers from errors and telemetry.

See [TypeScript Architecture](../TYPESCRIPT_ARCHITECTURE.md),
[Technology Stack](../TECH_STACK.md), and
[Inngest and Integration Contracts](../INNGEST_AND_INTEGRATION_CONTRACTS.md).
