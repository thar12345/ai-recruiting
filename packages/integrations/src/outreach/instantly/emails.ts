import { RequiredError, ResponseError, type Instantly } from "@instantlyai/sdk";
import {
  OutboundHistoryRateLimitError,
  type OutboundHistoryPort,
  type ProviderCallContext,
  type ReplySyncPort,
  type SendingCampaignPort,
  type SendingMailObservation,
  type SendingMailPageRequest,
  type SendingReplyAmbiguousCode,
  type SendingReplyOutcome,
  type SendingReplyPort,
  type SendingReplyRejectionCode,
  type SentReplyListOutcome,
} from "@provena/application";
import { z } from "zod";
import { ProviderCallError } from "../execution.ts";
import { parseInstantlyRetryAfter } from "./retry-after.ts";
import {
  type CampaignRunner,
  requestValue,
  responseValue,
  refuseResponse,
} from "./campaign-runner.ts";
import {
  address,
  cursorToken,
  mapPage,
  pageRequest,
  pageSchema,
  providerId,
  timestamp,
} from "./campaign-schemas.ts";
import {
  bucketDuration,
  bucketHttpStatus,
  type InstantlyStatusBucket,
  type InstantlyTelemetryEvent,
} from "./telemetry.ts";

const email = z.object({
  id: providerId,
  message_id: z.string().min(1).max(998),
  thread_id: z.string().min(1).max(998).nullish(),
  campaign_id: providerId.nullish(),
  lead_id: providerId.nullish(),
  lead: address.nullish(),
  eaccount: address,
  timestamp_created: timestamp,
  timestamp_email: timestamp,
  subject: z.string().max(10000),
  from_address_email: address.nullish(),
  to_address_email_list: z.string().min(1).max(10000),
  body: z
    .object({
      text: z.string().max(262144).optional(),
      html: z.string().max(262144).optional(),
    })
    .refine((v) => v.text !== undefined || v.html !== undefined),
  step: z.string().max(100).nullish(),
  ue_type: z.number().int().nullish(),
});
const requestSchema = pageRequest
  .extend({
    campaignId: providerId,
    mailboxEmail: address,
    createdFrom: timestamp,
    createdThrough: timestamp,
  })
  .refine((v) => Date.parse(v.createdFrom) <= Date.parse(v.createdThrough));

export function createMailOperations(
  client: Instantly,
  execute: CampaignRunner,
): Pick<SendingCampaignPort, "fetchInboundPage" | "fetchOutboundPage"> {
  const fetchPage = (
    direction: "inbound" | "outbound",
    input: SendingMailPageRequest,
    context: Parameters<SendingCampaignPort["fetchInboundPage"]>[1],
  ) =>
    execute(
      direction === "inbound" ? "fetchInboundPage" : "fetchOutboundPage",
      false,
      context,
      async (signal, tally) => {
        const request = requestValue(requestSchema, input);
        const raw = responseValue(
          pageSchema(email),
          await client.emails.list(
            {
              email_type: direction === "inbound" ? "received" : "sent",
              campaign_id: request.campaignId,
              eaccount: request.mailboxEmail,
              min_timestamp_created: request.createdFrom,
              max_timestamp_created: request.createdThrough,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
              preview_only: false,
              mode: "emode_all",
              latest_of_thread: false,
              scheduled_only: false,
              sort_order: "asc",
            },
            { signal },
          ),
        );
        const items: SendingMailObservation[] = raw.items.map((item) => {
          if (
            (item.campaign_id !== null &&
              item.campaign_id !== undefined &&
              item.campaign_id !== request.campaignId) ||
            item.eaccount.toLowerCase() !==
              request.mailboxEmail.toLowerCase() ||
            Date.parse(item.timestamp_created) <
              Date.parse(request.createdFrom) ||
            Date.parse(item.timestamp_created) >
              Date.parse(request.createdThrough)
          )
            refuseResponse();
          const recipients = responseValue(
            z.array(address).min(1).max(100),
            item.to_address_email_list.split(",").map((value) => value.trim()),
          );
          if (
            item.ue_type !== undefined &&
            item.ue_type !== null &&
            ![1, 2, 3, 4].includes(item.ue_type)
          )
            tally.noteUnknown();
          return Object.freeze({
            id: item.id,
            externalMessageId: item.message_id,
            externalConversationId: item.thread_id ?? null,
            campaignId: item.campaign_id ?? null,
            leadId: item.lead_id ?? null,
            leadEmail: item.lead ?? null,
            mailboxEmail: item.eaccount,
            direction,
            createdAt: item.timestamp_created,
            occurredAt: item.timestamp_email,
            fromEmail: item.from_address_email ?? null,
            toEmails: recipients,
            subject: item.subject,
            bodyText: item.body.text ?? null,
            bodyHtml: item.body.html ?? null,
            providerStep: item.step ?? null,
            rawType: item.ue_type ?? null,
          });
        });
        return mapPage(request, { ...raw, items });
      },
    );
  return {
    fetchInboundPage: (input, context) => fetchPage("inbound", input, context),
    fetchOutboundPage: (input, context) =>
      fetchPage("outbound", input, context),
  };
}

