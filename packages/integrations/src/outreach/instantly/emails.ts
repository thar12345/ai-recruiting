import type { Instantly } from "@instantlyai/sdk";
import type {
  ReplySyncPort,
  SendingCampaignPort,
  SendingMailObservation,
  SendingMailPageRequest,
} from "@provena/application";
import { z } from "zod";
import { ProviderCallError } from "../execution.ts";
import {
  type CampaignRunner,
  requestValue,
  responseValue,
  refuseResponse,
} from "./campaign-runner.ts";
import {
  address,
  mapPage,
  pageRequest,
  pageSchema,
  providerId,
  timestamp,
} from "./campaign-schemas.ts";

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
