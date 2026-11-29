# Client connect

A Member invites one client contact to connect Provena to Claude through a seven-day private link. The invite names an existing Company or a proposed new company. This page covers the invite table, its three doors and its states, and the OAuth authorization server that signs an assistant in. The consent page and the Company creation that follows are not part of it.

## Flow

1. A Member creates an invite for a contact email, an optional contact name, and either an existing Company or a proposed company name with an explicit data-use choice. The application command is `packages/application/src/client-connect-invitation.ts`. The Member-side door is `private.create_client_connect_invitation`.
2. The command normalizes the input, refuses anything malformed before the database is called, and passes a SHA-256 hash of a 32-byte token. The raw token is never stored. The repository is `packages/database/src/client-connect-invitation-repository.ts`.
3. The Member copies the link and sends it. Provena never emails it.
4. The client opens the link with no Member session. `private.open_client_connect_invitation` is keyed by the token hash alone. The first open of a live link records `opened_at` and moves the row from `pending` to `opened`. A later open changes nothing.
5. A Member can revoke a live invite with `private.revoke_client_connect_invitation`. Creating a new invite for the same contact and company key revokes the earlier one.

The Member actions are `apps/web/src/features/client-connect/client-connect-actions.ts`. They take the actor from the session and refuse to create a link while `MCP_PUBLIC_ORIGIN` is unset. No Member screen calls them.

## The public page

- The page is `apps/web/src/app/connect/mcp/[token]/page.tsx`. It reads no Member session. `apps/web/src/features/client-connect/client-connect-data.ts` parses the token with `clientConnectTokenSchema`, hashes it with `hashClientConnectToken`, and calls the open door once per request.
- The page shows the inviter, the client company, a static list of what Provena asks for, the connector address `MCP_PUBLIC_ORIGIN/mcp` in a read-only field, an Add to Claude button, numbered manual steps, and the statements that Provena never emails the client and needs no account. The inviter is the Member's display name, or the work email when there is none.
- The Add to Claude button copies the connector address. If the browser blocks copying, it selects the address. No documented link prefills Claude's add-connector dialog, so the manual steps stay on the page.
- An unavailable link shows a single message that names no Company or Member. The page receives no token, invitation id or Company id.
- `apps/web/src/proxy.ts` lets the exact leaf `/connect/mcp/<43 base64url characters>` through without a Member session and sets `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and `X-Robots-Tag: noindex, nofollow`. Every other path under `/connect/mcp` goes through the normal Member redirect.
- On GET and HEAD the proxy sets the `provena_client_connect` cookie (`apps/web/src/features/client-connect/client-connect-cookie.ts`). It is httpOnly, `SameSite=Lax`, scoped to `/connect/mcp`, `Secure` over https, and lasts seven days. Server Components cannot set cookies, so the proxy does. Lax lets the cookie travel on a cross-site redirect. It holds the raw token, so the consent step must re-validate it against the database. A cookie for a dead link grants nothing.
- `packages/observability/src/url-scrub.ts` replaces the token segment of `/connect/mcp/<token>` with `[id]` in Sentry request URLs, transactions, breadcrumbs and spans.

## Configuration

| Name                           | Read by        | Effect                                                                                                                                                                  |
| ------------------------------ | -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MCP_PUBLIC_ORIGIN`            | web, workflows | A bare origin. The page advertises `<origin>/mcp`. Unset, the page shows the unavailable message and the create action refuses. Workflows serve OAuth under it.         |
| `MCP_CONNECT_ENABLED`          | workflows      | Exact `1` turns the OAuth routes on and then requires the origin and the allow-list. Anything else is off, and a value other than `1` also fails configuration by name. |
| `MCP_OAUTH_REDIRECT_ALLOWLIST` | workflows      | Comma-separated redirect URIs a client may use. At most 20. An https entry matches exactly. A portless loopback http entry with a path matches on any port.             |

`packages/config/src/internal/runtime-env.ts` validates the origin as an origin with no path, query or fragment. Hosted it must be https and not loopback. Locally it must be http on loopback port 3001 or 3103. It validates the allow-list whenever it is set and rejects a query, fragment, userinfo, wildcard, whitespace, plain http off loopback and a loopback entry with a port or without a path.

## Data

