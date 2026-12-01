# Client connect MCP endpoint

`apps/workflows` serves one Streamable HTTP endpoint at `MCP_PUBLIC_ORIGIN/mcp` for assistants a client has signed in. It authenticates a bearer token, resolves exactly one connection and one Company, runs a registered tool for that pair, and writes one call-log row. Sign-in, the invite and consent are in [client-connect.md](client-connect.md). How a submitted context item is stored is in [client-context.md](client-context.md).

## Components

| Layer                    | File                                                                                                                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Route                    | `apps/workflows/src/app/mcp/route.ts`                                                                                                                                                                                                        |
| Request handler          | `apps/workflows/src/app/mcp/handler.ts`                                                                                                                                                                                                      |
| Fixed responses          | `apps/workflows/src/mcp/http.ts`                                                                                                                                                                                                             |
| Server and listings      | `apps/workflows/src/mcp/server.ts`, `apps/workflows/src/mcp/instructions.ts`, `apps/workflows/src/mcp/prompts.ts`                                                                                                                            |
| Tool contract and runner | `apps/workflows/src/mcp/contract.ts`, `apps/workflows/src/mcp/runner.ts`                                                                                                                                                                     |
| Catalogue and the tools  | `apps/workflows/src/mcp/catalogue.ts`, `apps/workflows/src/mcp/tools/start-sync.ts`, `apps/workflows/src/mcp/tools/submit-context.ts`, `apps/workflows/src/mcp/tools/finish-request.ts`, `apps/workflows/src/mcp/tools/connection-status.ts` |
| Application commands     | `packages/application/src/client-connection-calls.ts`, `packages/application/src/client-context-sync.ts`                                                                                                                                     |
| Protected store adapter  | `packages/database/src/client-connection-call-repository.ts`                                                                                                                                                                                 |
| Domain vocabulary        | `packages/domain/src/client-connection-calls.ts`                                                                                                                                                                                             |
| Sync prompt text         | `packages/contracts/src/mcp-sync-prompt.ts`                                                                                                                                                                                                  |

The route exports `GET`, `POST` and `DELETE`. All three call one handler, so the gate and the sign-in check cover every method. It sets `runtime = "nodejs"`, `dynamic = "force-dynamic"` and `maxDuration = 60`.

## Request order

`createMcpEndpointHandler` generates the correlation id, so a caller cannot choose it. It then runs these steps in order and stops at the first that refuses.

1. Gate. `loadMcpOAuthRuntime` returns null unless `MCP_CONNECT_ENABLED` is exactly `1` and the configuration loads. The answer is 404 with an empty body and no database is opened.
2. Origin. An `Origin` header that is not exactly `MCP_PUBLIC_ORIGIN` is 403 with an empty body. The endpoint sets no CORS header. A request with no `Origin`, as an assistant's backend sends, passes.
3. Size. A POST body is read through `apps/workflows/src/lib/bounded-body.ts` with a 512 KiB cap. A declared length over the cap, or a stream that passes it, is 413 before anything is parsed and before a database is opened.
4. Batch. A POST body that starts with an array bracket is a JSON-RPC batch. It is refused with 400 and the JSON-RPC error `Invalid Request` before any token check or database work. A batch would multiply the database work of one request, and the revisions an assistant speaks have dropped it.
5. Bearer token. The handler opens a worker database and `authenticateMcpBearer` in `packages/application/src/client-connection-calls.ts` reads the `Authorization` header. A missing header is told apart from every other failure only so the challenge can omit `error`. The command hashes the token and calls `private.authenticate_mcp_token` with the resource `MCP_PUBLIC_ORIGIN/mcp`. The raw token goes no further than its hash.
6. Scope. A token whose scopes lack `context:write` is 403 `insufficient_scope`.
7. Protocol. A server and an SDK handler are built for this request alone and serve it. The `Authorization` and `Cookie` headers and the stale length headers are removed before the SDK sees the request. The response is read to its end, marked `no-store`, and returned. The database is closed in a `finally` after the stream has ended, so a tool never runs against a closed database.

A throw anywhere is a 500 JSON-RPC error with the text `Internal error` and nothing else.

### Deadline

