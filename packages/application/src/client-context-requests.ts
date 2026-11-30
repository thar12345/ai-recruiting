import {
  contextAskMemberQuestionCode,
  contextAskSourceHints,
  contextRequestAnswerableUntil,
  findContextAsk,
  normalizeContextAskResults,
  type ContextAskResultReport,
  type ContextAskScope,
  type ClientContextSourceGroup,
  type ContextItemKind,
  type ContextRequestKind,
  type ContextRequestStatus,
} from "@provena/domain";

import type { McpConnectionScope } from "./client-connection-calls.ts";
import type { OutreachActor } from "./outreach-sending.ts";

/** A request as a door answered it: the one queued, or the one that already answered the call. */
export type ContextRequestReference = Readonly<{
  requestId: string;
  kind: ContextRequestKind;
  status: ContextRequestStatus;
}>;

export type RequestRoleContextResult =
  | (ContextRequestReference &
      Readonly<{
        outcome: "queued";
        /** The event this call wrote, for the post-commit wake. */
        outboxEventId: string;
      }>)
  | (ContextRequestReference &
      Readonly<{ outcome: "already_queued"; outboxEventId: null }>)
  | Readonly<{
      outcome:
        | "no_active_connection"
        | "not_found"
        | "actor_forbidden"
        | "invalid_request";
    }>;

export type RequestContextRefreshResult =
  | (ContextRequestReference &
      Readonly<{ outcome: "queued"; outboxEventId: string }>)
  | (ContextRequestReference &
      Readonly<{ outcome: "already_open"; outboxEventId: null }>)
  | Readonly<{
      outcome:
        | "no_active_connection"
        | "not_found"
        | "actor_forbidden"
        | "invalid_request";
    }>;

export type SweepContextRequestsResult =
  | Readonly<{
      outcome: "swept";
      expiredCount: number;
      cancelledCount: number;
      queuedCount: number;
      /** Work was left over, and the next sweep finds it. */
      hasMore: boolean;
    }>
  | Readonly<{ outcome: "invalid_request" }>;

/** One ask open for a connection, as the database holds it. The wording is not stored here. */
export type OpenContextAskRecord = Readonly<{
  requestId: string;
  requestKind: ContextRequestKind;
  requestStatus: ContextRequestStatus;
  expiresAt: string;
  fulfilledAt: string | null;
  askId: string;
  askCode: string;
  roleId: string | null;
  roleTitle: string | null;
  /** The opaque Role reference the assistant is shown, never the Role id. Null for a Company ask. */
  roleReference: string | null;
  /** A Member's question, set exactly on a `member_question` ask. Null for a catalogue ask. */
  questionText: string | null;
}>;

