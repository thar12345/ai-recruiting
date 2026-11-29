import type {
  AdmitClientConnectionCallResult,
  ClientConnectionCallPort,
  ClientContextIntakePort,
  ClientContextRequestPort,
  ContextItemPartCommand,
  ContextItemPartResult,
  LoadClientConnectionStatusResult,
  LoadOpenContextAsksPortResult,
  McpAuthenticateTokenResult,
  McpConnectionScope,
  McpOAuthStore,
  RecordClientConnectionCallCommand,
  RecordClientConnectionCallResult,
  RecordContextAskResultsCommand,
  RecordContextAskResultsResult,
  RecordReportedContextSourcesCommand,
  RecordReportedContextSourcesResult,
} from "@provena/application";
import type { ClientContextSourceGroup, McpOAuthScope } from "@provena/domain";

import {
  FakeClientContextSync,
  type FakeContextRequest,
  type FakeContextRequestInput,
} from "./client-context-sync-fake.ts";

export type FakeMcpConnection = Readonly<{
  connectionId: string;
  companyId: string;
  companyName: string;
  contactName: string;
  sourceGroups: readonly ClientContextSourceGroup[];
}>;

export type FakeMcpCallRow = Readonly<{
  connectionId: string;
  companyId: string;
  tool: string;
  outcome: string;
  durationMs: number;
  correlationId: string;
}>;

type Grant = Readonly<{
  connection: FakeMcpConnection;
  scopes: readonly McpOAuthScope[];
}>;

/**
 * An in-memory connector database with any number of Companies. Tokens are
 * known by their SHA-256 hash, as the real door knows them, so a story can
 * prove two tokens resolve to two separate connections and that a token
 * never reaches a tool as anything but its pair. It admits `perMinute` calls
 * per connection, then answers rate_limited, and records every call row.
 */
