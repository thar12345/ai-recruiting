import { createHash } from "node:crypto";

import type {
  ContextItemAskStatus,
  ContextItemPartCommand,
  ContextItemPartResult,
  LoadOpenContextAsksPortResult,
  McpConnectionScope,
  OpenContextAskRecord,
  RecordContextAskResultsCommand,
  RecordContextAskResultsResult,
  RecordReportedContextSourcesCommand,
  RecordReportedContextSourcesResult,
} from "@provena/application";
import {
  contextAskCodesFor,
  contextAskMemberQuestionCode,
  contextOpenAsksMaximum,
  isContextRequestAnswerable,
  type ClientContextSourceGroup,
  type ContextAskOutcome,
  type ContextRequestKind,
  type ContextRequestStatus,
} from "@provena/domain";

/** What the sync fake needs to know about a connection, and nothing else about the store. */
export type FakeSyncConnection = Readonly<{
  connectionId: string;
  companyId: string;
  companyName: string;
  sourceGroups: readonly ClientContextSourceGroup[];
}>;

export type FakeContextRequestInput = Readonly<{
  companyId: string;
  scope: "company" | "role";
  /** A Role request names its Role. */
  roleTitle?: string;
  roleReference?: string;
  status?: ContextRequestStatus;
  expiresAt?: string;
  fulfilledAt?: string | null;
  /** Keep only the first `askCount` asks of the scope, to build a small request. */
  askCount?: number;
  /** Make the request a Member's follow-up with this one question and no catalogue ask. */
  memberQuestion?: string;
}>;

export type FakeContextRequest = Readonly<{
  requestId: string;
  companyId: string;
  kind: ContextRequestKind;
  status: ContextRequestStatus;
  expiresAt: string;
  fulfilledAt: string | null;
  /** When a newer request for the scope ended this fulfilled request's answer window. */
  supersededAt: string | null;
  roleId: string | null;
  roleTitle: string | null;
  roleReference: string | null;
  asks: readonly Readonly<{
    askId: string;
    askCode: string;
    /** Set exactly on a `member_question` ask. */
    questionText: string | null;
  }>[];
}>;

export type FakeContextItem = Readonly<{
  itemId: string;
  companyId: string;
  connectionId: string;
  roleId: string | null;
  askId: string | null;
  askStatus: ContextItemAskStatus;
  content: string;
  sourceGroup: ClientContextSourceGroup;
  title: string;
}>;

type ReceivingItem = {
  itemId: string;
  command: ContextItemPartCommand;
  askStatus: ContextItemAskStatus;
  roleId: string | null;
  parts: Map<number, string>;
};

type MutableRequest = {
  -readonly [K in keyof FakeContextRequest]: FakeContextRequest[K];
};

