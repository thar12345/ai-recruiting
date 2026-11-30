import { randomBytes, randomUUID } from "node:crypto";

import {
  Client,
  StreamableHTTPClientTransport,
  auth,
  extractResourceMetadataUrl,
  type FetchLike,
  type OAuthClientMetadata,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  type StoredOAuthClientInformation,
  type StoredOAuthTokens,
} from "@modelcontextprotocol/client";
import { mcpAuthorizationResponseUrl, mcpIssuer } from "@provena/contracts";
import {
  contextAskMemberQuestionCode,
  type ClientContextSourceGroup,
} from "@provena/domain";
import type { ClientContextSyncProfile } from "@provena/testkit";

import {
  SimulatedSyncFailure,
  askCodeFor,
  finishOutcomes,
  planSync,
  requireLocalUrl,
  submitOutcomes,
  type AskResultOutcome,
  type ItemIntake,
  type OpenRequest,
  type PlannedSubmission,
  type SubmitOutcome,
  type SyncCorpus,
} from "./simulated-sync.ts";

/**
 * Signs in to the connector the way a client's assistant does, through the discovery, registration,
 * authorize and token routes of the connector itself, and then runs a sync with the real MCP client
 * over HTTP. The only step done another way is the one a person does in a browser: pressing Allow on
 * the consent page, which here calls the same application commands the page calls, through a port.
 * Every request the SDK or this module makes passes the loopback guard first.
 */

const clientName = "Provena simulated assistant (synthetic)";
const handlePath = /^\/connect\/mcp\/authorize\/([A-Za-z0-9_-]{43})$/u;
const maximumRetryAfterSeconds = 60;
const maximumRetries = 3;
const maximumRounds = 5;

export const signInFailureReasons = [
  "connector_unavailable",
  "no_challenge",
  "authorize_failed",
  "consent_needs_review",
  "consent_refused",
  "callback_mismatch",
  "not_authorized",
] as const;
export type SignInFailureReason = (typeof signInFailureReasons)[number];

/** Sign-in stopped. The reason is one of a closed list, so a message never carries a value. */
export class SignInFailed extends Error {
  readonly reason: SignInFailureReason;

  constructor(reason: SignInFailureReason) {
    super(`The simulated assistant could not sign in: ${reason}.`);
    this.name = "SignInFailed";
    this.reason = reason;
  }
}

export type ConsentRequest = Readonly<{
  handle: string;
  inviteToken: string;
  contactName: string;
  contactTitle: string;
  sourceGroups: readonly ClientContextSourceGroup[];
}>;

export type ConsentAnswer =
  | Readonly<{
      outcome: "connected";
      redirectUri: string;
      state: string;
      code: string;
    }>
  | Readonly<{
      outcome:
        "needs_review" | "unavailable" | "invite_required" | "invalid_request";
    }>;

/**
 * Pressing Allow. The database-backed port calls the consent page's own commands, and tests hand in
 * a fake. It never sees an address, so it can be given nothing to fetch.
 */
export interface ConsentPort {
  accept(request: ConsentRequest): Promise<ConsentAnswer>;
  close(): Promise<void>;
}

/** A fetch that refuses any address off this machine and never follows a redirect by itself. */
export function createGuardedFetch(
  base: FetchLike = (url, init) => fetch(url, init),
): FetchLike {
  return async (input, init) => {
    requireLocalUrl(input, "request address");
    return base(input, { ...init, redirect: "manual" });
  };
}

type ProviderOptions = Readonly<{
  redirectUrl: string;
  issuer: string;
  inviteToken: string;
  contact: Readonly<{
    contactName: string;
    contactTitle: string;
    sourceGroups: readonly ClientContextSourceGroup[];
  }>;
  consent: ConsentPort;
  fetch: FetchLike;
}>;

/**
 * The client's side of the OAuth flow, with everything kept in memory: the registered client, the
 * PKCE verifier, the discovery state and the tokens. Nothing is written anywhere, so a run leaves no
 * credential behind.
 */
class SimulatedOAuthProvider implements OAuthClientProvider {
  readonly redirectUrl: string;
  callback: URLSearchParams | undefined;
  readonly #options: ProviderOptions;
  readonly #state = randomBytes(18).toString("base64url");
  #clientInformation: StoredOAuthClientInformation | undefined;
  #tokens: StoredOAuthTokens | undefined;
  #verifier: string | undefined;
  #discovery: OAuthDiscoveryState | undefined;