| Table                            | Purpose                                                                                      | Status                                                                |
| -------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `app.client_connect_invitations` | One private link for one contact. Holds the contact email and name, which are personal data. | `pending`, `opened`, `accepted`, `needs_review`, `revoked`, `expired` |

The migration is `supabase/migrations/20261129040557_client_connect_invitations.sql`. The table is classified `exported` in `infrastructure/backups/production-classification.json`. No runtime role holds a table privilege. `provena_backup` reads it through the `backup_select` policy.

## Doors

| Door                                       | Caller        | Outcomes                                                                                                |
| ------------------------------------------ | ------------- | ------------------------------------------------------------------------------------------------------- |
| `private.create_client_connect_invitation` | Active Member | `accepted`, `actor_forbidden`, `invalid_request`, `not_found`, `company_exists`, `idempotency_conflict` |
| `private.revoke_client_connect_invitation` | Active Member | `accepted`, `actor_forbidden`, `invalid_request`, `not_found`, `already_closed`                         |
| `private.open_client_connect_invitation`   | Token holder  | `loaded`, `unavailable`                                                                                 |

Only `provena_web` can execute them. The Member doors check the active `(member id, auth user id)` pair first. The create door locks the active Company or checks a proposed name against active Companies by `private.inline_company_name_identity`, takes an advisory lock on the contact and company key, and replays an idempotent request from `app.idempotency_records`. It never reads connections, so another contact's live link or an existing connection never blocks an invite.

## States

- `pending` becomes `opened` on the first open.
- `pending` and `opened` become `revoked` through the revoke door or when a new invite supersedes them.
- `pending` and `opened` become `expired` when the create or revoke door touches a row past `expires_at`. The open door writes nothing for an expired row.
- `accepted` and `needs_review` are allowed by `client_connect_invitations_status_check` and written by no door.

## Invariants

- Exactly one of `company_id` and `proposed_company_name` is set, and `proposed_training_use` is set if and only if a proposed name is set. A missing data-use choice is never consent.
- At most one live invite exists per contact email and company key. The partial unique index `client_connect_invitations_live_key` enforces it.
- `token_hash` is a unique 64-character lowercase hex string. `expires_at` is `created_at` plus seven days.
- An unknown, malformed, expired or revoked link, or one whose Company is not active, returns exactly `{"outcome":"unavailable"}` and writes nothing.
- The open door returns no token hash, contact email or Company id.
- Audit rows `client_connect.invitation_created`, `client_connect.invitation_revoked` and `client_connect.invitation_opened` hold identifiers only. No door writes an outbox event.

## OAuth sign-in for assistants

`apps/workflows` serves an OAuth 2.1 authorization server for public clients under `MCP_PUBLIC_ORIGIN`. A client has no secret. It proves possession with PKCE S256.