/**
 * SND-12's exact-evidence projection over the reviewed mail-page adapter.
 * Cursor ownership and exhaustive traversal belong to SND-15; this adapter is
 * deliberately one scoped page and throws on any non-accepted provider result
 * so an outage cannot masquerade as an empty history.
 */
export function createInstantlyOutboundHistory(
  port: Pick<SendingCampaignPort, "fetchOutboundPage">,
  scope: Readonly<{
    campaignId: string;
    context: ProviderCallContext;
    mailboxEmail: string;
  }>,
): OutboundHistoryPort {
  return Object.freeze({
    async listOutbound(
      request: Parameters<OutboundHistoryPort["listOutbound"]>[0],
    ) {
      if (request.providerConnectionId !== scope.context.providerConnectionId) {
        throw new Error("instantly_outbound_history_scope_conflict");
      }
      const result = await port.fetchOutboundPage(
        {
          campaignId: scope.campaignId,
          createdFrom: request.createdFrom.toISOString(),
          createdThrough: request.createdThrough.toISOString(),
          cursor: request.cursor,
          limit: request.limit,
          mailboxEmail: scope.mailboxEmail,
          previousCursors: request.previousCursors,
        },
        scope.context,
      );
      if (result.outcome !== "accepted") {
        if (result.outcome === "rejected" && result.kind === "rate_limited") {
          throw new OutboundHistoryRateLimitError(result.retryAfterMs ?? null);
        }
        throw new Error("instantly_outbound_history_unavailable");
      }
      return Object.freeze({
        items: Object.freeze(
          result.value.items.map((item) =>
            Object.freeze({
              // This attribution field carries exact provider payload evidence,
              // not display text. Campaign serialization is HTML; Instantly can
              // return only body.html. Preserve those bytes before any optional
              // plain-text alternative, without sanitizing or stripping quotes.
              bodyText: item.bodyHtml ?? item.bodyText,
              createdAt: new Date(item.createdAt),
              externalMessageId: item.externalMessageId,
              mailboxAddress: item.mailboxEmail,
              occurredAt: new Date(item.occurredAt),
              providerCampaignId: item.campaignId,
              providerResourceId: item.id,
              providerStep: item.providerStep,
              recipientAddress: item.toEmails[0] ?? "",
              subject: item.subject,
            }),
          ),
        ),
        nextCursor: result.value.nextCursor,
        pagination: result.value.pagination,
      });
    },
  });
}

/** Compatibility only: no production consumer. Rich capture retains nullable
 * links; this old, less expressive port refuses the entire unattributable page. */