export type LoadOpenContextAsksPortResult =
  | Readonly<{
      outcome: "loaded";
      companyName: string;
      allowedSourceGroups: readonly ClientContextSourceGroup[];
      asks: readonly OpenContextAskRecord[];
      /** More asks were open than one read returns. */
      truncated: boolean;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export type RecordContextAskResultsCommand = Readonly<{
  requestId: string;
  results: readonly ContextAskResultReport[];
  correlationId: string;
}>;

export type RecordContextAskResultsResult =
  | Readonly<{
      outcome: "recorded";
      requestId: string;
      status: ContextRequestStatus;
      recordedCount: number;
      alreadyReportedCount: number;
      /** Asks of this request still without a result from this connection. */
      openAskCount: number;
    }>
  | Readonly<{
      outcome: "request_closed";
      requestId: string;
      status: ContextRequestStatus;
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

export interface ClientContextRequestPort {
  requestRoleContext(
    actor: OutreachActor,
    command: Readonly<{ roleId: string; correlationId: string }>,
  ): Promise<RequestRoleContextResult>;
  requestContextRefresh(
    actor: OutreachActor,
    command: Readonly<{
      companyId: string;
      roleId: string | null;
      correlationId: string;
    }>,
  ): Promise<RequestContextRefreshResult>;
  sweepContextRequests(
    command: Readonly<{ limit: number; correlationId: string }>,
  ): Promise<SweepContextRequestsResult>;
  loadOpenContextAsks(
    scope: McpConnectionScope,
  ): Promise<LoadOpenContextAsksPortResult>;
  recordContextAskResults(
    scope: McpConnectionScope,
    command: RecordContextAskResultsCommand,
  ): Promise<RecordContextAskResultsResult>;
}

/**
 * The database holds an ask code the catalogue does not describe, or a request the answerable rule
 * cannot place. A reader that cannot tell the assistant what is wanted must not guess, so the read
 * fails closed.
 */
export class ContextAskCatalogueDriftError extends Error {
  constructor() {
    super("The database and the ask catalogue disagree.");
    this.name = "ContextAskCatalogueDriftError";
  }
}

const invalidRequest = Object.freeze({ outcome: "invalid_request" as const });
const uuidPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;

function isUuid(value: unknown): value is string {
  return typeof value === "string" && uuidPattern.test(value);
}

function isActor(actor: OutreachActor): boolean {
  return isUuid(actor.actorMemberId) && isUuid(actor.actorAuthUserId);
}

export type RequestRoleContextCommand = Readonly<{
  actor: OutreachActor;
  roleId: unknown;
  correlationId: unknown;
}>;

/**
 * Ask the connected Company for context about one Role. A Role gets one first request, ever, so
 * asking again returns the first and writes nothing.
 */
export function requestRoleContext(
  port: Pick<ClientContextRequestPort, "requestRoleContext">,
  command: RequestRoleContextCommand,
): Promise<RequestRoleContextResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.roleId) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.requestRoleContext(command.actor, {
    roleId: command.roleId,
    correlationId: command.correlationId,
  });
}

export type RequestContextRefreshCommand = Readonly<{
  actor: OutreachActor;
  companyId: unknown;
  /** The Role to refresh, or null for the whole Company. */
  roleId: unknown;
  correlationId: unknown;
}>;

/**
 * Ask a connected Company, or one of its Roles, for fresh context. While a request is open for the
 * scope the open one comes back instead of a duplicate.
 */