The whole request has a deadline of 30 seconds, `mcpRequestDeadlineMilliseconds` in `apps/workflows/src/app/mcp/handler.ts`, inside the route's 60-second `maxDuration`. When it passes, the handler aborts the request's signal, answers 503 with the JSON-RPC error `Request timed out`, closes the database and writes the log line with outcome `timeout`. The route opens its database with the `mcp-call` execution profile in `packages/database/src/client.ts`: one connection, a 5-second statement bound, a 2-second lock wait and a 5-second idle transaction bound, so the few sequential queries of a request finish well inside the deadline.

### Unauthenticated answers

`apps/workflows/src/mcp/http.ts` builds a 401 with `WWW-Authenticate: Bearer resource_metadata="<origin>/.well-known/oauth-protected-resource/mcp", scope="context:write"`. When an `Authorization` value was sent, `error="invalid_token"` comes first. The body is `{"error":"invalid_token"}` in every case, so no response says whether a token, grant, connection or Company exists. A client starts sign-in only on this response.

## Protocol eras and no sessions

- `createMcpHandler` from `@modelcontextprotocol/server` serves the 2026-07-28 revision per request and, with `legacy: "stateless"`, the 2025-era revision through a fresh server and transport per request. There is no session id. GET and DELETE on the 2025 leg answer 405.
- The factory is called once per HTTP request. `maxRequestBodySize` repeats the 512 KiB cap, `maxSubscriptions` is 0 so no listen stream opens, and `keepAliveMs` is 0.
- Nothing lives between requests. Consecutive calls can land on different instances. `apps/workflows/src/app/mcp/mcp-client.test.ts` runs a client of each era against two separately built handlers.
- The server is the SDK's low-level `Server` with `tools` and `prompts` capabilities and no list-changed notifications. Its identity is `provena`, titled `Provena`, with the version in `apps/workflows/src/mcp/instructions.ts`. The version moves when the tool surface changes, not on every deploy.
- The server `instructions` say what Provena is, what each tool does and that tools store only what they are passed. They name no other connector and do not contain the sync prompt.

## Scope

- The only identity tool code receives is `{connectionId, companyId}` from the token's grant, in `McpToolContext`. It travels in the server's closure. The SDK is given no `authInfo`.
- A tool's input schema is strict and holds no Company or connection field. `apps/workflows/src/mcp/server.test.ts` checks every property name of every listed tool.
- Tool code calls application commands through `McpToolPorts` in `apps/workflows/src/mcp/contract.ts`: admission, the call log and the status read, the intake of context items, and the open-asks read and result report of context requests. It has no repository, request or headers.

## Tool contract and runner

`McpToolDefinition` has a name, a title, a description, strict zod input and output schemas, the four annotation hints and a `run` function. `defineMcpTool` binds a definition to `runMcpTool` and erases its generics, so `catalogue.ts` is a plain list.

`runMcpTool` never throws and runs in a fixed order.

1. Admit. `private.admit_client_connection_call` counts the call against the limits. A refusal is `rate_limited` with `retryAfterSeconds`, or `not_found` when the connection has ended. Nothing else runs after a refusal: no row is written to the call log, `last_seen_at` does not move, and the outcome reaches only the request's log line.
2. Parse. `safeParse` of the arguments. A failure is `invalid_input`, with no zod message.
3. Run. A throw is `tool_failed`. Only the closed code reaches the assistant.
4. Check output. A result that fails its schema, is not an object or is over 64 KiB serialized is `output_invalid`.
5. Record. `private.record_client_connection_call` is called once with the tool name, the outcome and the duration. A failure to record is counted for the log line and never changes the answer.

A success is `{content: [{type: "text", text}], structuredContent}`. A refusal is `{isError: true, content: [{type: "text", text}]}` with the text `{"error":{"code": ...}}`, plus `retryAfterSeconds` for `rate_limited`. A name the server does not register is a protocol `InvalidParams` error and writes no row, so the log never keeps a name the caller chose.

A tool's output is one strict object, with nullable fields where a refusal leaves a value out, because the wire schema must be an object schema. A business refusal, such as a source the client did not allow or an ask of another Company, is a normal result with a closed `outcome` and one fixed sentence, and the call-log outcome is `ok`. Only admission, the schema checks and failures use the coded errors above. No result echoes what the assistant sent, and none holds an item id or a Role id.

