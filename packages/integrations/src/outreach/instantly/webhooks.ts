import type { Instantly } from "@instantlyai/sdk";
import type {
  SendingCampaignPort,
  SendingWebhookSnapshot,
} from "@provena/application";
import { z } from "zod";
import {
  type CampaignRunner,
  requestValue,
  responseValue,
  refuseResponse,
} from "./campaign-runner.ts";
import {
  count,
  dayString,
  httpsUrl,
  mapPage,
  pageRequest,
  pageSchema,
  providerId,
  timestamp,
} from "./campaign-schemas.ts";
import type { UnknownEnumTally } from "./telemetry.ts";

const hook = z.object({
  id: providerId,
  campaign: providerId.nullish(),
  target_hook_url: httpsUrl,
  event_type: z.string().nullish(),
  status: z.number().int().nullish(),
});
const input = z.object({
  campaignId: providerId.nullable(),
  targetUrl: httpsUrl,
  bearerSecret: z
    .string()
    .min(16)
    .max(512)
    .regex(/^[A-Za-z0-9_\-.~]+$/),
});
const delivery = z.object({
  id: providerId,
  timestamp_created: timestamp,
  success: z.boolean(),
  status_code: z.number().int().min(100).max(599).nullish(),
  retry_count: count,
  will_retry: z.boolean(),
  retry_group_id: providerId.nullish(),
  timestamp_next_retry: timestamp.nullish(),
  webhook_url: httpsUrl,
});
function mapHook(
  raw: z.infer<typeof hook>,
  tally: UnknownEnumTally,
): SendingWebhookSnapshot {
  if (raw.event_type !== "all_events") tally.noteUnknown();
  if (raw.status !== 1 && raw.status !== -1) tally.noteUnknown();
  return Object.freeze({
    id: raw.id,
    campaignId: raw.campaign ?? null,
    targetUrl: raw.target_hook_url,
    eventType: raw.event_type === "all_events" ? "all_events" : "unknown",
    lifecycle:
      raw.status === 1 ? "active" : raw.status === -1 ? "disabled" : "unknown",
    rawStatus: raw.status ?? null,
  });
}
function hookBody(value: z.infer<typeof input>) {
  return {
    campaign: value.campaignId,
    target_hook_url: value.targetUrl,
    event_type: "all_events" as const,
    headers: { Authorization: `Bearer ${value.bearerSecret}` },
  };
}
function identifiedHook(raw: unknown, id: string, tally: UnknownEnumTally) {
  const parsed = responseValue(hook, raw);
  if (parsed.id !== id) refuseResponse();
  return mapHook(parsed, tally);
}
function configuredHook(
  raw: unknown,
  expected: z.infer<typeof input>,
  id: string | null,
  tally: UnknownEnumTally,
) {
  const parsed = responseValue(hook, raw);
  if (
    (id !== null && parsed.id !== id) ||
    parsed.target_hook_url !== expected.targetUrl ||
    (parsed.campaign ?? null) !== expected.campaignId
  )
    refuseResponse();
  return mapHook(parsed, tally);
}
export function createWebhookOperations(
  client: Instantly,
  execute: CampaignRunner,
): Pick<
  SendingCampaignPort,
  | "createWebhook"
  | "updateWebhook"
  | "resumeWebhook"
  | "readWebhook"
  | "listWebhooks"
  | "listWebhookDeliveries"
> {
  return {
    createWebhook: (value, context) =>
      execute("createWebhook", true, context, async (signal, tally) => {
        const parsed = requestValue(input, value);
        return configuredHook(
          await client.webhooks.create(hookBody(parsed), { signal }),
          parsed,
          null,
          tally,
        );
      }),
    updateWebhook: (value, context) =>
      execute("updateWebhook", true, context, async (signal, tally) => {
        const parsed = requestValue(input.extend({ id: providerId }), value);
        return configuredHook(
          await client.webhooks.update(parsed.id, hookBody(parsed), { signal }),
          parsed,
          parsed.id,
          tally,
        );
      }),
    resumeWebhook: (id, context) =>
      execute("resumeWebhook", true, context, async (signal, tally) =>
        identifiedHook(
          await client.webhooks.resume(requestValue(providerId, id), {
            signal,
          }),
          id,
          tally,
        ),
      ),
    readWebhook: (id, context) =>
      execute("readWebhook", false, context, async (signal, tally) =>
        identifiedHook(
          await client.webhooks.get(requestValue(providerId, id), { signal }),
          id,
          tally,
        ),
      ),
    listWebhooks: (value, context) =>
      execute("listWebhooks", false, context, async (signal, tally) => {
        const request = requestValue(
          pageRequest.extend({ campaignId: providerId.nullable() }),
          value,
        );
        const raw = responseValue(
          pageSchema(hook),
          await client.webhooks.list(
            {
              limit: request.limit,
              ...(request.campaignId === null
                ? {}
                : { campaign: request.campaignId }),
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        // Workspace list returns all scopes. Preserve them for exact URL/scope reconcile.
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => mapHook(item, tally)),
        });
      }),
    listWebhookDeliveries: (value, context) =>
      execute("listWebhookDeliveries", false, context, async (signal) => {
        const request = requestValue(
          pageRequest
            .extend({
              targetUrl: httpsUrl,
              fromDay: dayString,
              throughDay: dayString,
            })
            .refine((v) => v.fromDay <= v.throughDay),
          value,
        );
        const raw = responseValue(
          pageSchema(delivery),
          await client.webhookEvents.list(
            {
              search: request.targetUrl,
              from: request.fromDay,
              to: request.throughDay,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        if (raw.items.some((item) => item.webhook_url !== request.targetUrl))
          refuseResponse();
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => ({
            id: item.id,
            createdAt: item.timestamp_created,
            success: item.success,
            statusCode: item.status_code ?? null,
            retryCount: item.retry_count,
            willRetry: item.will_retry,
            retryGroupId: item.retry_group_id ?? null,
            nextRetryAt: item.timestamp_next_retry ?? null,
          })),
        });
      }),
  };
}
