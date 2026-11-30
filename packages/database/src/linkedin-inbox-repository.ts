import type {
  HeyReachConversationFact,
  HeyReachDiscoveryResult,
  HeyReachInboxCursor,
  HeyReachInboxFailure,
  HeyReachMessageFact,
  LinkedInInboxClaim,
  LinkedInInboxFence,
  LinkedInInboxSettlement,
  LinkedInInboxStore,
} from "@provena/application";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";

type Execute = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;
const failures: readonly HeyReachInboxFailure[] = [
  "configuration_unavailable",
  "invalid_request",
  "deadline_expired",
  "unauthorized",
  "rate_limited",
  "not_found",
  "http_rejected",
  "response_invalid",
  "response_too_large",
  "scope_mismatch",
  "pagination_inconsistent",
  "read_failed",
];
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function object(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new Error("Invalid inbox object.");
  return value;
}
function exact(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  const row = object(value);
  if (Object.keys(row).sort().join("\n") !== [...keys].sort().join("\n"))
    throw new Error("Invalid inbox fields.");
  return row;
}
function text(value: unknown, maximum: number, minimum = 0): string {
  if (
    typeof value !== "string" ||
    value.length < minimum ||
    value.length > maximum ||
    /\u0000|[\uD800-\uDFFF]/u.test(value)
  )
    throw new Error("Invalid inbox text.");
  return value;
}
function opaque(value: unknown): string {
  const parsed = text(value, 4096, 1);
  if (/[\p{C}]/u.test(parsed)) throw new Error("Invalid inbox identity.");
  return parsed;
}
function uuid(value: unknown): string {
  const parsed = text(value, 36, 36);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
      parsed,
    )
  )
    throw new Error("Invalid inbox identifier.");
  return parsed;
}
function providerId(value: unknown): string {
  const parsed = text(value, 16, 1);
  if (
    !/^[1-9][0-9]{0,15}$/u.test(parsed) ||
    !Number.isSafeInteger(Number(parsed))
  )
    throw new Error("Invalid inbox provider identity.");
  return parsed;
}
function count(
  value: unknown,
  maximum = Number.MAX_SAFE_INTEGER,
  minimum = 0,
): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  )
    throw new Error("Invalid inbox count.");
  return value;
}
function timestamp(value: unknown): string {
  const parsed = text(value, 64, 1);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(
      parsed,
    ) ||
    !Number.isFinite(Date.parse(parsed))
  )
    throw new Error("Invalid inbox timestamp.");
  const year = Number(parsed.slice(0, 4));
  const month = Number(parsed.slice(5, 7));
  const day = Number(parsed.slice(8, 10));
  const days = [
    31,
    year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];
  if (month < 1 || month > 12 || day < 1 || day > (days[month - 1] ?? 0))
    throw new Error("Invalid inbox calendar date.");
  return parsed;
}
function profile(value: unknown): string {
  const parsed = text(value, 2048, 1);
  const normalized = normalizeSuppressionLinkedInUrl(parsed);
  if (
    !normalized.ok ||
    `https://www.${normalized.value.normalizedValue}/` !== parsed
  )
    throw new Error("Invalid inbox profile.");
  return parsed;
}
function nullable<T>(value: unknown, parse: (input: unknown) => T): T | null {
  return value === null ? null : parse(value);
}
function cursor(value: unknown): HeyReachInboxCursor | null {
  return nullable(value, (input) => {
    const row = exact(input, ["value", "scopeHash"]);
    const scopeHash = text(row.scopeHash, 64, 64);
    if (!/^[a-f0-9]{64}$/u.test(scopeHash))
      throw new Error("Invalid inbox cursor scope.");
    return { value: opaque(row.value), scopeHash };
  });
}
function response(value: unknown): unknown {
  if (!Array.isArray(value) || value.length !== 1)
    throw new Error("Invalid inbox response.");
  return exact(value[0], ["result"]).result;
}
function fence(value: LinkedInInboxFence): LinkedInInboxFence {
  return {
    pollId: uuid(value.pollId),
    claimToken: uuid(value.claimToken),
    generation: count(value.generation, Number.MAX_SAFE_INTEGER, 1),
  };
}
function claim(
  value: unknown,
  workspace: string,
): LinkedInInboxClaim | Readonly<{ outcome: "unavailable" }> {
  const row = object(value);
  if (row.outcome === "unavailable") {
    exact(row, ["outcome"]);
    return { outcome: "unavailable" };
  }
  exact(row, [
    "outcome",
    "pollId",
    "claimToken",
    "generation",
    "enrollmentId",
    "companyId",
    "roleId",
    "candidacyId",
    "providerConnectionId",
    "workspaceId",
    "senderAccountId",
    "physicalSenderId",
    "providerAccountId",
    "profileUrl",
    "firstManagedActionId",
    "historyStartAt",
    "leaseExpiresAt",
    "mode",
    "externalThreadId",
    "discoveryTo",
    "pageSize",
    "cursor",
  ]);
  if (
    row.outcome !== "claimed" ||
    (row.mode !== "discovery" && row.mode !== "thread") ||
    row.workspaceId !== workspace
  )
    throw new Error("Invalid inbox claim scope.");
  const externalThreadId = nullable(row.externalThreadId, opaque);
  const parsedCursor = cursor(row.cursor);
  const historyStartAt = timestamp(row.historyStartAt);
  const discoveryTo = timestamp(row.discoveryTo);
  if (
    (row.mode === "thread") !== (externalThreadId !== null) ||
    (row.mode === "thread" && parsedCursor !== null) ||
    Date.parse(discoveryTo) < Date.parse(historyStartAt)
  )
    throw new Error("Invalid inbox claim lineage.");
  return {
    outcome: "claimed",
    pollId: uuid(row.pollId),
    claimToken: uuid(row.claimToken),
    generation: count(row.generation, Number.MAX_SAFE_INTEGER, 1),
    enrollmentId: uuid(row.enrollmentId),
    companyId: uuid(row.companyId),
    roleId: uuid(row.roleId),
    candidacyId: uuid(row.candidacyId),
    providerConnectionId: uuid(row.providerConnectionId),
    workspaceId: providerId(row.workspaceId),
    senderAccountId: uuid(row.senderAccountId),
    physicalSenderId: uuid(row.physicalSenderId),
    providerAccountId: providerId(row.providerAccountId),
    profileUrl: profile(row.profileUrl),
    firstManagedActionId: uuid(row.firstManagedActionId),
    historyStartAt,
    leaseExpiresAt: timestamp(row.leaseExpiresAt),
    mode: row.mode,
    externalThreadId,
    discoveryTo,
    pageSize: count(row.pageSize, 100, 1),
    cursor: parsedCursor,
  };
}
function conversation(value: unknown): HeyReachConversationFact {
  const row = exact(value, [
    "conversationId",
    "senderAccountId",
    "profileUrl",
    "lastMessageAt",
    "reportedTotalMessages",
  ]);
  return {
    conversationId: opaque(row.conversationId),
    senderAccountId: providerId(row.senderAccountId),
    profileUrl: profile(row.profileUrl),
    lastMessageAt: nullable(row.lastMessageAt, timestamp),
    reportedTotalMessages: count(row.reportedTotalMessages),
  };
}
function message(value: unknown): HeyReachMessageFact {
  const row = exact(value, [
    "messageId",
    "occurredAt",
    "direction",
    "senderMarker",
    "body",
    "subject",
    "postLink",
    "isInMail",
    "kind",
    "providerType",
  ]);
  const senderMarker = nullable(row.senderMarker, (input) => text(input, 200));
  const body = nullable(row.body, (input) => text(input, 32000));
  const providerType = nullable(row.providerType, (input) => text(input, 100));
  const direction = senderMarker === "ME" ? "outbound" : "unknown";
  const kind =
    providerType === "voice_note"
      ? "voice"
      : providerType === null && body !== null && body.length > 0
        ? "text"
        : "unknown";
  if (
    row.direction !== direction ||
    row.kind !== kind ||
    typeof row.isInMail !== "boolean"
  )
    throw new Error("Invalid inbox message semantics.");
  return {
    messageId: opaque(row.messageId),
    occurredAt: timestamp(row.occurredAt),
    direction,
    senderMarker,
    body,
    subject: nullable(row.subject, (input) => text(input, 1000)),
    postLink: nullable(row.postLink, (input) => text(input, 4096)),
    isInMail: row.isInMail,
    kind,
    providerType,
  };
}
function discovery(
  value: unknown,
): Extract<HeyReachDiscoveryResult, { outcome: "observed" }> {
  const row = exact(value, [
    "outcome",
    "conversations",
    "nextCursor",
    "reportedTotalCount",
    "timeBounds",
    "absenceProof",
  ]);
  if (
    row.outcome !== "observed" ||
    row.timeBounds !== "advisory" ||
    row.absenceProof !== false ||
    !Array.isArray(row.conversations) ||
    row.conversations.length > 100
  )
    throw new Error("Invalid inbox discovery.");
  return {
    outcome: "observed",
    conversations: row.conversations.map(conversation),
    nextCursor: cursor(row.nextCursor),
    reportedTotalCount: count(
      row.reportedTotalCount,
      Number.MAX_SAFE_INTEGER,
      row.conversations.length,
    ),
    timeBounds: "advisory",
    absenceProof: false,
  };
}
function settlement(value: unknown): LinkedInInboxSettlement {
  const row = exact(value, [
    "outcome",
    "observationsCreated",
    "messagesCreated",
  ]);
  if (
    row.outcome !== "persisted" &&
    row.outcome !== "held" &&
    row.outcome !== "stale" &&
    row.outcome !== "invalid_request"
  )
    throw new Error("Invalid inbox settlement.");
  const observationsCreated = count(row.observationsCreated, 2000);
  const messagesCreated = count(row.messagesCreated, observationsCreated);
  if (
    (row.outcome === "stale" || row.outcome === "invalid_request") &&
    observationsCreated !== 0
  )
    throw new Error("Invalid inbox refusal counts.");
  return { outcome: row.outcome, observationsCreated, messagesCreated };
}
function json(value: unknown): string {
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).byteLength > 1048576)
    throw new Error("Inbox page exceeds bound.");
  return serialized;
}