  constructor(options: ProviderOptions) {
    this.#options = options;
    this.redirectUrl = options.redirectUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      redirect_uris: [this.redirectUrl],
      client_name: clientName,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    };
  }

  state(): string {
    return this.#state;
  }

  clientInformation(): StoredOAuthClientInformation | undefined {
    return this.#clientInformation;
  }

  saveClientInformation(information: StoredOAuthClientInformation): void {
    this.#clientInformation = information;
  }

  tokens(): StoredOAuthTokens | undefined {
    return this.#tokens;
  }

  saveTokens(tokens: StoredOAuthTokens): void {
    this.#tokens = tokens;
  }

  saveCodeVerifier(verifier: string): void {
    this.#verifier = verifier;
  }

  codeVerifier(): string {
    if (this.#verifier === undefined) throw new SignInFailed("not_authorized");
    return this.#verifier;
  }

  saveDiscoveryState(state: OAuthDiscoveryState): void {
    this.#discovery = state;
  }

  discoveryState(): OAuthDiscoveryState | undefined {
    return this.#discovery;
  }

  async redirectToAuthorization(authorizationUrl: URL): Promise<void> {
    const authorize = requireLocalUrl(authorizationUrl, "authorize address");
    const response = await this.#options.fetch(authorize);
    const location = response.headers.get("location");
    await response.body?.cancel().catch(() => undefined);
    if (response.status !== 302 || location === null)
      throw new SignInFailed("authorize_failed");
    const consentPage = requireLocalUrl(
      new URL(location, authorize),
      "consent page address",
    );
    const handle = handlePath.exec(consentPage.pathname)?.[1];
    if (handle === undefined) throw new SignInFailed("authorize_failed");

    const answer = await this.#options.consent.accept({
      handle,
      inviteToken: this.#options.inviteToken,
      ...this.#options.contact,
    });
    if (answer.outcome === "needs_review")
      throw new SignInFailed("consent_needs_review");
    if (answer.outcome !== "connected")
      throw new SignInFailed("consent_refused");

    // The browser would now follow the redirect to the client's own address. The assistant reads the
    // parameters from it instead and never listens there.
    const callback = requireLocalUrl(
      mcpAuthorizationResponseUrl(answer.redirectUri, {
        code: answer.code,
        state: answer.state,
        issuer: this.#options.issuer,
      }),
      "callback address",
    );
    if (
      `${callback.origin}${callback.pathname}` !== this.redirectUrl ||
      callback.searchParams.get("state") !== this.#state ||
      callback.searchParams.get("iss") !== this.#options.issuer ||
      answer.state !== this.#state
    )
      throw new SignInFailed("callback_mismatch");
    this.callback = callback.searchParams;
  }
}

export type SignedInSession = Readonly<{
  client: Client;
  close: () => Promise<void>;
}>;

export type SignInOptions = Readonly<{
  connectorUrl: URL;
  inviteToken: string;
  contact: ProviderOptions["contact"];
  consent: ConsentPort;
  /** The fetch under the guard. Tests replace it; the default is the platform fetch. */
  fetch?: FetchLike;
  /** The port of the loopback address registered as the client's redirect. It is never listened on. */
  callbackPort?: number;
}>;

/**
 * Probe the connector for its sign-in challenge, register, authorize through the consent step,
 * exchange the code and connect. A 404 means the connector's gate is off.
 */
export async function signIn(options: SignInOptions): Promise<SignedInSession> {
  const connectorUrl = requireLocalUrl(options.connectorUrl, "connector");
  const guarded = createGuardedFetch(options.fetch);
  const probe = await guarded(connectorUrl, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: "{}",
  });
  await probe.body?.cancel().catch(() => undefined);
  if (probe.status === 404) throw new SignInFailed("connector_unavailable");
  const metadataUrl =
    probe.status === 401 ? extractResourceMetadataUrl(probe) : undefined;
  if (metadataUrl === undefined) throw new SignInFailed("no_challenge");
  requireLocalUrl(metadataUrl, "discovered resource metadata address");

  const callbackPort =
    options.callbackPort ?? 49_152 + Math.floor(Math.random() * 16_000);
  const provider = new SimulatedOAuthProvider({
    redirectUrl: `http://127.0.0.1:${String(callbackPort)}/callback`,
    issuer: mcpIssuer(connectorUrl.origin),
    inviteToken: options.inviteToken,
    contact: options.contact,
    consent: options.consent,
    fetch: guarded,
  });
  let started;
  try {
    started = await auth(provider, {
      serverUrl: connectorUrl,
      resourceMetadataUrl: metadataUrl,
      fetchFn: guarded,
    });
  } finally {
    // Allow is the only step that needs the consent port, and a port may hold the local Supabase
    // lock, which no other local command can take while it is held. A long-lived mode must not keep it.
    await options.consent.close().catch(() => undefined);
  }
  const code = provider.callback?.get("code");
  if (started !== "REDIRECT" || code === null || code === undefined)
    throw new SignInFailed("not_authorized");
  const issuer = provider.callback?.get("iss");
  const exchanged = await auth(provider, {
    serverUrl: connectorUrl,
    resourceMetadataUrl: metadataUrl,
    authorizationCode: code,
    ...(issuer === null || issuer === undefined ? {} : { iss: issuer }),
    fetchFn: guarded,
  });
  if (exchanged !== "AUTHORIZED") throw new SignInFailed("not_authorized");

  const client = new Client({
    name: "provena-simulated-assistant",
    version: "0.0.0",
  });
  const transport = new StreamableHTTPClientTransport(connectorUrl, {
    authProvider: provider,
    fetch: guarded,
  });
  await client.connect(transport);
  return {
    client,
    close: async () => {
      await client.close().catch(() => undefined);
    },
  };
}