| Path                                                                                 | Method | Behaviour                                                                                                                                   |
| ------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp` | GET    | RFC 9728 metadata. `resource` is `<origin>/mcp`, the one authorization server is the origin, and the scope is `context:write`. No database. |
| `/.well-known/oauth-authorization-server`                                            | GET    | RFC 8414 metadata: S256 only, auth method `none`, Client ID Metadata Document support, the `iss` response parameter, the two grant types.   |
| `/oauth/register`                                                                    | POST   | Dynamic client registration, JSON of at most 16 KiB. Answers 201, or 400 with `invalid_redirect_uri` or `invalid_client_metadata`.          |
| `/oauth/authorize`                                                                   | GET    | Validates the request, stores it under a hashed handle and redirects the browser to the consent page.                                       |
| `/oauth/token`                                                                       | POST   | Form of at most 8 KiB. Exchanges a code or refreshes a token. An unknown client is 401, a server failure 503, every other refusal 400.      |
| `/oauth/revoke`                                                                      | POST   | RFC 7009. Answers an empty 200 for a revoked, unknown or foreign token and 400 only for a missing token.                                    |

The route files are under `apps/workflows/src/app/.well-known` and `apps/workflows/src/app/oauth`. Each sets `runtime = "nodejs"`, `dynamic = "force-dynamic"` and an explicit `maxDuration`: 5 seconds for discovery, 10 for registration, token and revoke, and 15 for authorize. Each `handler.ts` is a factory over injected dependencies.

### Gate, logging and failure

- `apps/workflows/src/lib/mcp-oauth-runtime.ts` loads the runtime. A value of `MCP_CONNECT_ENABLED` other than exactly `1`, or any configuration that fails to load, is the same as off. Every route then answers 404 with an empty body and opens no database.
- The same file frames every request. It generates the correlation id, so a caller cannot choose it, and writes one `mcp_oauth_request_completed` log line holding the endpoint, a closed outcome code, the status, the client kind and the correlation id. It never holds a code, token, verifier, state, handle, client id, redirect URI or Company.
- A route that throws answers a closed 503, or 500 for discovery, and logs `unexpected_failure`.
- `apps/workflows/src/lib/mcp-oauth-http.ts` builds the responses. JSON and redirects are `no-store`. A token response adds `Pragma: no-cache`. An OAuth error body is `{"error": <code>}` and never free text.

### Clients

- A client is a Client ID Metadata Document client, keyed by the https URL that hosts its document, or a dynamically registered client keyed by a generated id. `app.mcp_oauth_clients` holds both. Neither has a secret.
- A document or registration is accepted only if every redirect URI is storable and on the allow-list. `redirectUriAllowed` and `redirectUriMatches` are in `packages/domain/src/mcp-oauth.ts`. A loopback http URI matches the same host and path on any port, and `localhost.evil.com`, https on loopback, another path and a query do not.
- The application commands are in `packages/application/src/mcp-oauth.ts`. Registration deduplicates on a checksum of the sorted redirect URIs and name, so an identical registration returns the same client id.
- The authorize command reuses a stored document under 24 hours old. Otherwise it fetches it again, checks that its `client_id` equals the URL, and allow-lists its redirect URIs. A failed fetch is an error, never a stale fallback.
- `packages/integrations/src/mcp-client-metadata/index.ts` does the fetch with the job description destination policy and pinned transport. It reads https on port 443 only, from a connection pinned to one public address, and refuses any host that resolves to a non-public address. It follows no redirect. It accepts a 200 of `application/json` in UTF-8 of at most 16 KiB, with two seconds to connect and five in all, the DNS lookup included. Workers compose it. The web app cannot import it.
- The fetch runs in the authorize route, outside any Inngest step and outside any database transaction. The authorize command opens and closes a worker store for each database step (load, register, begin), so no connection is held while it waits on the client's host. The register door runs after the fetch has finished.

### Authorize

1. The command refuses a missing, repeated or untrusted `client_id` or `redirect_uri`, and a redirect that is not on the allow-list and in the client's own list, with a fixed HTML page at 400 (503 when the store is down). The page echoes nothing and never redirects.
2. Once the redirect is trusted, every other refusal redirects to it with `error`, `state` and `iss`: `invalid_request` for a repeated parameter, a missing or malformed state or challenge, a challenge method other than `S256` or a missing resource, `unsupported_response_type`, `invalid_target` for a resource other than `<origin>/mcp`, and `invalid_scope`.
3. A missing scope means `context:write`. A scope set must contain `context:write` and may add `offline_access`.
4. On success the command makes a 43-character handle and calls `private.begin_mcp_authorization` with its SHA-256. The redirect goes to `APP_ORIGIN/connect/mcp/authorize/<handle>`. The request lives ten minutes.
5. The consent step calls `private.issue_mcp_authorization_code` in its own transaction. The helper consumes the request and creates the grant for one Company and one connection with a five-minute code.

### Token and revoke

- A code exchange needs `code`, `client_id`, `redirect_uri`, `code_verifier` and `resource`. An empty `redirect_uri` or `resource`, on an exchange or a refresh, is `invalid_request`. One over 2048 characters is `invalid_grant`, since it can never equal a stored value. Neither reaches the database. The command sends the S256 of the verifier to `private.exchange_mcp_authorization_code`, which locks the grant row. Exactly one of two concurrent exchanges issues tokens. A second use of a code revokes the grant with reason `authorization_code_reuse`. A mismatch of client, redirect URI, challenge or resource, or an inactive Company, burns the code. An expired code is refused and left alone.
- The access token lives one hour and the refresh token 60 days from issue. Both are 43 random base64url characters. A refresh locks the grant, then the token, marks the old pair refreshed and issues a child pair, so each refresh token rotates once. The old access token stays valid to its own expiry. Presenting a rotated refresh token revokes the grant with `refresh_token_reuse`. A requested scope the grant does not hold is `invalid_scope` and changes nothing.
- Revoking either token revokes the whole grant with `client_revocation`. An unknown token, or another client's token when `client_id` is given, changes nothing.
- `private.authenticate_mcp_token` resolves an access hash to its grant's connection and Company only while the token is unexpired, the grant is live, the resource equals the grant's exactly and the Company is active. Every other case is the same `unauthenticated` answer.

### OAuth tables and doors

| Table                                  | Holds                                                                                          |
| -------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `app.mcp_oauth_clients`                | Public clients: kind, name, redirect URIs, checksum and the metadata fetch time.               |
| `app.mcp_oauth_authorization_requests` | A validated authorize request under the hash of its handle, ten minutes.                       |
| `app.mcp_oauth_grants`                 | One consent: Company, connection, resource, code hash, revocation reason. A single-use code.   |
| `app.mcp_oauth_tokens`                 | Access and refresh hashes with expiries. A refresh adds a child row through `rotated_from_id`. |

The migration is `supabase/migrations/20261129053752_mcp_oauth.sql`. All four tables are classified `exported`, hold hashes and client metadata and no personal data, and are read by `provena_backup` through `backup_select`. No runtime role holds a table privilege.

| Door                                      | Caller       | Outcomes                                                                        |
| ----------------------------------------- | ------------ | ------------------------------------------------------------------------------- |
| `private.register_mcp_oauth_client`       | Worker       | `registered`, `invalid_request`                                                 |
| `private.load_mcp_oauth_client`           | Worker       | `loaded`, `not_found`                                                           |
| `private.begin_mcp_authorization`         | Worker       | `accepted`, `unknown_client`, `invalid_request`                                 |
| `private.exchange_mcp_authorization_code` | Worker       | `issued`, `invalid_client`, `invalid_grant`, `invalid_request`                  |
| `private.refresh_mcp_token`               | Worker       | `issued`, `invalid_client`, `invalid_grant`, `invalid_scope`, `invalid_request` |
| `private.revoke_mcp_grant`                | Worker       | `revoked`, `ignored`, `invalid_request`                                         |
| `private.authenticate_mcp_token`          | Worker       | `authenticated`, `unauthenticated`                                              |
| `private.issue_mcp_authorization_code`    | Consent step | `issued`, `unavailable`, `invalid_request`. No runtime role can execute it.     |
| `private.mcp_revoke_grant`                | Door callers | Locks the grant and revokes it once, with a system audit row. No runtime role.  |

Only `provena_worker` can execute the seven doors. The repository is `packages/database/src/mcp-oauth-repository.ts`. A refusal is a closed outcome and never an exception.

### OAuth invariants

- Codes, handles and tokens are stored only as SHA-256 hex. The application never passes a raw secret to a store.
- A grant has one Company and one resource. A token authenticates only for that Company and the exact resource.
- A grant starts live and ends once with one of `client_revocation`, `authorization_code_reuse`, `refresh_token_reuse` or `member_disconnect`. The audit action `mcp_oauth.grant_revoked` is a system row holding the reason and the Company id.
- The code exchange, the refresh and the revoke lock the grant before the token, so none of them deadlocks with another. `scripts/local/verify-mcp-oauth-concurrency.ts` races each pair on two real sessions.
- No response or log line says whether a Company or invite exists.
- `mcp_oauth_grants.connection_id` has no foreign key because the connections table does not exist yet.

## Known gaps

- No Member screen calls the create and revoke doors.
- Nothing writes `accepted` or `needs_review`. A proposed company is created by no code yet.
- No code calls `private.issue_mcp_authorization_code`, so no production path issues an authorization code. No consent page exists at `/connect/mcp/authorize/<handle>`, and `proxy.ts` does not admit that path.
- No code serves `/mcp`. Nothing calls `private.authenticate_mcp_token`, and no Member action calls `private.mcp_revoke_grant`.
- Nothing deletes expired authorize requests, used grants or old dynamic clients, and every distinct dynamic registration adds a client row.
- Registration and authorize have no rate limit. A route answers 405 for a method it does not define, even with the gate off.
- Workflows spans are not query-redacted. The authorize query holds a state, a challenge and a client id, which are not Provena secrets.
- The ask list on the page is static copy, not read from a catalogue.