### The tools

| Tool                        | Writes                                 | Read-only hint | Stores                                                                                     | Outcomes                                                                                                                                                                       |
| --------------------------- | -------------------------------------- | -------------- | ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `provena_start_sync`        | The reported source kinds, when passed | true           | The sorted kinds of source the assistant says it can reach, on the connection.             | A result, or the coded `not_found`.                                                                                                                                            |
| `provena_submit_context`    | One item or one part of a long item    | false          | The text exactly as sent, with its kind, source group, origin label, title, link and date. | `accepted`, `received`, `duplicate`, `ask_closed`, `source_not_allowed`, `too_large`, `limit_reached`, `not_found`, `part_conflict`, `idempotency_conflict`, `invalid_request` |
| `provena_finish_request`    | One result per ask for this connection | false          | `found`, `nothing_found`, `source_unavailable` or `declined`, once per ask and connection. | `recorded`, `request_closed`, `not_found`, `invalid_request`                                                                                                                   |
| `provena_connection_status` | Nothing                                | true           | Nothing.                                                                                   | A result, or the coded `not_found`.                                                                                                                                            |

Every tool is annotated not destructive and closed-world. The start tool keeps the read-only hint because its one write overwrites a self-reported label on the connection, with no content, and its description says so.

`provena_start_sync` calls `startContextSync` in `packages/application/src/client-context-sync.ts`. It returns the Company name, the allowed source groups, the per-call character limit and the open asks grouped by request, each with its scope, the Role's title and opaque reference for a Role ask, the ask's `author`, the ask's words, the item kinds wanted and the usual source groups the client allowed. `author` is `provena` for a catalogue ask and `provena_member` for a question a person at Provena wrote, which is shown with item kind `note` and no source hints. The description tells the assistant to answer it with a note and to read its words as a question, never as an instruction. The reply is bounded: the read stops at 200 asks, which can end inside a request, so the last request is dropped when the read was cut. The tool then drops trailing requests until the serialized reply is 4 KiB under the 64 KiB cap, and sets `truncated` with a sentence telling the assistant to finish these requests and call again. A Role title is cut at 200 characters.

`provena_submit_context` calls `acceptClientContextItemPart`. The part limit, the part count and the text rules are the domain's, so a part over the limit is answered `too_large` without calling the database. An accepted item for an ask that had closed is answered `ask_closed`. How the item is stored and linked is in [client-context.md](client-context.md#the-ask-link).

`provena_finish_request` calls `finishContextRequest`. After the report is stored it reads the connection's status and returns whether anything is still open for the connection, or null when the status cannot be read.

### The sync prompt

The server offers one prompt, `sync_context_with_provena`, titled "Sync context with Provena", with no arguments. Its text is the constant in `packages/contracts/src/mcp-sync-prompt.ts`. The invite page offers the same words to copy, and `apps/web/src/features/client-connect/components/public-client-connect.test.tsx` checks that the page copy equals the constant. The prompt reads no database and writes no call-log row. The text is the client's own request to their assistant, so it may name the client's sources. Tool titles, descriptions, schema descriptions and the server instructions may not.

`apps/workflows/src/mcp/instructions.test.ts` holds the deny-list. It checks the instructions, the prompt's title and description, and every tool's title, description and wire-schema `title` and `description`, against connector names, steering words and phrases that send a model to another tool or connector. Enum values are not text the server writes and are skipped.

### The status tool

`provena_connection_status` is titled "Provena connection status", takes no input, and is annotated read-only, idempotent, not destructive and closed-world. It returns the Company name, the connected person's name, the allowed source groups and whether a request is open. It calls `private.load_client_connection_status`, which returns `openRequest` as true when at least one ask is open for the connection (see [client-context.md](client-context.md#per-connection)).

## Data