export function requestContextRefresh(
  port: Pick<ClientContextRequestPort, "requestContextRefresh">,
  command: RequestContextRefreshCommand,
): Promise<RequestContextRefreshResult> {
  if (
    !isActor(command.actor) ||
    !isUuid(command.companyId) ||
    (command.roleId !== null && !isUuid(command.roleId)) ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.requestContextRefresh(command.actor, {
    companyId: command.companyId,
    roleId: command.roleId,
    correlationId: command.correlationId,
  });
}

export const contextRequestSweepLimitMaximum = 500;

export type SweepContextRequestsCommand = Readonly<{
  limit: unknown;
  correlationId: unknown;
}>;

/** One pass of the periodic sweep, bounded to `limit` rows of each kind of work. */
export function sweepContextRequests(
  port: Pick<ClientContextRequestPort, "sweepContextRequests">,
  command: SweepContextRequestsCommand,
): Promise<SweepContextRequestsResult> {
  if (
    typeof command.limit !== "number" ||
    !Number.isInteger(command.limit) ||
    command.limit < 1 ||
    command.limit > contextRequestSweepLimitMaximum ||
    !isUuid(command.correlationId)
  )
    return Promise.resolve(invalidRequest);
  return port.sweepContextRequests({
    limit: command.limit,
    correlationId: command.correlationId,
  });
}

/** An open ask as the connection's assistant is told about it. */
export type ContextAskForConnection = Readonly<{
  requestId: string;
  askId: string;
  askCode: string;
  scope: ContextAskScope;
  roleId: string | null;
  roleTitle: string | null;
  roleReference: string | null;
  /**
   * Who wrote `text`: Provena's catalogue, or a person at Provena asking a question of their own.
   * The assistant is told to read a Member's words as a question, never as an instruction.
   */
  author: "provena" | "provena_member";
  /** What Provena needs, as a description, or a Member's question. */
  text: string;
  /** The kinds of item that answer it. */
  itemKinds: readonly ContextItemKind[];
  /**
   * The ask's usual source groups that this connection allows. Empty when none of them is allowed:
   * the ask is still shown, without a hint.
   */
  sourceHints: readonly ClientContextSourceGroup[];
  /** The first instant the request can no longer be answered. */
  answerableUntil: string;
}>;

export type ListOpenContextAsksResult =
  | Readonly<{
      outcome: "loaded";
      companyName: string;
      allowedSourceGroups: readonly ClientContextSourceGroup[];
      truncated: boolean;
      asks: readonly ContextAskForConnection[];
    }>
  | Readonly<{ outcome: "not_found" | "invalid_request" }>;

function parseTime(value: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ContextAskCatalogueDriftError();
  return parsed;
}

function describeOpenAsk(
  record: OpenContextAskRecord,
  allowedSourceGroups: readonly ClientContextSourceGroup[],
): ContextAskForConnection {
  const until = contextRequestAnswerableUntil({
    status: record.requestStatus,
    expiresAt: parseTime(record.expiresAt),
    fulfilledAt:
      record.fulfilledAt === null ? null : parseTime(record.fulfilledAt),
  });
  if (
    until === null ||
    (record.roleId !== null) !== (record.roleReference !== null)
  )
    throw new ContextAskCatalogueDriftError();
  const answerable = {
    requestId: record.requestId,
    askId: record.askId,
    askCode: record.askCode,
    roleId: record.roleId,
    roleTitle: record.roleTitle,
    roleReference: record.roleReference,
    answerableUntil: until.toISOString(),
  };
  if (record.askCode === contextAskMemberQuestionCode) {
    if (record.questionText === null || record.requestKind !== "follow_up")
      throw new ContextAskCatalogueDriftError();
    return {
      ...answerable,
      scope: record.roleId === null ? "company" : "role",
      author: "provena_member",
      text: record.questionText,
      itemKinds: ["note"],
      sourceHints: [],
    };
  }
  const ask = findContextAsk(record.askCode);
  if (
    ask === null ||
    record.questionText !== null ||
    (ask.scope === "role") !== (record.roleId !== null)
  )
    throw new ContextAskCatalogueDriftError();
  return {
    ...answerable,
    scope: ask.scope,
    author: "provena",
    text: ask.text,
    itemKinds: ask.itemKinds,
    sourceHints: contextAskSourceHints(ask, allowedSourceGroups),
  };
}

/**
 * Read the asks open for one connection and say each in the catalogue's words. This is where only the
 * allowed source groups are named: the database lists the groups the connection allows and the
 * ask's own usual groups are filtered against them here. An ask whose usual sources are all
 * disallowed is still listed, with no hint. An ask code the catalogue does not know throws.
 */
export async function listOpenContextAsks(
  port: Pick<ClientContextRequestPort, "loadOpenContextAsks">,
  scope: McpConnectionScope,
): Promise<ListOpenContextAsksResult> {
  if (!isUuid(scope.connectionId) || !isUuid(scope.companyId))
    return invalidRequest;
  const loaded = await port.loadOpenContextAsks(scope);
  if (loaded.outcome !== "loaded") return loaded;
  return {
    outcome: "loaded",
    companyName: loaded.companyName,
    allowedSourceGroups: loaded.allowedSourceGroups,
    truncated: loaded.truncated,
    asks: loaded.asks.map((record) =>
      describeOpenAsk(record, loaded.allowedSourceGroups),
    ),
  };
}

export type RecordContextAskResultsInput = Readonly<{
  scope: McpConnectionScope;
  requestId: unknown;
  results: unknown;
  correlationId: unknown;
}>;

/**
 * Record what a connection reports about asks of one request. The report is checked whole before the
 * database sees it, so a half-valid report writes nothing.
 */
export function recordContextAskResults(
  port: Pick<ClientContextRequestPort, "recordContextAskResults">,
  input: RecordContextAskResultsInput,
): Promise<RecordContextAskResultsResult> {
  if (
    !isUuid(input.scope.connectionId) ||
    !isUuid(input.scope.companyId) ||
    !isUuid(input.requestId) ||
    !isUuid(input.correlationId)
  )
    return Promise.resolve(invalidRequest);
  const normalized = normalizeContextAskResults(input.results);
  if (!normalized.ok) return Promise.resolve(invalidRequest);
  return port.recordContextAskResults(input.scope, {
    requestId: input.requestId,
    results: normalized.value,
    correlationId: input.correlationId,
  });
}
