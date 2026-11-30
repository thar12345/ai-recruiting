import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

import {
  mcpAuthorizationServerMetadata,
  mcpProtectedResourceMetadata,
} from "@provena/contracts";
import { contextAskCatalogue } from "@provena/domain";

import type {
  ConsentAnswer,
  ConsentPort,
  ConsentRequest,
} from "./simulated-assistant-session.ts";

/**
 * A small loopback stand-in for the connector, for the tests of the simulator: the two discovery
 * documents, registration, authorize, the token exchange with PKCE, and an MCP endpoint that answers
 * `initialize` and the four sync tools from memory. It models only what the simulator's own code
 * depends on. The real routes, doors and intake are covered by the integration check.
 */

export type FakeAsk = Readonly<{ askId: string; code: string }>;
export type FakeRequest = Readonly<{
  requestId: string;
  scope: "company" | "role";
  roleTitle: string | null;
  roleReference: string | null;
  asks: readonly FakeAsk[];
}>;

export type FakeSubmission = Readonly<{
  askId: string;
  kind: string;
  sourceGroup: string;
  title: string;
  content: string;
  partCount: number;
  outcome: string;
}>;

export type FakeConnectorOptions = Readonly<{
  /** `off` answers every route with 404, as a connector whose gate is closed does. */
  gate?: "on" | "off";
  allowedSourceGroups?: readonly string[];
  roleTitles?: readonly string[];
  /** The first this many tool calls answer rate_limited with a one second wait. */
  rateLimitFirst?: number;
  /** The token endpoint the authorization server metadata advertises. */
  tokenEndpoint?: string;
  /** Where the authorize route redirects the browser. */
  consentPageLocation?: (origin: string, handle: string) => string;
}>;

function asks(scope: "company" | "role"): readonly FakeAsk[] {
  return contextAskCatalogue
    .filter((ask) => ask.scope === scope)
    .map((ask) => ({ askId: randomUUID(), code: ask.code }));
}

function sha256Base64Url(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("base64url");
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

type Record_ = Readonly<Record<string, unknown>>;

function asRecord(value: unknown): Record_ {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record_)
    : {};
}

export class FakeConnector {
  readonly log: { method: string; path: string }[] = [];
  readonly submissions: FakeSubmission[] = [];
  readonly results: { askId: string; outcome: string }[] = [];
  readonly requests: readonly FakeRequest[];
  tokensIssued = 0;
  refreshes = 0;
  toolCalls = 0;
  registeredClients = 0;
  readonly #options: FakeConnectorOptions;
  readonly #server: Server;
  readonly #handles = new Map<
    string,
    { redirectUri: string; state: string; challenge: string; resource: string }
  >();
  readonly #codes = new Map<
    string,
    { challenge: string; redirectUri: string }
  >();
  readonly #accessTokens = new Set<string>();
  readonly #refreshTokens = new Set<string>();
  readonly #parts = new Map<string, string[]>();
  readonly #stored = new Set<string>();
  readonly #finished = new Set<string>();
  #origin = "";