export const syncToolNames = [
  "provena_start_sync",
  "provena_submit_context",
  "provena_finish_request",
  "provena_connection_status",
] as const;
export type SyncToolName = (typeof syncToolNames)[number];

export type ToolAnswer =
  | Readonly<{ ok: true; data: Readonly<Record<string, unknown>> }>
  | Readonly<{ ok: false; code: string; retryAfterSeconds: number | null }>;

/** The four connector tools, as far as a sync needs them. */
export interface SyncToolPort {
  call(
    name: SyncToolName,
    args: Readonly<Record<string, unknown>>,
  ): Promise<ToolAnswer>;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The tool error the runner writes: a closed code and, for a rate limit, the seconds to wait. */
function toolError(content: unknown): ToolAnswer {
  let code = "unknown";
  let retryAfterSeconds: number | null = null;
  if (Array.isArray(content)) {
    for (const block of content) {
      if (!isRecord(block) || typeof block.text !== "string") continue;
      try {
        const parsed: unknown = JSON.parse(block.text);
        const error = isRecord(parsed) ? parsed.error : undefined;
        if (isRecord(error) && typeof error.code === "string") {
          code = /^[a-z_]{1,40}$/u.test(error.code) ? error.code : "unknown";
          if (
            typeof error.retryAfterSeconds === "number" &&
            Number.isFinite(error.retryAfterSeconds)
          )
            retryAfterSeconds = error.retryAfterSeconds;
        }
      } catch {
        // A block that is not JSON is not the runner's error.
      }
    }
  }
  return { ok: false, code, retryAfterSeconds };
}

export function mcpToolPort(client: Pick<Client, "callTool">): SyncToolPort {
  return {
    call: async (name, args) => {
      let result;
      try {
        result = await client.callTool({ name, arguments: { ...args } });
      } catch {
        throw new SimulatedSyncFailure("tool_error");
      }
      if (result.isError === true) return toolError(result.content);
      if (!isRecord(result.structuredContent))
        throw new SimulatedSyncFailure("malformed_answer");
      return { ok: true, data: result.structuredContent };
    },
  };
}

export type SyncReport = Readonly<{
  rounds: number;
  /** Tool calls by tool and outcome: `ok` or the closed code of a tool error. */
  calls: Readonly<Record<string, Readonly<Record<string, number>>>>;
  /** What intake answered for each item, by fixture key. */
  fixtures: Readonly<Record<string, SubmitOutcome>>;
  askResults: Readonly<Record<AskResultOutcome, number>>;
}>;

export type RunSyncOptions = Readonly<{
  corpus: SyncCorpus;
  profile: ClientContextSyncProfile;
  availableSourceGroups: readonly ClientContextSourceGroup[];
  partCharacters: number;
  runId: string;
  sleep: (milliseconds: number) => Promise<void>;
  newKey?: () => string;
}>;

function text(value: unknown): string {
  if (typeof value !== "string" || value === "")
    throw new SimulatedSyncFailure("malformed_answer");
  return value;
}

function nullableText(value: unknown): string | null {
  return value === null ? null : text(value);
}

function members(value: unknown): readonly Readonly<Record<string, unknown>>[] {
  if (!Array.isArray(value) || !value.every(isRecord))
    throw new SimulatedSyncFailure("malformed_answer");
  return value;
}

function openRequests(data: Readonly<Record<string, unknown>>) {
  return members(data.requests).map((request): OpenRequest => {
    const scope = request.scope;
    if (scope !== "company" && scope !== "role")
      throw new SimulatedSyncFailure("malformed_answer");
    return {
      requestId: text(request.requestId),
      scope,
      roleTitle: nullableText(request.roleTitle),
      roleReference: nullableText(request.roleReference),
      asks: members(request.asks).map((ask) => ({
        askId: text(ask.askId),
        // A Member's question has no catalogue code and no corpus item answers it, so the run
        // reports it as nothing found rather than stopping.
        askCode:
          ask.author === "provena_member"
            ? contextAskMemberQuestionCode
            : askCodeFor(text(ask.ask), scope),
      })),
    };
  });
}

function submitOutcome(data: Readonly<Record<string, unknown>>): SubmitOutcome {
  const outcome = submitOutcomes.find(
    (candidate) => candidate === data.outcome,
  );
  if (outcome === undefined) throw new SimulatedSyncFailure("malformed_answer");
  return outcome;
}

/**
 * Run one sync: read the open asks, send what the corpus holds for them part by part, report what
 * was found for each ask of each request, and read again until nothing is open. A rate limit is
 * waited out and retried with the same key. Anything else unexpected stops the run. The report holds
 * counts and closed outcomes, never an id or any text.
 */
export async function runSync(
  tools: SyncToolPort,
  options: RunSyncOptions,
): Promise<SyncReport> {
  const newKey = options.newKey ?? randomUUID;
  const calls: Record<string, Record<string, number>> = {};
  const fixtures: Record<string, SubmitOutcome> = {};
  const askResults: Record<AskResultOutcome, number> = {
    found: 0,
    nothing_found: 0,
    source_unavailable: 0,
    declined: 0,
  };
  const sent = new Set<string>();
  const tally = (tool: string, outcome: string) => {
    const byOutcome = (calls[tool] ??= {});
    byOutcome[outcome] = (byOutcome[outcome] ?? 0) + 1;
  };

  async function call(name: SyncToolName, args: Record<string, unknown>) {
    for (let attempt = 0; ; attempt += 1) {
      const answer = await tools.call(name, args);
      if (answer.ok) {
        tally(name, "ok");
        return answer.data;
      }
      tally(name, answer.code);
      if (answer.code !== "rate_limited")
        throw new SimulatedSyncFailure("tool_error");
      if (attempt >= maximumRetries)
        throw new SimulatedSyncFailure("rate_limited");
      const seconds = Math.min(
        Math.max(answer.retryAfterSeconds ?? 1, 1),
        maximumRetryAfterSeconds,
      );
      await options.sleep(seconds * 1000);
    }
  }

  async function submit(submission: PlannedSubmission): Promise<SubmitOutcome> {
    let outcome: SubmitOutcome = "received";
    for (const [index, part] of submission.parts.entries()) {
      const args: Record<string, unknown> = {
        askId: submission.askId,
        kind: submission.kind,
        sourceGroup: submission.sourceGroup,
        originLabel: submission.originLabel,
        title: submission.title,
        content: part,
        partIndex: index + 1,
        partCount: submission.parts.length,
        idempotencyKey: newKey(),
      };
      if (submission.roleReference !== null)
        args.roleReference = submission.roleReference;
      if (submission.sourceDate !== null)
        args.sourceDate = submission.sourceDate;
      if (submission.itemKey !== null) args.itemKey = submission.itemKey;
      outcome = submitOutcome(await call("provena_submit_context", args));
      if (outcome !== "received") break;
    }
    return outcome;
  }

  let rounds = 0;
  for (;;) {
    const started = await call("provena_start_sync", {
      availableSourceGroups: [...options.availableSourceGroups],
    });
    const requests = openRequests(started);
    if (requests.length === 0) break;
    if (rounds >= maximumRounds)
      throw new SimulatedSyncFailure("rounds_exhausted");
    rounds += 1;
    const planned = planSync(requests, options.profile, options.corpus, {
      partCharacters: options.partCharacters,
      runId: options.runId,
      alreadySent: sent,
    });
    for (const request of planned) {
      const intakes: ItemIntake[] = [];
      for (const submission of request.submissions) {
        const outcome = await submit(submission);
        sent.add(submission.fixtureKey);
        fixtures[submission.fixtureKey] = outcome;
        intakes.push({ askId: submission.askId, outcome });
      }
      const results = finishOutcomes(request.asks, intakes);
      const finished = await call("provena_finish_request", {
        requestId: request.requestId,
        results: results.map((result) => ({ ...result })),
      });
      if (finished.outcome !== "recorded")
        throw new SimulatedSyncFailure("unexpected_outcome");
      for (const result of results) askResults[result.outcome] += 1;
    }
  }
  await call("provena_connection_status", {});
  return { rounds, calls, fixtures, askResults };
}
