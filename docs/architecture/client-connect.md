# Client connect

A Member invites one client contact to connect Provena to Claude through a seven-day private link. The invite names an existing Company or a proposed new company. This page covers the invite table, its three doors and its states, the OAuth authorization server that signs an assistant in, and the consent page where the client allows the connection and the Company is created. Reading, disconnecting and narrowing a connection are in [client-connect-controls.md](client-connect-controls.md). Context an assistant sends is stored as described in [client-context.md](client-context.md).

## Flow

1. A Member creates an invite for a contact email, an optional contact name, and either an existing Company or a proposed company name with an explicit data-use choice. The application command is `packages/application/src/client-connect-invitation.ts`. The Member-side door is `private.create_client_connect_invitation`.
2. The command normalizes the input, refuses anything malformed before the database is called, and passes a SHA-256 hash of a 32-byte token. The raw token is never stored. The repository is `packages/database/src/client-connect-invitation-repository.ts`.
3. The Member copies the link and sends it. Provena never emails it.
4. The client opens the link with no Member session. `private.open_client_connect_invitation` is keyed by the token hash alone. The first open of a live link records `opened_at` and moves the row from `pending` to `opened`. A later open changes nothing.
5. A Member can revoke a live invite with `private.revoke_client_connect_invitation`. Creating a new invite for the same contact and company key revokes the earlier one.
6. The client adds the connector in Claude. Claude sends the browser through the OAuth authorize route to the consent page, where the client allows or denies the connection. See [Consent](#consent).

The Member actions are `apps/web/src/features/client-connect/client-connect-actions.ts`. They take the actor from the session and refuse to create a link while `MCP_PUBLIC_ORIGIN` is unset. No Member screen calls them.

## The public page

- The page is `apps/web/src/app/connect/mcp/[token]/page.tsx`. It reads no Member session. `apps/web/src/features/client-connect/client-connect-data.ts` parses the token with `clientConnectTokenSchema`, hashes it with `hashClientConnectToken`, and calls the open door once per request.
- The page shows the inviter, the client company, a static list of what Provena asks for, the connector address `MCP_PUBLIC_ORIGIN/mcp` in a read-only field, an Add to Claude button, numbered manual steps, and the statements that Provena never emails the client and needs no account. The inviter is the Member's display name, or the work email when there is none.
- The Add to Claude button copies the connector address. If the browser blocks copying, it selects the address. No documented link prefills Claude's add-connector dialog, so the manual steps stay on the page.
- A sync section offers the sync prompt in a labelled read-only field with a Copy prompt button and its own status line. The words are `Product.ClientConnect.syncPrompt` in `apps/web/messages/en.json`, and a component test checks they equal `mcpSyncPromptText` in `packages/contracts/src/mcp-sync-prompt.ts`, the text the server offers as a prompt.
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

The migration is `supabase/migrations/20261129040557_client_connect_invitations.sql`. The table is classified `exported` in `infrastructure/backups/production-classification.json`. No runtime role holds a table privilege. `provena_backup` reads it through the `backup_select` policy. The consent step adds the connection tables and review columns described under [Consent](#consent).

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
- `pending` and `opened` become `accepted` or `needs_review` through `private.accept_client_connection`. Both are final. `needs_review` is written with a `review_reason`.

## Invariants

- Exactly one of `company_id` and `proposed_company_name` is set, and `proposed_training_use` is set if and only if a proposed name is set. A missing data-use choice is never consent.
- At most one live invite exists per contact email and company key. The partial unique index `client_connect_invitations_live_key` enforces it.
- `token_hash` is a unique 64-character lowercase hex string. `expires_at` is `created_at` plus seven days.
- An unknown, malformed, expired or revoked link, or one whose Company is not active, returns exactly `{"outcome":"unavailable"}` and writes nothing.
- The open door returns no token hash, contact email or Company id.
- Audit rows `client_connect.invitation_created`, `client_connect.invitation_revoked` and `client_connect.invitation_opened` hold identifiers only. No invite door writes an outbox event.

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
- `private.authenticate_mcp_token` resolves an access hash to its grant's connection and Company only while the token is unexpired, the grant is live, the connection is active, the resource equals the grant's exactly and the Company is active. Every other case is the same `unauthenticated` answer. The endpoint that calls it is in [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).

### OAuth tables and doors

| Table                                  | Holds                                                                                                                              |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `app.mcp_oauth_clients`                | Public clients: kind, name, redirect URIs, checksum and the metadata fetch time.                                                   |
| `app.mcp_oauth_authorization_requests` | A validated authorize request under the hash of its handle, ten minutes. One nobody consumed is deleted 24 hours after it expired. |
| `app.mcp_oauth_grants`                 | One consent: Company, connection, resource, code hash, revocation reason. A single-use code.                                       |
| `app.mcp_oauth_tokens`                 | Access and refresh hashes with expiries. A refresh adds a child row through `rotated_from_id`.                                     |

The migration is `supabase/migrations/20261129053752_mcp_oauth.sql`. All four tables are classified `exported`, hold hashes and client metadata and no personal data, and are read by `provena_backup` through `backup_select`. No runtime role holds a table privilege.

| Door                                      | Caller       | Outcomes                                                                                                                                                            |
| ----------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `private.register_mcp_oauth_client`       | Worker       | `registered`, `invalid_request`                                                                                                                                     |
| `private.load_mcp_oauth_client`           | Worker       | `loaded`, `not_found`                                                                                                                                               |
| `private.begin_mcp_authorization`         | Worker       | `accepted`, `unknown_client`, `invalid_request`                                                                                                                     |
| `private.exchange_mcp_authorization_code` | Worker       | `issued`, `invalid_client`, `invalid_grant`, `invalid_request`                                                                                                      |
| `private.refresh_mcp_token`               | Worker       | `issued`, `invalid_client`, `invalid_grant`, `invalid_scope`, `invalid_request`                                                                                     |
| `private.revoke_mcp_grant`                | Worker       | `revoked`, `ignored`, `invalid_request`                                                                                                                             |
| `private.authenticate_mcp_token`          | Worker       | `authenticated`, `unauthenticated`                                                                                                                                  |
| `private.issue_mcp_authorization_code`    | Consent step | `issued`, `unavailable`, `invalid_request`. No runtime role can execute it.                                                                                         |
| `private.mcp_revoke_grant`                | Door callers | Locks the grant and revokes it once, with a system audit row. A grant that issued tokens also takes its sibling grants and its connection with it. No runtime role. |

Only `provena_worker` can execute the seven doors. The repository is `packages/database/src/mcp-oauth-repository.ts`. A refusal is a closed outcome and never an exception.

### OAuth invariants

- Codes, handles and tokens are stored only as SHA-256 hex. The application never passes a raw secret to a store.
- A grant has one Company and one resource. A token authenticates only for that Company and the exact resource.
- A grant starts live and ends once with one of `client_revocation`, `authorization_code_reuse`, `refresh_token_reuse` or `member_disconnect`. The audit action `mcp_oauth.grant_revoked` is a system row holding the reason and the Company id.
- The code exchange, the refresh and the revoke lock the grant before the token, so none of them deadlocks with another. `scripts/local/verify-mcp-oauth-concurrency.ts` races each pair on two real sessions.
- No response or log line says whether a Company or invite exists.

## Consent

The consent page is where the client reads what Provena receives, enters a name and job title, confirms the company and chooses which sources Provena may ask about. Allow connects. Deny refuses.

### Page and capabilities

- The page is `apps/web/src/app/connect/mcp/authorize/[handle]/page.tsx`. It reads no Member session. Two capabilities open it: the handle in the path and the `provena_client_connect` cookie the invite link set. `apps/web/src/features/client-connect/client-connect-consent-data.ts` hashes both and calls `private.load_client_connect_consent`.
- `apps/web/src/proxy.ts` lets the exact leaf `/connect/mcp/authorize/<43 base64url characters>` through without a Member session, with the same three headers as the invite leaf and on every method, so the form actions pass. It sets no cookie. A path of another shape takes the Member redirect.
- The page renders the form only for an unconsumed, unexpired handle and a cookie that names a `pending` or `opened` invite that has not expired and whose Company, when it names one, is active. It also renders for an `accepted` invite that a retry can resume, described under Allow, and then shows the connection's Company as an existing Company. A dead handle shows `unavailable`. A missing or dead invite shows `invite_required`, which asks the client to open the invite link in this browser first. A live handle in a browser with no cookie gets that second message, and a dead handle still shows `unavailable`. Neither state shows a form or a button.
- The page names the assistant by what it can verify: the redirect host, or an app on this device for a loopback redirect, plus the host that serves a metadata document client's identity. It never shows the client's self-reported name. `consentRequesterHosts` is in `packages/domain/src/client-connect-consent.ts`.
- The email is the invite's and read-only. A new company shows its name and a domain prefilled from the email unless that is a consumer mailbox domain. An existing Company shows its name as text. The six source groups in `packages/domain/src/client-context-source.ts` start unticked, and at least one must be ticked. The copy is under `Product.ClientConnect.consent` in `apps/web/messages/en.json`.
- The view holds the handle for the form's hidden field. It never holds the redirect URI, the state, a hash or an id.
- The path is the same one `packages/observability/src/url-scrub.ts` already scrubs, and the server actions post to it.

### Allow

`apps/web/src/features/client-connect/client-connect-consent-actions.ts` checks the posted keys exactly, makes a fresh 43-character code, and calls `private.accept_client_connection` through `acceptClientConnection` in `packages/application/src/client-connect-consent.ts`. The command normalizes the name, title, company and sources and refuses bad input before the database is called. The repository is `packages/database/src/client-connect-consent-repository.ts`. On `connected` the action schedules the outbox wake when the door returned an outbox event id and redirects to the client's redirect URI with `code`, `state` and `iss`. The builder is `mcpAuthorizationResponseUrl` in `packages/contracts/src/mcp-oauth.ts`. `iss` is the issuer for `MCP_PUBLIC_ORIGIN`, so the page fails closed without it.

The door runs one transaction and locks the authorization request, then the invitation, then the inviting Member and the Company.

1. A bad handle is `unavailable` and a bad invite hash is `invite_required`. A missing, consumed or expired request is `unavailable`. An invite that is expired, or that is neither `pending`, `opened` nor resumable, is `invite_required`. Nothing is written for these.
2. A bad field, a company field on an existing-Company invite, or a missing company name on a new-company invite is `invalid_request`.
3. An inviting Member who is no longer active stops the connection for review with `inviter_inactive`.
4. For an existing Company the door requires it to be active. For a proposed company it calls `private.create_company` as owner with the inviting Member as actor, the invite id as idempotency key and the invite's data-use choice. That door records the policy and queues the Company Brain job. `company_already_exists` and `company_inactive` stop the connection for review with `company_name_collision`, and the door finds the matched Company by the same name identity and order.
5. Otherwise the door inserts the connection and six source grant rows, marks the invite `accepted`, queues the Company's initial context requests through `private.queue_initial_context_requests` (see [client-context.md](client-context.md#triggers)), calls `private.issue_mcp_authorization_code` and writes the audit row. `outboxEventId` is the first event the transaction wrote: the Company Brain event for a new Company, otherwise the first context request event, otherwise null. Any failure after the Company is created rolls the whole transaction back.

The action keeps the invite cookie after a connection, so the client can try again if the assistant never redeems the code. An `accepted` invite is resumable while its connection is active, was made for the same OAuth client as the new handle, and no grant of that connection has ever had a token pair issued. `private.client_connection_resumable` checks the last two. The load door then shows the page, and the accept door locks the connection after the invite, reuses the connection and its Company, replaces the name, title and six source choices with the submitted ones, issues a fresh code for the new handle and writes `client_connect.connection_resumed` with identifiers only. It creates no Company and no second connection, and it does not check the inviting Member again. It calls the same initial queue, which queues only the requests still missing, so a Role made since the first Allow gets its request and nothing is queued twice. Once any token pair exists, or the connection has ended, the invite is finished and the door answers `invite_required`.

A review consumes the handle and sets `review_reason`, `review_company_id` and `confirmed_company_name` on the invite. It attaches no connection and issues no code. The action deletes the cookie and the page says the connection could not be finished here and that the person who invited the client will follow up. Nothing notifies that person.

### Deny

`private.decline_client_connect_consent` takes only the handle. It consumes a live request and returns the redirect URI and state. The action redirects with `error=access_denied`, `state` and `iss`. It writes no audit row and changes no other state.

### Consent data and doors

| Table                                 | Holds                                                                                                                                            |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.client_connections`              | One consent: Company, invitation, assistant client, contact email, name and title, `assistant`, `status`, `company_domain_mismatch`, end fields. |
| `app.client_connection_source_grants` | Six rows per connection, one per source group, each granted or not, with who set it: `client` or a Member.                                       |

| Door                                     | Caller        | Outcomes                                                                         |
| ---------------------------------------- | ------------- | -------------------------------------------------------------------------------- |
| `private.load_client_connect_consent`    | Token holder  | `ready`, `unavailable`, `invite_required`                                        |
| `private.accept_client_connection`       | Token holder  | `connected`, `needs_review`, `unavailable`, `invite_required`, `invalid_request` |
| `private.decline_client_connect_consent` | Handle holder | `declined`, `unavailable`                                                        |

The migration is `supabase/migrations/20261129074021_client_connect_consent.sql`. Only `provena_web` can execute the doors. Both tables are `exported` and have no runtime table privilege.

### Consent invariants

- `client_connections_id_company_key` and the composite foreign key `mcp_oauth_grants_connection_fkey` mean a grant can never pair one Company with another Company's connection.
- One invite yields at most one connection. `app.client_connections.invitation_id` is unique.
- `assistant` is `claude` or `chatgpt` for those hosts and `other` otherwise. A metadata document client is judged by the host of its client id, and any other client by its redirect host.
- `company_domain_mismatch` is true when the Company has a primary domain and the contact's email domain is neither that domain nor a subdomain of it. The connection is allowed.
- The audit rows `client_connect.connection_created`, `client_connect.connection_resumed` and `client_connect.invitation_needs_review` use the `system` actor with identifiers only. An `external_user` actor needs a provider connection row, which this flow has none of.
- The outbox event for a new Company comes from `private.create_company`. The wake carries identifiers only.
- `scripts/local/verify-client-connect-consent-concurrency.ts` races two allows of one handle, two handles on one invite, and two invites that propose one name.

## Sync

After the connector is added, the client sends their assistant the sync prompt, from the invite page or from the server's prompt list. The assistant then calls `provena_start_sync`, sends each item with `provena_submit_context` and reports with `provena_finish_request`. The tools, their annotations and refusals are in [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md#the-tools). How an item is stored and linked to its ask is in [client-context.md](client-context.md#the-ask-link).

- The prompt is the client's request to their assistant, so it asks for material only from the sources the client allowed and only for the open asks. It may name the client's connectors.
- No tool title, description, schema description or server instruction names another connector or tells a model to use one. `apps/workflows/src/mcp/instructions.test.ts` fails when one does.
- A sync happens only when the client sends the prompt. Nothing on Provena's side starts one.

## Known gaps

- No Member screen calls the create and revoke doors, and none shows `needs_review`, the matched Company or `company_domain_mismatch`. Nothing sends a new link after `inviter_inactive`.
- No Member screen calls the connection doors described in [client-connect-controls.md](client-connect-controls.md). Only a tool call on `/mcp` writes `last_seen_at`.
- The consent copy states the retention of submitted text, that disconnecting keeps it until it is redacted and that backups made before then keep a copy. Its wording has not been approved against the client contract. The redaction is described in [client-context-retention.md](client-context-retention.md).
- A browser that holds the invite cookie and opens an authorize link someone else forwarded can allow that person's assistant. The ten-minute handle, the shown redirect host and a warning above Allow reduce it, and no OAuth binding prevents it across origins.
- Nothing deletes used grants or old dynamic clients, and every distinct dynamic registration adds a client row. `private.delete_expired_context_records` deletes authorize requests that nobody consumed.
- Registration and authorize have no rate limit. A route answers 405 for a method it does not define, even with the gate off.
- The ask list on the page is static copy, not read from a catalogue.