export function createInstantlyReplySync(
  port: Pick<SendingCampaignPort, "fetchInboundPage">,
  scope: Readonly<{ campaignId: string; mailboxEmail: string }>,
  now: () => Date = () => new Date(),
): ReplySyncPort {
  return {
    provider: "instantly",
    fetchPage: async (request, context) => {
      const through = now().toISOString();
      const result = await port.fetchInboundPage(
        {
          ...scope,
          cursor: request.cursor,
          limit: request.limit,
          previousCursors: [],
          createdFrom: request.overlapFrom.toISOString(),
          createdThrough: through,
        },
        context,
      );
      if (
        result.outcome !== "accepted" ||
        result.value.items.some(
          (item) =>
            item.externalConversationId === null ||
            item.campaignId !== scope.campaignId ||
            item.bodyText === null,
        )
      )
        throw new ProviderCallError("provider_reply_page_unattributable", {
          kind: "permanent",
          retryAfterMs: null,
          retryable: false,
          status: null,
        });
      const observations = result.value.items.map((item) => {
        // Explicit narrowing avoids invented fallback identifiers or body content.
        if (item.externalConversationId === null || item.bodyText === null)
          throw new ProviderCallError("provider_reply_page_unattributable", {
            kind: "permanent",
            retryAfterMs: null,
            retryable: false,
            status: null,
          });
        return {
          body: item.bodyText,
          direction: item.direction,
          externalConversationId: item.externalConversationId,
          externalMessageId: item.externalMessageId,
          occurredAt: new Date(item.occurredAt),
        };
      });
      return {
        observations,
        nextCursor: result.value.nextCursor,
        watermarkAt:
          result.value.pagination === "exhausted" ? new Date(through) : null,
      };
    },
  };
}

/** Architecture §3.7: the interactive send path's deadline. */
export const replyToEmailDeadlineMs = 10_000;
const sentReplyListDeadlineMs = 15_000;
const sentReplyPageLimit = 100;
/** Instantly's own bound on a provider identifier stored for a send. */
const providerIdentifier = z.string().trim().min(1).max(200);

export type InstantlyReplyTelemetryEvent = Omit<
  InstantlyTelemetryEvent,
  "correlationId" | "method" | "unknownEnumCount"
> &
  Readonly<{ method: "list_sent_replies" | "reply_to_email" }>;

export type SendingReplyOperationsOptions = Readonly<{
  client: Instantly;
  /** Injected in tests. Production passes nothing and uses the wall clock. */
  now?: () => number;
  telemetry: Readonly<{
    record: (event: InstantlyReplyTelemetryEvent) => void;
  }>;
}>;

const replyRequestSchema = z.object({
  eaccount: address,
  reply_to_uuid: providerId,
  subject: z.string().trim().max(1000),
  body: z.object({ text: z.string().trim().min(1).max(8000) }),
});

function escapeReplyHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Keep prose punctuation outside links, while retaining balanced URL parentheses. */
function replyLinkUrl(candidate: string): string {
  let url = candidate.replace(/[.,!?;:]+$/u, "");
  const pairs = [
    ["(", ")"],
    ["[", "]"],
    ["{", "}"],
  ] as const;
  while (true) {
    const pair = pairs.find(([, close]) => url.endsWith(close));
    if (
      pair === undefined ||
      url.split(pair[1]).length <= url.split(pair[0]).length
    )
      return url;
    url = url.slice(0, -1).replace(/[.,!?;:]+$/u, "");
  }
}

/** Explicit anchors avoid depending on an email client's automatic URL detection. */
function replyBodyHtml(text: string): string {
  let html = "";
  let position = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"']+/giu)) {
    const url = replyLinkUrl(match[0]);
    html += escapeReplyHtml(text.slice(position, match.index));
    try {
      const parsed = new URL(url);
      if (!parsed.hostname || parsed.username || parsed.password)
        throw new Error("invalid_link");
      const escaped = escapeReplyHtml(url);
      html += `<a href="${escaped}">${escaped}</a>`;
    } catch {
      html += escapeReplyHtml(url);
    }
    html += escapeReplyHtml(match[0].slice(url.length));
    position = match.index + match[0].length;
  }
  return (html + escapeReplyHtml(text.slice(position)))
    .replaceAll(/\r\n?/gu, "\n")
    .replaceAll("\n", "<br/>");
}

const replyResponseSchema = z.object({
  id: providerIdentifier,
  thread_id: providerIdentifier,
  message_id: z.string().trim().min(1).max(998),
});

const sentReplyRequestSchema = z
  .object({
    createdFrom: z.date(),
    createdThrough: z.date(),
    cursor: cursorToken.nullable(),
    mailboxAddress: address,
    threadId: providerIdentifier,
  })
  .refine(
    (value) =>
      !Number.isNaN(value.createdFrom.getTime()) &&
      !Number.isNaN(value.createdThrough.getTime()) &&
      value.createdFrom.getTime() <= value.createdThrough.getTime(),
  );