const identifier = (prefix: string, n: number) =>
  `${prefix}0000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;

const sha = (value: string) =>
  createHash("sha256").update(value, "utf8").digest("hex");

/**
 * The context requests, asks, results and items of any number of Companies, kept in memory with
 * the rules the database doors apply: scope by Company, answerable by time, the first report of an
 * ask wins, parts joined by item key, the same text refused as a duplicate, and an idempotency key
 * that replays its first answer. It is a stand-in for tests of the tools, not a second
 * implementation: the database tests prove the doors themselves.
 */
export class FakeClientContextSync {
  readonly items: FakeContextItem[] = [];
  readonly reported = new Map<string, readonly ClientContextSourceGroup[]>();
  /** The submissions each connection may still make today before the daily cap answers. */
  itemLimit = 200;
  /** Set to make a door throw once, to prove a failure is contained. */
  failure: "report" | "asks" | "results" | "item" | null = null;
  clock = new Date("2026-11-29T12:00:00.000Z");

  private readonly requests: MutableRequest[] = [];
  private readonly roles = new Map<string, Map<string, string>>();
  private readonly results = new Map<string, ContextAskOutcome>();
  private readonly receiving = new Map<string, ReceivingItem>();
  private readonly idempotent = new Map<
    string,
    Readonly<{ hash: string; answer: ContextItemPartResult }>
  >();
  private readonly dayCount = new Map<string, number>();
  private sequence = 0;

  constructor(
    private readonly connectionOf: (
      scope: McpConnectionScope,
    ) => FakeSyncConnection | null,
  ) {}

  private next(prefix: string): string {
    this.sequence += 1;
    return identifier(prefix, this.sequence);
  }

  private maybeFail(door: NonNullable<FakeClientContextSync["failure"]>) {
    if (this.failure === door) {
      this.failure = null;
      throw new Error("synthetic database failure");
    }
  }

  /** A request with its asks, queued for a Company. Returns the ids a story needs. */
  addRequest(input: FakeContextRequestInput): FakeContextRequest {
    const asked =
      input.memberQuestion === undefined
        ? contextAskCodesFor(input.scope)
            .slice(0, input.askCount ?? undefined)
            .map((askCode) => ({ askCode, questionText: null }))
        : [
            {
              askCode: contextAskMemberQuestionCode,
              questionText: input.memberQuestion,
            },
          ];
    const roleId = input.scope === "role" ? this.next("b") : null;
    const roleReference =
      input.scope === "role" ? (input.roleReference ?? this.next("c")) : null;
    if (roleId !== null && roleReference !== null) {
      const known =
        this.roles.get(input.companyId) ?? new Map<string, string>();
      known.set(roleReference, roleId);
      this.roles.set(input.companyId, known);
    }
    const request: MutableRequest = {
      requestId: this.next("d"),
      companyId: input.companyId,
      kind:
        input.memberQuestion !== undefined
          ? "follow_up"
          : input.scope === "company"
            ? "company_initial"
            : "role_initial",
      status: input.status ?? "queued",
      expiresAt: input.expiresAt ?? "2026-12-13T12:00:00.000Z",
      fulfilledAt: input.fulfilledAt ?? null,
      supersededAt: null,
      roleId,
      roleTitle:
        input.scope === "role" ? (input.roleTitle ?? "Staff Engineer") : null,
      roleReference,
      asks: asked.map((ask) => ({ askId: this.next("e"), ...ask })),
    };
    this.requests.push(request);
    return request;
  }

  /** Make a request expired, cancelled or fulfilled, as a door or the sweep would have. */
  closeRequest(
    requestId: string,
    status: "expired" | "cancelled" | "fulfilled",
  ): this {
    const request = this.requests.find(
      (entry) => entry.requestId === requestId,
    );
    if (request === undefined) throw new Error("unknown request");
    request.status = status;
    if (status === "fulfilled") request.fulfilledAt = this.clock.toISOString();
    return this;
  }

  /** End the answer window of a fulfilled request, as queueing a newer request of its scope does. */
  supersedeRequest(requestId: string): this {
    const request = this.requests.find(
      (entry) => entry.requestId === requestId,
    );
    if (request === undefined) throw new Error("unknown request");
    if (request.status !== "fulfilled") throw new Error("not fulfilled");
    request.supersededAt = this.clock.toISOString();
    return this;
  }

  request(requestId: string): FakeContextRequest | null {
    return this.requests.find((entry) => entry.requestId === requestId) ?? null;
  }

  resultOf(askId: string, connectionId: string): ContextAskOutcome | null {
    return this.results.get(`${askId}:${connectionId}`) ?? null;
  }

  private answerable(request: FakeContextRequest): boolean {
    return (
      isContextRequestAnswerable(
        {
          status: request.status,
          expiresAt: new Date(request.expiresAt),
          fulfilledAt:
            request.fulfilledAt === null ? null : new Date(request.fulfilledAt),
        },
        this.clock,
      ) &&
      (request.supersededAt === null ||
        this.clock.getTime() < new Date(request.supersededAt).getTime())
    );
  }

  private openFor(scope: McpConnectionScope): OpenContextAskRecord[] {
    const open: OpenContextAskRecord[] = [];
    for (const request of this.requests) {
      if (request.companyId !== scope.companyId || !this.answerable(request)) {
        continue;
      }
      for (const ask of request.asks) {
        if (this.results.has(`${ask.askId}:${scope.connectionId}`)) continue;
        open.push({
          requestId: request.requestId,
          requestKind: request.kind,
          requestStatus: request.status,
          expiresAt: request.expiresAt,
          fulfilledAt: request.fulfilledAt,
          askId: ask.askId,
          askCode: ask.askCode,
          roleId: request.roleId,
          roleTitle: request.roleTitle,
          roleReference: request.roleReference,
          questionText: ask.questionText,
        });
      }
    }
    return open;
  }

  /** Whether any ask is open for the connection, as the status door reports. */
  hasOpenAsks(scope: McpConnectionScope): boolean {
    return this.openFor(scope).length > 0;
  }

  async recordReportedContextSources(
    command: RecordReportedContextSourcesCommand,
  ): Promise<RecordReportedContextSourcesResult> {
    this.maybeFail("report");
    if (this.connectionOf(command) === null) return { outcome: "not_found" };
    const sorted = [...command.sourceGroups].sort();
    this.reported.set(command.connectionId, sorted);
    return { outcome: "recorded", sourceGroups: sorted };
  }

  async loadOpenContextAsks(
    scope: McpConnectionScope,
  ): Promise<LoadOpenContextAsksPortResult> {
    this.maybeFail("asks");
    const connection = this.connectionOf(scope);
    if (connection === null) return { outcome: "not_found" };
    const open = this.openFor(scope);
    return {
      outcome: "loaded",
      companyName: connection.companyName,
      allowedSourceGroups: [...connection.sourceGroups].sort(),
      asks: open.slice(0, contextOpenAsksMaximum),
      truncated: open.length > contextOpenAsksMaximum,
    };
  }

  async recordContextAskResults(
    scope: McpConnectionScope,
    command: RecordContextAskResultsCommand,
  ): Promise<RecordContextAskResultsResult> {
    this.maybeFail("results");
    if (this.connectionOf(scope) === null) return { outcome: "not_found" };
    const request = this.requests.find(
      (entry) =>
        entry.requestId === command.requestId &&
        entry.companyId === scope.companyId,
    );
    if (
      request === undefined ||
      !command.results.every((entry) =>
        request.asks.some((ask) => ask.askId === entry.askId),
      )
    ) {
      return { outcome: "not_found" };
    }
    if (!this.answerable(request)) {
      return {
        outcome: "request_closed",
        requestId: request.requestId,
        status: request.status,
      };
    }
    let recorded = 0;
    for (const entry of command.results) {
      const key = `${entry.askId}:${scope.connectionId}`;
      if (this.results.has(key)) continue;
      this.results.set(key, entry.outcome);
      recorded += 1;
    }
    if (recorded > 0 && request.status !== "fulfilled") {
      const everyAskAnswered = request.asks.every((ask) =>
        [...this.results.keys()].some((key) => key.startsWith(`${ask.askId}:`)),
      );
      request.status = everyAskAnswered ? "fulfilled" : "in_progress";
      if (everyAskAnswered) request.fulfilledAt = this.clock.toISOString();
    }
    return {
      outcome: "recorded",
      requestId: request.requestId,
      status: request.status,
      recordedCount: recorded,
      alreadyReportedCount: command.results.length - recorded,
      openAskCount: request.asks.filter(
        (ask) => !this.results.has(`${ask.askId}:${scope.connectionId}`),
      ).length,
    };
  }

  async acceptContextItemPart(
    command: ContextItemPartCommand,
  ): Promise<ContextItemPartResult> {
    this.maybeFail("item");
    const connection = this.connectionOf(command);
    if (connection === null) return { outcome: "not_found" };
    const hash = sha(JSON.stringify({ ...command, correlationId: null }));
    const replayKey = `${command.connectionId}:${command.idempotencyKey}`;
    const replay = this.idempotent.get(replayKey);
    if (replay !== undefined) {
      return replay.hash === hash
        ? replay.answer
        : { outcome: "idempotency_conflict" };
    }
    const answer = this.accept(command, connection);
    if (answer.outcome !== "limit_reached") {
      this.idempotent.set(replayKey, { hash, answer });
    }
    return answer;
  }

  private accept(
    command: ContextItemPartCommand,
    connection: FakeSyncConnection,
  ): ContextItemPartResult {
    let roleId: string | null = null;
    let askStatus: ContextItemAskStatus = "none";
    let askRequest: FakeContextRequest | undefined;
    if (command.askId !== null) {
      askRequest = this.requests.find(
        (entry) =>
          entry.companyId === command.companyId &&
          entry.asks.some((ask) => ask.askId === command.askId),
      );
      if (askRequest === undefined) return { outcome: "not_found" };
      roleId = askRequest.roleId;
      if (
        command.roleReference !== null &&
        this.roles.get(command.companyId)?.get(command.roleReference) !==
          (roleId ?? undefined)
      ) {
        return { outcome: "not_found" };
      }
    } else if (command.roleReference !== null) {
      const known = this.roles
        .get(command.companyId)
        ?.get(command.roleReference);
      if (known === undefined) return { outcome: "not_found" };
      roleId = known;
    }
    if (!connection.sourceGroups.includes(command.sourceGroup)) {
      return { outcome: "source_not_allowed" };
    }
    const keyOf = `${command.connectionId}:${command.itemKey ?? ""}`;
    let item = command.itemKey === null ? undefined : this.receiving.get(keyOf);
    if (item !== undefined) {
      const first = item.command;
      if (
        first.askId !== command.askId ||
        first.roleReference !== command.roleReference ||
        first.kind !== command.kind ||
        first.sourceGroup !== command.sourceGroup ||
        first.originLabel !== command.originLabel ||
        first.title !== command.title ||
        first.partCount !== command.partCount ||
        (item.parts.has(command.partIndex) &&
          item.parts.get(command.partIndex) !== command.content)
      ) {
        return { outcome: "part_conflict" };
      }
    } else {
      const used = this.dayCount.get(command.connectionId) ?? 0;
      if (used >= this.itemLimit) return { outcome: "limit_reached" };
      this.dayCount.set(command.connectionId, used + 1);
      if (askRequest !== undefined) {
        askStatus = this.answerable(askRequest) ? "linked" : "closed";
      }
      item = {
        itemId: this.next("f"),
        command,
        askStatus,
        roleId,
        parts: new Map(),
      };
      if (command.itemKey !== null) this.receiving.set(keyOf, item);
    }
    item.parts.set(command.partIndex, command.content);
    if (item.parts.size < command.partCount) {
      return {
        outcome: "received",
        itemId: item.itemId,
        receivedPartCount: item.parts.size,
        partCount: command.partCount,
        askStatus: item.askStatus,
      };
    }
    if (command.itemKey !== null) this.receiving.delete(keyOf);
    const content = [...item.parts.entries()]
      .sort(([left], [right]) => left - right)
      .map(([, text]) => text)
      .join("");
    const earlier = this.items.find(
      (entry) =>
        entry.companyId === command.companyId &&
        entry.roleId === item.roleId &&
        entry.content === content,
    );
    if (earlier !== undefined) {
      return {
        outcome: "duplicate",
        itemId: earlier.itemId,
        askStatus: item.askStatus,
      };
    }
    this.items.push({
      itemId: item.itemId,
      companyId: command.companyId,
      connectionId: command.connectionId,
      roleId: item.roleId,
      askId: command.askId,
      askStatus: item.askStatus,
      content,
      sourceGroup: command.sourceGroup,
      title: command.title,
    });
    if (item.askStatus === "linked" && askRequest?.status === "queued") {
      const request = this.requests.find(
        (entry) => entry.requestId === askRequest.requestId,
      );
      if (request !== undefined) request.status = "in_progress";
    }
    return {
      outcome: "accepted",
      itemId: item.itemId,
      outboxEventId: this.next("a"),
      askStatus: item.askStatus,
    };
  }
}