  private constructor(options: FakeConnectorOptions) {
    this.#options = options;
    this.requests = [
      {
        requestId: randomUUID(),
        scope: "company",
        roleTitle: null,
        roleReference: null,
        asks: asks("company"),
      },
      ...(options.roleTitles ?? []).map((title) => ({
        requestId: randomUUID(),
        scope: "role" as const,
        roleTitle: title,
        roleReference: randomUUID(),
        asks: asks("role"),
      })),
    ];
    this.#server = createServer((request, response) => {
      void this.#handle(request, response).catch(() => {
        response.writeHead(500).end();
      });
    });
  }

  static async start(
    options: FakeConnectorOptions = {},
  ): Promise<FakeConnector> {
    const fake = new FakeConnector(options);
    await new Promise<void>((resolve) => {
      fake.#server.listen(0, "127.0.0.1", resolve);
    });
    fake.#origin = `http://127.0.0.1:${String((fake.#server.address() as AddressInfo).port)}`;
    return fake;
  }

  get origin(): string {
    return this.#origin;
  }

  get mcpUrl(): URL {
    return new URL(`${this.#origin}/mcp`);
  }

  /** The consent step, as the database would do it: a code for a handle the authorize route issued. */
  grant(handle: string): ConsentAnswer {
    const authorization = this.#handles.get(handle);
    if (authorization === undefined) return { outcome: "unavailable" };
    const code = randomBytes(32).toString("base64url");
    this.#codes.set(code, {
      challenge: authorization.challenge,
      redirectUri: authorization.redirectUri,
    });
    return {
      outcome: "connected",
      redirectUri: authorization.redirectUri,
      state: authorization.state,
      code,
    };
  }

  /** A consent port that grants every handle, or answers as `refuse` says. */
  consentPort(
    refuse?: ConsentAnswer["outcome"],
    tamper: (answer: ConsentAnswer) => ConsentAnswer = (answer) => answer,
  ): ConsentPort & {
    readonly accepted: ConsentRequest[];
    /** How many times the port was closed, and how many tool calls had been made at the last close. */
    readonly closes: () => Readonly<{
      count: number;
      toolCallsAtClose: number;
    }>;
  } {
    const accepted: ConsentRequest[] = [];
    let count = 0;
    let toolCallsAtClose = -1;
    return {
      accepted,
      closes: () => ({ count, toolCallsAtClose }),
      accept: (request) => {
        accepted.push(request);
        if (refuse !== undefined && refuse !== "connected")
          return Promise.resolve({ outcome: refuse });
        return Promise.resolve(tamper(this.grant(request.handle)));
      },
      close: () => {
        count += 1;
        toolCallsAtClose = this.toolCalls;
        return Promise.resolve();
      },
    };
  }

  async close(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.#server.close(() => {
        resolve();
      });
      this.#server.closeAllConnections();
    });
  }

  #json(response: ServerResponse, status: number, body: unknown, headers = {}) {
    response.writeHead(status, {
      "content-type": "application/json",
      ...headers,
    });
    response.end(JSON.stringify(body));
  }

  async #handle(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? "/", this.#origin);
    this.log.push({ method: request.method ?? "", path: url.pathname });
    if (this.#options.gate === "off") {
      await readBody(request);
      response.writeHead(404).end();
      return;
    }
    const path = url.pathname;
    if (path === "/.well-known/oauth-protected-resource/mcp") {
      this.#json(response, 200, mcpProtectedResourceMetadata(this.#origin));
    } else if (path === "/.well-known/oauth-authorization-server") {
      const metadata = mcpAuthorizationServerMetadata(this.#origin);
      this.#json(response, 200, {
        ...metadata,
        token_endpoint: this.#options.tokenEndpoint ?? metadata.token_endpoint,
      });
    } else if (path === "/oauth/register" && request.method === "POST") {
      const body = asRecord(JSON.parse(await readBody(request)));
      this.registeredClients += 1;
      this.#json(response, 201, {
        client_id: randomUUID(),
        client_id_issued_at: Math.floor(Date.now() / 1000),
        client_name: body.client_name,
        redirect_uris: body.redirect_uris,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
    } else if (path === "/oauth/authorize") {
      this.#authorize(url, response);
    } else if (path === "/oauth/token" && request.method === "POST") {
      this.#token(new URLSearchParams(await readBody(request)), response);
    } else if (path === "/mcp") {
      await this.#mcp(request, response);
    } else {
      response.writeHead(404).end();
    }
  }

  #authorize(url: URL, response: ServerResponse) {
    const query = url.searchParams;
    const redirectUri = query.get("redirect_uri");
    const challenge = query.get("code_challenge");
    const state = query.get("state");
    if (
      query.get("response_type") !== "code" ||
      query.get("code_challenge_method") !== "S256" ||
      redirectUri === null ||
      challenge === null ||
      state === null ||
      query.get("resource") !== `${this.#origin}/mcp`
    ) {
      response.writeHead(400).end();
      return;
    }
    const handle = randomBytes(32).toString("base64url");
    this.#handles.set(handle, {
      redirectUri,
      state,
      challenge,
      resource: `${this.#origin}/mcp`,
    });
    const location =
      this.#options.consentPageLocation?.(this.#origin, handle) ??
      `${this.#origin}/connect/mcp/authorize/${handle}`;
    response.writeHead(302, { location }).end();
  }

  #token(form: URLSearchParams, response: ServerResponse) {
    if (form.get("grant_type") === "refresh_token") {
      const presented = form.get("refresh_token") ?? "";
      if (!this.#refreshTokens.delete(presented)) {
        this.#json(response, 400, { error: "invalid_grant" });
        return;
      }
      this.refreshes += 1;
      this.#issue(response);
      return;
    }
    const code = form.get("code") ?? "";
    const issued = this.#codes.get(code);
    this.#codes.delete(code);
    if (
      form.get("grant_type") !== "authorization_code" ||
      issued === undefined ||
      form.get("redirect_uri") !== issued.redirectUri ||
      sha256Base64Url(form.get("code_verifier") ?? "") !== issued.challenge
    ) {
      this.#json(response, 400, { error: "invalid_grant" });
      return;
    }
    this.#issue(response);
  }

  #issue(response: ServerResponse) {
    const access = randomBytes(24).toString("base64url");
    const refresh = randomBytes(24).toString("base64url");
    this.#accessTokens.add(access);
    this.#refreshTokens.add(refresh);
    this.tokensIssued += 1;
    this.#json(response, 200, {
      access_token: access,
      token_type: "Bearer",
      expires_in: 3600,
      refresh_token: refresh,
      scope: "context:write",
    });
  }

  /** Every access token ends, as it does after its hour. A refresh token still works. */
  expireAccessTokens(): void {
    this.#accessTokens.clear();
  }

  async #mcp(request: IncomingMessage, response: ServerResponse) {
    const body = await readBody(request);
    const bearer = /^Bearer (.+)$/u.exec(
      request.headers.authorization ?? "",
    )?.[1];
    if (bearer === undefined || !this.#accessTokens.has(bearer)) {
      this.#json(
        response,
        401,
        { error: "invalid_token" },
        {
          "www-authenticate": `Bearer resource_metadata="${this.#origin}/.well-known/oauth-protected-resource/mcp", scope="context:write"`,
        },
      );
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405).end();
      return;
    }
    const message = asRecord(JSON.parse(body));
    const id = message.id;
    const method = message.method;
    if (id === undefined) {
      response.writeHead(202).end();
      return;
    }
    const reply = (result: unknown) => {
      this.#json(response, 200, { jsonrpc: "2.0", id, result });
    };
    const params = asRecord(message.params);
    if (method === "initialize") {
      reply({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "fake-connector", version: "0.0.0" },
      });
    } else if (method === "tools/list") {
      reply({ tools: [] });
    } else if (method === "tools/call") {
      reply(this.#tool(String(params.name), asRecord(params.arguments)));
    } else {
      this.#json(response, 200, {
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: "Method not found" },
      });
    }
  }

  #tool(name: string, args: Record_) {
    this.toolCalls += 1;
    if (this.toolCalls <= (this.#options.rateLimitFirst ?? 0))
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: { code: "rate_limited", retryAfterSeconds: 1 },
            }),
          },
        ],
      };
    const data = this.#toolData(name, args);
    return {
      content: [{ type: "text", text: JSON.stringify(data) }],
      structuredContent: data,
    };
  }

  #toolData(name: string, args: Record_): Record_ {
    const allowed = this.#options.allowedSourceGroups ?? [];
    if (name === "provena_start_sync")
      return {
        companyName: "Northwind (fake)",
        allowedSourceGroups: [...allowed],
        partMaximumCharacters: 100_000,
        requests: this.requests
          .filter((request) => !this.#finished.has(request.requestId))
          .map((request) => ({
            requestId: request.requestId,
            scope: request.scope,
            roleTitle: request.roleTitle,
            roleReference: request.roleReference,
            answerableUntil: "2099-01-01T00:00:00.000Z",
            asks: request.asks.map((ask) => ({
              askId: ask.askId,
              author: "provena",
              ask: contextAskCatalogue.find((entry) => entry.code === ask.code)
                ?.text,
              itemKinds: [],
              usualSourceGroups: [],
            })),
          })),
        truncated: false,
        summary: "fake",
      };
    if (name === "provena_submit_context") return this.#submit(args, allowed);
    if (name === "provena_finish_request") {
      const results = Array.isArray(args.results) ? args.results : [];
      for (const entry of results) {
        const result = asRecord(entry);
        this.results.push({
          askId: String(result.askId),
          outcome: String(result.outcome),
        });
      }
      this.#finished.add(String(args.requestId));
      return {
        outcome: "recorded",
        requestStatus: "fulfilled",
        recordedCount: results.length,
        alreadyReportedCount: 0,
        asksStillOpenInRequest: 0,
        anythingStillOpen: false,
        message: "fake",
      };
    }
    return {
      companyName: "Northwind (fake)",
      connectedPerson: "Fake Person",
      allowedSourceGroups: [...allowed],
      openRequest: false,
    };
  }

  #submit(args: Record_, allowed: readonly string[]): Record_ {
    const partCount = Number(args.partCount);
    const partIndex = Number(args.partIndex);
    const content = String(args.content);
    let outcome = "received";
    if (!allowed.includes(String(args.sourceGroup))) {
      outcome = "source_not_allowed";
    } else if (partCount === 1) {
      outcome = this.#complete(content);
    } else {
      const key = String(args.itemKey);
      const parts = this.#parts.get(key) ?? [];
      parts[partIndex - 1] = content;
      this.#parts.set(key, parts);
      if (parts.filter((part) => part !== undefined).length === partCount)
        outcome = this.#complete(parts.join(""));
    }
    this.submissions.push({
      askId: String(args.askId),
      kind: String(args.kind),
      sourceGroup: String(args.sourceGroup),
      title: String(args.title),
      content,
      partCount,
      outcome,
    });
    return { outcome, message: "fake", partsReceived: null, partCount: null };
  }

  #complete(text: string): string {
    if (this.#stored.has(text)) return "duplicate";
    this.#stored.add(text);
    return "accepted";
  }
}