const sentReplySchema = z.object({
  id: providerIdentifier,
  thread_id: providerIdentifier.nullish(),
  eaccount: address,
  subject: z.string().max(10000),
  timestamp_created: timestamp,
  body: z
    .object({
      text: z.string().max(262144).optional(),
      html: z.string().max(262144).optional(),
    })
    .refine((value) => value.text !== undefined || value.html !== undefined),
});

const sentReplyPageSchema = z.object({
  items: z.array(sentReplySchema).max(sentReplyPageLimit),
  next_starting_after: cursorToken.nullish(),
});

const rejected = (code: SendingReplyRejectionCode): SendingReplyOutcome =>
  Object.freeze({ code, outcome: "rejected" });
const ambiguous = (code: SendingReplyAmbiguousCode): SendingReplyOutcome =>
  Object.freeze({ code, outcome: "ambiguous" });

/**
 * The closed rejection set only for a status that proves the email was not
 * sent. A 408, 409, 425 or server error cannot prove that, so it is ambiguous and
 * settled by reconciliation, never retried (I12).
 */
function classifyReplyStatus(status: number): SendingReplyOutcome {
  if (status === 408) return ambiguous("provider_timeout");
  if (status === 425 || status >= 500) return ambiguous("provider_unavailable");
  if (status === 429) return rejected("provider_rate_limited");
  if (status === 401 || status === 403)
    return rejected("provider_unauthorized");
  // Unproven that a conflict means nothing was sent (TRI-13 has not shown
  // it), so it is reconciled rather than settled failed.
  if (status === 409) return ambiguous("provider_unavailable");
  if (status >= 400) return rejected("provider_request_invalid");
  return ambiguous("provider_response_malformed");
}

type Deadline = Readonly<{ clear: () => void; signal: AbortSignal }>;

function startDeadline(milliseconds: number): Deadline {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, milliseconds);
  return { clear: () => clearTimeout(timer), signal: controller.signal };
}

/** Resolves only by rejecting when the signal aborts, for `Promise.race`. */
function abortion(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    signal.addEventListener(
      "abort",
      () => {
        reject(new Error("provider_call_aborted"));
      },
      { once: true },
    );
  });
}

/**
 * `SendingReplyPort` over the Instantly SDK's `emails.replyTo` and
 * `emails.list`. There is no transport retry: a reply that may have reached a
 * candidate is never asked for twice. Nothing a provider returned, and nothing
 * the request carried, reaches an outcome, a thrown error or telemetry.
 */