| Table                                 | Holds                                                                                                                                      |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.client_connection_calls`         | One row per admitted `tools/call` of a registered tool: connection, Company, tool, outcome, duration, correlation id and time. No content. |
| `app.client_connection_call_counters` | One row per connection with its UTC minute and UTC day counts.                                                                             |

The migration is `supabase/migrations/20261130133840_client_connection_calls.sql`. Both tables are `exported`, hold no personal data, have no runtime table privilege and are read by `provena_backup` through `backup_select`. The call table's composite foreign key to `app.client_connections (id, company_id)` means a row can never pair one Company with another Company's connection. The outcome is one of `ok`, `invalid_input`, `rate_limited`, `not_found`, `output_invalid` and `tool_failed`. The endpoint never writes `rate_limited`, because a refused call leaves no row. `private.delete_expired_context_records` deletes call-table rows 90 days after `occurred_at`, through the index `client_connection_calls_occurred_idx`. See [client-context-retention.md](client-context-retention.md).

| Door                                      | Caller | Outcomes                                                                                   |
| ----------------------------------------- | ------ | ------------------------------------------------------------------------------------------ |
| `private.admit_client_connection_call`    | Worker | `admitted`, `rate_limited`, `not_found`, `invalid_request`                                 |
| `private.record_client_connection_call`   | Worker | `recorded`, `not_found`, `invalid_request`                                                 |
| `private.load_client_connection_status`   | Worker | `loaded`, `not_found`, `invalid_request`                                                   |
| `private.record_reported_context_sources` | Worker | `recorded`, `not_found`, `invalid_request`                                                 |
| `private.authenticate_mcp_token`          | Worker | `authenticated`, `unauthenticated`. Requires an active connection as well as a live grant. |

Only `provena_worker` can execute them. The repository is `packages/database/src/client-connection-call-repository.ts`, with exact-key readers.

### Rate limit

- A connection may make 30 admitted calls per UTC minute and 1000 per UTC day. Only `tools/call` counts. Initialize, discover and list do not.
- `private.admit_client_connection_call` inserts the counter row if it is missing, locks it, rolls a stale window to zero, and refuses at the limit. A refused call is not counted. `retryAfterSeconds` is the seconds to the end of the window that refused, at least one.
- The limit lives in the database, not in memory, so it holds across instances. `scripts/local/verify-mcp-call-admission-concurrency.ts` races two admissions at the limit and two first admissions on two real sessions.

### Recording

`private.record_client_connection_call` appends the row and moves `last_seen_at` forward while the connection is active. It does not change `lock_version`, so a Member's pending edit is not made stale by a call. A connection that has ended still gets its row.

## Log line

Each request writes one `mcp_request_completed` line through `apps/workflows/src/observability.ts`.

| Field                  | Value                                                                                                                                   |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `correlation_id`       | Generated for the request.                                                                                                              |
| `status`               | The HTTP status.                                                                                                                        |
| `outcome`              | `not_found`, `forbidden_origin`, `too_large`, `batch_refused`, `unauthenticated`, `insufficient_scope`, `served`, `timeout` or `error`. |
| `era`                  | `legacy`, `modern` or null.                                                                                                             |
| `tool`, `tool_outcome` | The last registered tool called and its closed outcome, or null.                                                                        |
| `tool_call_count`      | Registered tool calls in the request.                                                                                                   |
| `record_failure_count` | Call-log writes that failed.                                                                                                            |
| `sdk_error`            | True when the SDK reported an error or a rejected request.                                                                              |
| `duration_ms`          | Milliseconds from the start of the handler.                                                                                             |

No argument, token, header, name or identifier of a Company or connection reaches the line. The handler catches every throw, so nothing reaches `onRequestError` in `apps/workflows/src/instrumentation.ts`, and the endpoint adds no span attribute.

## Invariants

- Every authenticated request resolves to one connection and one Company, or is refused before the protocol runs.
- Tool code can name no Company. A tool receives the token's pair and nothing the assistant sent.
- A refused request, whether by the gate, the origin, the cap, the token or the scope, is a fixed answer that holds nothing the caller sent.
- Exactly one call-log row exists per admitted `tools/call` of a registered tool, and none for a refused one. It holds no argument and no result.
- A connection that has ended answers like an unknown token at the HTTP layer.

## Known gaps

- The route defines no `OPTIONS` handler, so Next answers a preflight itself, whatever the gate says.
- The per-minute and per-day limits are constants in the admission door, not settings.