export class FakeMcpConnectionStore
  implements
    ClientConnectionCallPort,
    ClientContextIntakePort,
    Pick<
      ClientContextRequestPort,
      "loadOpenContextAsks" | "recordContextAskResults"
    >,
    Pick<McpOAuthStore, "authenticateMcpToken">
{
  readonly calls: FakeMcpCallRow[] = [];
  readonly authenticated: string[] = [];
  /**
   * Set to make the named door throw, once per assignment, to prove a failure is contained. The
   * doors of a sync are named on `sync.failure`.
   */
  failure: "authenticate" | "admit" | "record" | "status" | null = null;
  /** The requests, asks, results and items of a sync, for the Companies of every grant. */
  readonly sync = new FakeClientContextSync((scope) =>
    this.activeConnection(scope),
  );
  perMinute = 30;
  private readonly grants = new Map<string, Grant>();
  private readonly admitted = new Map<string, number>();
  private readonly inactive = new Set<string>();
  private readonly lastSeen = new Map<string, number>();
  private tick = 0;

  /** Let `accessHash` act as `connection`, with the scopes a grant would carry. */
  grant(
    accessHash: string,
    connection: FakeMcpConnection,
    scopes: readonly McpOAuthScope[] = ["context:write"],
  ): this {
    this.grants.set(accessHash, { connection, scopes });
    return this;
  }

  /** Queue a request with its asks for a Company. Read it back through `sync.request`. */
  withAsks(input: FakeContextRequestInput): this {
    this.sync.addRequest(input);
    return this;
  }

  addRequest(input: FakeContextRequestInput): FakeContextRequest {
    return this.sync.addRequest(input);
  }

  closeRequest(
    requestId: string,
    status: "expired" | "cancelled" | "fulfilled",
  ): this {
    this.sync.closeRequest(requestId, status);
    return this;
  }

  supersedeRequest(requestId: string): this {
    this.sync.supersedeRequest(requestId);
    return this;
  }

  deactivate(connectionId: string): this {
    this.inactive.add(connectionId);
    return this;
  }

  setAdmittedCount(connectionId: string, count: number): this {
    this.admitted.set(connectionId, count);
    return this;
  }

  lastSeenOrdinal(connectionId: string): number | null {
    return this.lastSeen.get(connectionId) ?? null;
  }

  private maybeFail(door: NonNullable<FakeMcpConnectionStore["failure"]>) {
    if (this.failure === door) {
      this.failure = null;
      throw new Error("synthetic database failure");
    }
  }

  private find(scope: McpConnectionScope): FakeMcpConnection | null {
    for (const { connection } of this.grants.values()) {
      if (
        connection.connectionId === scope.connectionId &&
        connection.companyId === scope.companyId
      ) {
        return connection;
      }
    }
    return null;
  }

  private activeConnection(
    scope: McpConnectionScope,
  ): FakeMcpConnection | null {
    const connection = this.find(scope);
    return connection === null || this.inactive.has(scope.connectionId)
      ? null
      : connection;
  }

  async authenticateMcpToken(
    command: Readonly<{ accessHash: string; resource: string }>,
  ): Promise<McpAuthenticateTokenResult> {
    this.maybeFail("authenticate");
    this.authenticated.push(command.accessHash);
    const grant = this.grants.get(command.accessHash);
    if (
      grant === undefined ||
      this.inactive.has(grant.connection.connectionId)
    ) {
      return { outcome: "unauthenticated" };
    }
    return {
      outcome: "authenticated",
      grantId: "00000000-0000-4000-8000-0000000000aa",
      connectionId: grant.connection.connectionId,
      companyId: grant.connection.companyId,
      scopes: grant.scopes,
      accessExpiresAt: "2026-11-29T13:00:00.000Z",
    };
  }

  async admitClientConnectionCall(
    command: McpConnectionScope,
  ): Promise<AdmitClientConnectionCallResult> {
    this.maybeFail("admit");
    if (
      this.find(command) === null ||
      this.inactive.has(command.connectionId)
    ) {
      return { outcome: "not_found" };
    }
    const count = this.admitted.get(command.connectionId) ?? 0;
    if (count >= this.perMinute) {
      return {
        outcome: "rate_limited",
        window: "minute",
        retryAfterSeconds: 42,
      };
    }
    this.admitted.set(command.connectionId, count + 1);
    return { outcome: "admitted" };
  }

  async recordClientConnectionCall(
    command: RecordClientConnectionCallCommand,
  ): Promise<RecordClientConnectionCallResult> {
    this.maybeFail("record");
    if (this.find(command) === null) return { outcome: "not_found" };
    this.calls.push({
      connectionId: command.connectionId,
      companyId: command.companyId,
      tool: command.tool,
      outcome: command.outcome,
      durationMs: command.durationMs,
      correlationId: command.correlationId,
    });
    if (!this.inactive.has(command.connectionId)) {
      this.tick += 1;
      this.lastSeen.set(command.connectionId, this.tick);
    }
    return { outcome: "recorded" };
  }

  async loadClientConnectionStatus(
    command: McpConnectionScope,
  ): Promise<LoadClientConnectionStatusResult> {
    this.maybeFail("status");
    const connection = this.find(command);
    if (connection === null || this.inactive.has(command.connectionId)) {
      return { outcome: "not_found" };
    }
    return {
      outcome: "loaded",
      companyName: connection.companyName,
      contactName: connection.contactName,
      sourceGroups: [...connection.sourceGroups].sort(),
      openRequest: this.sync.hasOpenAsks(command),
    };
  }

  recordReportedContextSources(
    command: RecordReportedContextSourcesCommand,
  ): Promise<RecordReportedContextSourcesResult> {
    return this.sync.recordReportedContextSources(command);
  }

  loadOpenContextAsks(
    scope: McpConnectionScope,
  ): Promise<LoadOpenContextAsksPortResult> {
    return this.sync.loadOpenContextAsks(scope);
  }

  recordContextAskResults(
    scope: McpConnectionScope,
    command: RecordContextAskResultsCommand,
  ): Promise<RecordContextAskResultsResult> {
    return this.sync.recordContextAskResults(scope, command);
  }

  acceptContextItemPart(
    command: ContextItemPartCommand,
  ): Promise<ContextItemPartResult> {
    return this.sync.acceptContextItemPart(command);
  }
}
