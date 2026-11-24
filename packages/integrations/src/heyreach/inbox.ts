import "server-only";
import { createHash } from "node:crypto";
import type {
  HeyReachConversationDiscovery,
  HeyReachConversationFact,
  HeyReachConversationScope,
  HeyReachDiscoveryResult,
  HeyReachInboxFailure,
  HeyReachInboxPort,
  HeyReachMessageFact,
  HeyReachThreadResult,
  ProviderCallContext,
} from "@provena/application";
import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import { z } from "zod";

const canonicalAccountId = z
  .string()
  .regex(/^[1-9][0-9]{0,15}$/u)
  .refine((value) => Number.isSafeInteger(Number(value)));
const wireAccountId = z
  .union([canonicalAccountId, z.number().int().positive().safe()])
  .transform(String);
const countSchema = z
  .union([
    z.number().int().nonnegative().safe(),
    z
      .string()
      .regex(/^(?:0|[1-9][0-9]{0,15})$/u)
      .refine((value) => Number.isSafeInteger(Number(value))),
  ])
  .transform(Number);
const opaqueId = z
  .string()
  .min(1)
  .max(4096)
  .refine((value) => !/[\p{C}]/u.test(value));
const timestamp = z.iso
  .datetime({ offset: true })
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)));
const scopeSchema = z
  .object({
    workspaceId: canonicalAccountId,
    senderAccountId: canonicalAccountId,
    profileUrl: z.string().min(1).max(2048),
  })
  .strict();
const discoverySchema = scopeSchema
  .extend({
    from: timestamp.nullable(),
    to: timestamp,
    limit: z.number().int().min(1).max(100),
    cursor: z
      .object({
        value: opaqueId,
        scopeHash: z.string().regex(/^[a-f0-9]{64}$/u),
      })
      .strict()
      .nullable(),
  })
  .strict()
  .refine(
    (value) =>
      value.from === null || Date.parse(value.from) <= Date.parse(value.to),
  );
const threadSchema = scopeSchema.extend({ conversationId: opaqueId }).strict();
const conversationSchema = z.object({
  id: opaqueId,
  linkedInAccountId: wireAccountId,
  groupChat: z.boolean(),
  lastMessageAt: timestamp.nullable(),
  totalMessages: countSchema,
  correspondentProfile: z.object({ profileUrl: z.string().min(1).max(2048) }),
  linkedInAccount: z.object({ id: wireAccountId }).nullable().optional(),
});
const discoveryResponseSchema = z.object({
  items: z.array(conversationSchema).max(100),
  totalCount: countSchema,
  nextCursor: opaqueId.nullable(),
  hasNextPage: z.boolean(),
});
const messageSchema = z.object({
  messageId: opaqueId,
  createdAt: timestamp,
  body: z.string().max(32000).nullish(),
  sender: z.string().max(200).nullable().optional(),
  subject: z.string().max(1000).nullable().optional(),
  postLink: z.string().max(4096).nullable().optional(),
  isInMail: z.boolean(),
  type: z.string().max(100).nullable().optional(),
});
const threadResponseSchema = conversationSchema.extend({
  messages: z.array(messageSchema).max(2000),
});
const maximumResponseBytes = 1048576;
class ResponseLimitError extends Error {}
async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("response_invalid");
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > maximumResponseBytes)
        throw new ResponseLimitError("response_too_large");
      chunks.push(result.value);
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}
function canonicalProfile(value: string): string | null {
  const normalized = normalizeSuppressionLinkedInUrl(value);
  return normalized.ok
    ? `https://www.${normalized.value.normalizedValue}/`
    : null;
}
function failureCode(status: number): HeyReachInboxFailure {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  return "http_rejected";
}
function scopeHash(
  request: HeyReachConversationDiscovery,
  profileUrl: string,
): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        request.workspaceId,
        request.senderAccountId,
        profileUrl,
        request.from,
        request.to,
        request.limit,
      ]),
    )
    .digest("hex");
}
function conversationFact(
  value: z.infer<typeof conversationSchema>,
  scope: HeyReachConversationScope,
): HeyReachConversationFact | null {
  const profileUrl = canonicalProfile(value.correspondentProfile.profileUrl);
  if (
    value.groupChat ||
    profileUrl !== scope.profileUrl ||
    value.linkedInAccountId !== scope.senderAccountId ||
    (value.linkedInAccount &&
      value.linkedInAccount.id !== scope.senderAccountId)
  )
    return null;
  return {
    conversationId: value.id,
    senderAccountId: value.linkedInAccountId,
    profileUrl,
    lastMessageAt: value.lastMessageAt,
    reportedTotalMessages: value.totalMessages,
  };
}
function messageFact(
  value: z.infer<typeof messageSchema>,
): HeyReachMessageFact {
  // ME is documented and was confirmed by the controlled echo. Every other
  // marker stays unknown here: only the closed SQL allowlist
  // private.linkedin_inbound_marker_is_proven (today CORRESPONDENT) promotes
  // one to an attributable inbound reply; the reducer quarantines the rest.
  const direction = value.sender === "ME" ? "outbound" : "unknown";
  const kind =
    value.type === "voice_note"
      ? "voice"
      : value.type == null &&
          typeof value.body === "string" &&
          value.body.length > 0
        ? "text"
        : "unknown";
  return {
    messageId: value.messageId,
    occurredAt: value.createdAt,
    direction,
    senderMarker: value.sender ?? null,
    body: value.body ?? null,
    subject: value.subject ?? null,
    postLink: value.postLink ?? null,
    isInMail: value.isInMail,
    kind,
    providerType: value.type ?? null,
  };
}
export const unavailableHeyReachInbox: HeyReachInboxPort =
  Object.freeze<HeyReachInboxPort>({
    discover: async () => ({
      outcome: "unavailable",
      errorCode: "configuration_unavailable",
    }),
    readThread: async () => ({
      outcome: "unavailable",
      errorCode: "configuration_unavailable",
    }),
  });