export function createSendingReplyOperations(
  options: SendingReplyOperationsOptions,
): SendingReplyPort {
  const now = options.now ?? Date.now;
  const record = (
    method: InstantlyReplyTelemetryEvent["method"],
    startedAt: number,
    statusBucket: InstantlyStatusBucket,
    outcome: InstantlyReplyTelemetryEvent["outcome"],
    code: string | null,
  ) => {
    options.telemetry.record(
      Object.freeze({
        code,
        durationBucket: bucketDuration(now() - startedAt),
        method,
        outcome,
        provider: "instantly",
        statusBucket,
      }),
    );
  };

  const port: SendingReplyPort = {
    async replyToEmail(request) {
      const startedAt = now();
      const body = replyRequestSchema.safeParse({
        eaccount: request.eaccount,
        reply_to_uuid: request.replyToUuid,
        subject: request.subject,
        body: { text: request.bodyText },
      });
      if (!body.success) {
        record(
          "reply_to_email",
          startedAt,
          "no_response",
          "not_dispatched",
          "provider_request_invalid",
        );
        return rejected("provider_request_invalid");
      }
      const deadline = startDeadline(replyToEmailDeadlineMs);
      let statusBucket: InstantlyStatusBucket = "no_response";
      let result: SendingReplyOutcome;
      try {
        const raw: unknown = await Promise.race([
          options.client.emails.replyTo(
            {
              ...body.data,
              body: {
                ...body.data.body,
                html: replyBodyHtml(body.data.body.text),
              },
            },
            {
              signal: deadline.signal,
            },
          ),
          abortion(deadline.signal),
        ]);
        statusBucket = "http_2xx";
        const parsed = replyResponseSchema.safeParse(raw);
        result = parsed.success
          ? Object.freeze({
              emailId: parsed.data.id,
              messageId: parsed.data.message_id,
              outcome: "accepted" as const,
              threadId: parsed.data.thread_id,
            })
          : ambiguous("provider_response_malformed");
      } catch (error: unknown) {
        if (deadline.signal.aborted) {
          result = ambiguous("provider_timeout");
        } else if (error instanceof ResponseError) {
          statusBucket = bucketHttpStatus(error.response.status);
          result = classifyReplyStatus(error.response.status);
        } else if (error instanceof SyntaxError) {
          statusBucket = "http_2xx";
          result = ambiguous("provider_response_malformed");
        } else if (error instanceof RequiredError) {
          result = rejected("provider_request_invalid");
        } else {
          // A socket failure may follow a written request.
          result = ambiguous("provider_unavailable");
        }
      } finally {
        deadline.clear();
      }
      record(
        "reply_to_email",
        startedAt,
        statusBucket,
        result.outcome,
        result.outcome === "accepted" ? null : result.code,
      );
      return result;
    },

    async listSentReplies(request) {
      const startedAt = now();
      const unavailable = (
        statusBucket: InstantlyStatusBucket,
        code: string,
      ): SentReplyListOutcome => {
        record("list_sent_replies", startedAt, statusBucket, "rejected", code);
        return Object.freeze({ outcome: "unavailable" as const });
      };
      const parsedRequest = sentReplyRequestSchema.safeParse(request);
      if (!parsedRequest.success) {
        return unavailable("no_response", "provider_request_invalid");
      }
      const query = parsedRequest.data;
      const deadline = startDeadline(sentReplyListDeadlineMs);
      try {
        const raw: unknown = await Promise.race([
          options.client.emails.list(
            {
              email_type: "sent",
              eaccount: query.mailboxAddress,
              search: `thread:${query.threadId}`,
              min_timestamp_created: query.createdFrom.toISOString(),
              max_timestamp_created: query.createdThrough.toISOString(),
              limit: sentReplyPageLimit,
              ...(query.cursor === null
                ? {}
                : { starting_after: query.cursor }),
              preview_only: false,
              mode: "emode_all",
              latest_of_thread: false,
              scheduled_only: false,
              sort_order: "asc",
            },
            { signal: deadline.signal },
          ),
          abortion(deadline.signal),
        ]);
        const page = sentReplyPageSchema.safeParse(raw);
        // An item the schema cannot read fails the whole page: a skipped item
        // could be the reply being looked for.
        if (!page.success) {
          return unavailable("http_2xx", "provider_response_malformed");
        }
        const items = page.data.items.map((item) =>
          Object.freeze({
            bodyText: item.body.text ?? item.body.html ?? "",
            createdAt: item.timestamp_created,
            emailId: item.id,
            mailboxAddress: item.eaccount.toLowerCase(),
            subject: item.subject,
            threadId: item.thread_id ?? null,
          }),
        );
        const nextCursor =
          items.length === 0 ? null : (page.data.next_starting_after ?? null);
        if (nextCursor !== null && nextCursor === query.cursor) {
          return unavailable("http_2xx", "provider_cursor_repeated");
        }
        record("list_sent_replies", startedAt, "http_2xx", "accepted", null);
        return Object.freeze({
          items: Object.freeze(items),
          nextCursor,
          outcome: "listed" as const,
        });
      } catch (error: unknown) {
        if (deadline.signal.aborted) {
          return unavailable("no_response", "provider_timeout");
        }
        if (error instanceof ResponseError) {
          if (error.response.status === 429) {
            record(
              "list_sent_replies",
              startedAt,
              bucketHttpStatus(429),
              "rejected",
              "provider_http_429",
            );
            return Object.freeze({
              outcome: "rate_limited" as const,
              retryAfterMs: parseInstantlyRetryAfter(
                error.response.headers.get("retry-after"),
                now(),
              ),
            });
          }
          return unavailable(
            bucketHttpStatus(error.response.status),
            `provider_http_${String(error.response.status)}`,
          );
        }
        return unavailable("no_response", "provider_unavailable");
      } finally {
        deadline.clear();
      }
    },
  };
  return Object.freeze(port);
}