export function createLinkedInInboxRepository(
  execute: Execute,
  createError: () => Error,
): LinkedInInboxStore {
  async function run<T>(
    operation: () => Promise<unknown>,
    parse: (value: unknown) => T,
  ): Promise<T> {
    try {
      return parse(response(await operation()));
    } catch {
      throw createError();
    }
  }
  return {
    claimLinkedInInboxPoll(command) {
      return run(
        () => {
          exact(command, ["providerWorkspaceId"]);
          return execute`select private.claim_linkedin_inbox_poll(${providerId(command.providerWorkspaceId)}::text) as result`;
        },
        (value) => claim(value, command.providerWorkspaceId),
      );
    },
    settleLinkedInInboxDiscovery(command) {
      return run(() => {
        exact(command, ["pollId", "claimToken", "generation", "result"]);
        const f = fence(command);
        const result = json(discovery(command.result));
        return execute`select private.settle_linkedin_inbox_discovery(${f.pollId}::uuid,${f.claimToken}::uuid,${f.generation}::bigint,${result}::jsonb) as result`;
      }, settlement);
    },
    settleLinkedInInboxThread(command) {
      return run(() => {
        exact(command, [
          "pollId",
          "claimToken",
          "generation",
          "conversation",
          "messages",
          "sourceMessageCount",
          "excludedBeforeBoundaryCount",
          "boundaryAmbiguousCount",
          "historyCoverage",
        ]);
        const f = fence(command);
        const fact = conversation(command.conversation);
        if (!Array.isArray(command.messages) || command.messages.length > 2000)
          throw new Error("Invalid inbox page.");
        const messages = command.messages.map(message);
        const sourceMessageCount = count(command.sourceMessageCount, 2000);
        const excludedBeforeBoundaryCount = count(
          command.excludedBeforeBoundaryCount,
          sourceMessageCount,
        );
        const boundaryAmbiguousCount = count(
          command.boundaryAmbiguousCount,
          sourceMessageCount,
        );
        if (
          sourceMessageCount !==
            messages.length +
              excludedBeforeBoundaryCount +
              boundaryAmbiguousCount ||
          command.historyCoverage !==
            (sourceMessageCount === fact.reportedTotalMessages
              ? "reported_count_matches"
              : "reported_count_gap")
        )
          throw new Error("Invalid inbox coverage.");
        const payload = json({
          conversation: fact,
          messages,
          sourceMessageCount,
          excludedBeforeBoundaryCount,
          boundaryAmbiguousCount,
          historyCoverage: command.historyCoverage,
        });
        return execute`select private.settle_linkedin_inbox_thread(${f.pollId}::uuid,${f.claimToken}::uuid,${f.generation}::bigint,${payload}::jsonb) as result`;
      }, settlement);
    },
    failLinkedInInboxPoll(command) {
      return run(
        () => {
          exact(command, ["pollId", "claimToken", "generation", "errorCode"]);
          const f = fence(command);
          if (!failures.includes(command.errorCode))
            throw new Error("Invalid inbox failure code.");
          return execute`select private.fail_linkedin_inbox_poll(${f.pollId}::uuid,${f.claimToken}::uuid,${f.generation}::bigint,${command.errorCode}::text) as result`;
        },
        (value) => {
          if (value !== "settled" && value !== "stale")
            throw new Error("Invalid inbox failure settlement.");
          return value;
        },
      );
    },
    redactLinkedInInboxObservations(command) {
      return run(
        () => {
          exact(command, ["limit"]);
          return execute`select private.redact_linkedin_inbox_observations(${count(command.limit, 100, 1)}::integer) as result`;
        },
        (value) => count(value, command.limit),
      );
    },
  };
}