export function createHeyReachInbox(
  options: Readonly<{
    apiKey: string;
    workspaceId: string;
    fetchApi: typeof fetch;
  }>,
): HeyReachInboxPort {
  if (
    !options.apiKey.trim() ||
    !canonicalAccountId.safeParse(options.workspaceId).success
  )
    return unavailableHeyReachInbox;
  function signal(context: ProviderCallContext): AbortSignal | null {
    const remaining = context.deadline.getTime() - Date.now();
    return Number.isFinite(remaining) && remaining > 0
      ? AbortSignal.timeout(Math.min(remaining, 30000))
      : null;
  }
  function request(path: string, signal: AbortSignal, body?: unknown) {
    return options.fetchApi(
      `https://api.heyreach.io/api/public/inbox/${path}`,
      {
        method: body === undefined ? "GET" : "POST",
        headers: {
          "X-API-KEY": options.apiKey,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: "no-store",
        redirect: "error",
        signal,
      },
    );
  }
  return {
    async discover(input, context): Promise<HeyReachDiscoveryResult> {
      const parsed = discoverySchema.safeParse(input);
      if (!parsed.success || parsed.data.workspaceId !== options.workspaceId)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const profileUrl = canonicalProfile(parsed.data.profileUrl);
      if (profileUrl === null)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const query = parsed.data,
        hash = scopeHash(query, profileUrl);
      if (query.cursor !== null && query.cursor.scopeHash !== hash)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const abortSignal = signal(context);
      if (!abortSignal)
        return { outcome: "unavailable", errorCode: "deadline_expired" };
      try {
        const response = await request("GetConversationsV3", abortSignal, {
          limit: query.limit,
          cursor: query.cursor?.value ?? null,
          ...(query.from === null ? {} : { from: query.from }),
          to: query.to,
          filters: {
            linkedInAccountIds: [Number(query.senderAccountId)],
            leadProfileUrl: profileUrl,
          },
        });
        if (!response.ok)
          return {
            outcome: "unavailable",
            errorCode: failureCode(response.status),
          };
        const body = discoveryResponseSchema.safeParse(
          await readJson(response),
        );
        if (!body.success)
          return { outcome: "unavailable", errorCode: "response_invalid" };
        const page = body.data;
        if (
          page.items.length > query.limit ||
          page.totalCount < page.items.length ||
          page.hasNextPage !== Boolean(page.nextCursor) ||
          page.nextCursor === query.cursor?.value
        )
          return {
            outcome: "unavailable",
            errorCode: "pagination_inconsistent",
          };
        const conversations: HeyReachConversationFact[] = [];
        for (const item of page.items) {
          const fact = conversationFact(item, {
            workspaceId: query.workspaceId,
            senderAccountId: query.senderAccountId,
            profileUrl,
          });
          if (!fact)
            return { outcome: "unavailable", errorCode: "scope_mismatch" };
          conversations.push(fact);
        }
        return {
          outcome: "observed",
          conversations,
          nextCursor:
            page.nextCursor === null
              ? null
              : { value: page.nextCursor, scopeHash: hash },
          reportedTotalCount: page.totalCount,
          timeBounds: "advisory",
          absenceProof: false,
        };
      } catch (error) {
        return {
          outcome: "unavailable",
          errorCode:
            error instanceof ResponseLimitError
              ? "response_too_large"
              : "read_failed",
        };
      }
    },
    async readThread(input, context): Promise<HeyReachThreadResult> {
      const parsed = threadSchema.safeParse(input);
      if (!parsed.success || parsed.data.workspaceId !== options.workspaceId)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const profileUrl = canonicalProfile(parsed.data.profileUrl);
      if (profileUrl === null)
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const query = parsed.data,
        abortSignal = signal(context);
      if (!abortSignal)
        return { outcome: "unavailable", errorCode: "deadline_expired" };
      try {
        const response = await request(
          `GetChatroom/${query.senderAccountId}/${encodeURIComponent(query.conversationId)}`,
          abortSignal,
        );
        if (!response.ok)
          return {
            outcome: "unavailable",
            errorCode: failureCode(response.status),
          };
        const body = threadResponseSchema.safeParse(await readJson(response));
        if (!body.success)
          return { outcome: "unavailable", errorCode: "response_invalid" };
        if (body.data.id !== query.conversationId)
          return { outcome: "unavailable", errorCode: "scope_mismatch" };
        const conversation = conversationFact(body.data, {
          workspaceId: query.workspaceId,
          senderAccountId: query.senderAccountId,
          profileUrl,
        });
        if (!conversation)
          return { outcome: "unavailable", errorCode: "scope_mismatch" };
        return {
          outcome: "observed",
          conversation,
          messages: body.data.messages.map(messageFact),
          historyCoverage:
            body.data.messages.length === body.data.totalMessages
              ? "reported_count_matches"
              : "reported_count_gap",
          messagePagination: "not_documented",
          absenceProof: false,
        };
      } catch (error) {
        return {
          outcome: "unavailable",
          errorCode:
            error instanceof ResponseLimitError
              ? "response_too_large"
              : "read_failed",
        };
      }
    },
  };
}
