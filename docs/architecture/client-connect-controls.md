# Client connect connection controls

A Member reads one Company's client connections, disconnects one with a reason, and narrows which source groups its assistant may be asked about. Provena cannot see a client remove the connector in their assistant, so a connection's health is derived from what the database holds and a clock. Sign-in, consent and the `/mcp` endpoint are in [client-connect.md](client-connect.md) and [client-connect-mcp-endpoint.md](client-connect-mcp-endpoint.md).

## Components

| Layer                   | File                                                                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Domain rules            | `packages/domain/src/client-connection.ts`                                                                                                    |
| Application commands    | `packages/application/src/client-connection.ts`                                                                                               |
| Protected store adapter | `packages/database/src/client-connection-repository.ts`                                                                                       |
| Server actions          | `apps/web/src/features/client-connect/client-connection-actions.ts`, `apps/web/src/features/client-connect/client-connection-action-state.ts` |
| Migration               | `supabase/migrations/20261129120139_client_connection_controls.sql`                                                                           |
| Concurrency lane        | `scripts/local/verify-client-connection-control-concurrency.ts`                                                                               |

## Health

The database stores `status` as `active` or `inactive` on `app.client_connections`. `deriveClientConnectionHealth` turns the stored facts and a clock into one reading. Nothing it derives is written.

- A stored `inactive` is final. Reconnecting creates a new connection from a new invite.
- A stored `active` connection reads as `inactive` when its newest refresh token and its unexchanged authorization code have both expired. The reason is `refresh_token_expired`, or `authorization_expired` for a code that was never exchanged. The check allows `refresh_token_expired` as a stored reason, and nothing writes it.
- An active connection is `quiet` after 14 days without a call, or 48 hours without a call while a request is open. The silence runs from `last_seen_at`, or from `connected_at` when it was never heard from. The thresholds are `clientConnectionQuietMilliseconds` and `clientConnectionQuietWithOpenRequestMilliseconds`.
- `revocationReceived` is true only when the reason is `client_revocation`. A client who removes the connector without revoking is seen only as quiet, so copy must not say access was removed unless a revocation arrived.

## Doors

| Door                                       | Outcomes                                                                                                        |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `private.load_company_client_connections`  | `loaded`, `actor_forbidden`, `invalid_request`, `not_found`                                                     |
| `private.disconnect_client_connection`     | `disconnected`, `already_inactive`, `stale`, `actor_forbidden`, `invalid_request`, `not_found`                  |
| `private.narrow_client_connection_sources` | `narrowed`, `unchanged`, `cannot_widen`, `stale`, `inactive`, `actor_forbidden`, `invalid_request`, `not_found` |

Only `provena_web` can execute them. Each checks the active `(member id, auth user id)` pair first, then requires an active, unarchived Company, so an unknown, inactive or archived Company is `not_found`. Every active Member sees every Company. A connection id under another Company's id is `not_found`.

### Read

The read returns each connection's person, title, email, assistant, stored status, end facts, last call, domain warning, lock version, six source grant rows, expiry facts and rolling seven-day call count, newest connection first and at most 200. The expiry facts are the newest unrevoked refresh token's expiry and an unexchanged live code's expiry. The call count holds every recorded call in the last 7 × 24 hours, whatever its outcome. It also returns the Company's pending and opened unexpired links, newest first and at most 200, with who sent each. `openRequest` is true for an active connection with at least one ask open for it, and false for an inactive one, and the reported sources an assistant last listed are not returned. It never returns a hash, a grant id or a token row.

### Disconnect

The Member sends a closed reason (`client_request`, `person_left`, `wrong_person`, `security_concern`, `engagement_ended` or `other`) and the lock version they saw. The door locks the connection's grants, then the connection, and compares the version. It marks the connection `inactive` with `end_reason = 'member_disconnect'`, `ended_by_member_id` and `disconnect_reason`, then revokes each live grant through `private.mcp_revoke_grant`. The next token check fails, so the client gets 401. A call already past the token check is refused at admission before any tool code runs, because the admission door refuses an inactive connection. Call rows, pulled items and Brains stay. A connection that only reads as expired can still be disconnected.

The audit row `client_connection.disconnected` is a member row holding the Company id, the reason code, the revoked grant count and the new version. A second disconnect is `already_inactive` and writes nothing. A changed version is `stale`.

### Narrow

The input is the full set of source groups to keep: one to six, known, no repeats. The door compares the version, then locks the connection's six source grant rows. A requested group that is not currently granted is `cannot_widen`, and the result lists those groups. The same set as today is `unchanged`. Otherwise each group not requested becomes `granted = false` with `changed_by_kind = 'member'` and the Member, and the connection's lock version moves. The audit row `client_connection.sources_narrowed` holds the Company id, the removed groups, the remaining groups and the version. An empty set is `invalid_request`: disconnecting is how a connection ends. The assistant's status tool reads granted groups, so it sees the change on its next call.

## Revocation ends the connection

`private.mcp_revoke_grant` keeps its signature and has no runtime grant. It revokes one live grant with a system audit row, and what happens to the connection depends on whether that grant ever issued a token pair, meaning at least one `app.mcp_oauth_tokens` row.

- A grant that issued tokens was a live session. Revoking it also revokes every other live grant of the connection with the same reason, sets the connection `inactive` with that reason, and moves `lock_version` once. This covers a client's revocation, a reused code that had been redeemed and a reused refresh token.
- A grant that never issued tokens was a code that was refused or burnt. Revoking it, for example when the client retries a burnt code, revokes only that grant and leaves the connection `active`, so the client can resume it from a new sign-in. A replay of an old burnt code after a resume therefore cannot touch the live session of the resumed grant.
- `member_disconnect` revokes only the grant and raises while the connection is still active, because the disconnect door ends the connection and revokes every live grant itself, so the Member and the reason are recorded.

Every path that touches several rows takes the grant lock first, then the connection's other grants in id order, then the connection: the code exchange, the refresh, the revoke, the helper and the disconnect door. A connection has more than one grant only after a resume, and two writers that reach its grants from opposite ends can deadlock. Postgres detects that and aborts one of them with nothing written. The narrow door takes the connection and its source grant rows and never a grant. `record_client_connection_call` moves `last_seen_at` on an active connection without changing `lock_version`, so a call never makes a pending Member edit stale.

## Server actions

`disconnectClientConnectionAction` and `narrowClientConnectionSourcesAction` take the actor from `requireActiveMember` and read the posted keys exactly, each once, with one `source` field per kept group. They send the posted version and map each outcome to a closed state. They do not revalidate a path, because no Member screen or loader uses them yet.

## Invariants

- Revoking a grant that issued tokens never leaves its connection `active` or a sibling grant live. Revoking a grant that never issued tokens never ends the connection.
- A Member can remove a source group and cannot add one. Adding a group needs the client's consent.
- Disconnect and narrow write only when the Member's version is current, and exactly one of two writers with the same version wins.
- A reason is a closed code. No audit row holds free text or an email address.
- A read never includes another Company's rows.
- `scripts/local/verify-client-connection-control-concurrency.ts` races two disconnects, a narrow against a disconnect in both orders, two narrows, and a disconnect against a worker holding the grant through a refresh token reuse.

## Known gaps

- No Member screen or loader calls the doors. Only the two actions exist.
- `refresh_token_expired` is derived at read time and never stored, so the stored status stays `active` until something ends the connection.
- Until a tool reports on asks, a connection with an open ask has not answered it, so the 48-hour rule can make it quiet.
- A client who removes the connector without revoking it is not detected. The calls stop and the connection becomes quiet.
- Nothing adds a source group back after a Member removes it.
