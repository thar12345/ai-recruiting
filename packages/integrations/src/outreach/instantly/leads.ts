import type { Instantly } from "@instantlyai/sdk";
import type {
  SendingCampaignPort,
  SendingLeadSnapshot,
} from "@provena/application";
import { z } from "zod";
import { normalizeSendingRecipientFirstName } from "@provena/domain";
import {
  type CampaignRunner,
  requestValue,
  responseValue,
  refuseResponse,
} from "./campaign-runner.ts";
import {
  address,
  count,
  mapPage,
  pageRequest,
  pageSchema,
  providerId,
  timestamp,
} from "./campaign-schemas.ts";
import type { UnknownEnumTally } from "./telemetry.ts";

const lead = z.object({
  id: providerId,
  campaign: providerId.nullish(),
  email: address.nullish(),
  status: z.number().int(),
  email_reply_count: count,
  lt_interest_status: z.number().int().nullish(),
  payload: z
    .record(
      z.string(),
      z.union([z.string(), z.number(), z.boolean(), z.null()]),
    )
    .nullish(),
  status_summary: z.object({
    lastStep: z
      .object({
        // This is an opaque sequence coordinate (observed as "0_0_0"),
        // unlike the UUID identifiers on lead and campaign resources.
        stepID: z.string().min(1).max(100),
        from: z.string().min(1).max(100),
        timestamp_executed: timestamp,
      })
      .optional(),
  }),
});
// Provider merge-field escaping is unproved. Permit text, never markup/entities;
// the frozen first name must already satisfy Provena's canonical name policy.
const plainName = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (value) =>
      value.trim() === value &&
      !/[<>&{}\p{Cc}\p{Cf}]/u.test(value.normalize("NFKC")),
  );
const leadInput = z.object({
  enrollmentId: providerId,
  email: address,
  firstName: plainName.refine(
    (value) => normalizeSendingRecipientFirstName(value) === value,
  ),
  lastName: plainName.nullable(),
});
const addLeadsRequest = z
  .object({
    campaignId: providerId,
    leads: z.array(leadInput).min(1).max(1000),
  })
  .refine(
    (value) =>
      new Set(value.leads.map((item) => item.email.toLowerCase())).size ===
        value.leads.length &&
      new Set(value.leads.map((item) => item.enrollmentId)).size ===
        value.leads.length,
  );
const receipt = z.object({
  status: z.literal("success"),
  total_sent: count,
  leads_uploaded: count,
  skipped_count: count,
  created_leads: z
    .array(z.object({ id: providerId, email: address, index: count }))
    .max(1000)
    .optional(),
});
const control = z.object({ campaignId: providerId, email: address });
const acknowledged = z.object({ message: z.string().max(4096) });

function mapLead(
  raw: z.infer<typeof lead>,
  tally: UnknownEnumTally,
): SendingLeadSnapshot {
  const status =
    raw.status === 1
      ? "active"
      : raw.status === 2
        ? "paused"
        : raw.status === 3
          ? "completed"
          : raw.status === -1
            ? "bounced"
            : raw.status === -2
              ? "unsubscribed"
              : "unknown";
  if (status === "unknown") tally.noteUnknown();
  const enrollment = providerId.safeParse(
    raw.payload?.["provena_enrollment_id"],
  );
  const last = raw.status_summary.lastStep;
  return Object.freeze({
    id: raw.id,
    campaignId: raw.campaign ?? null,
    email: raw.email ?? null,
    enrollmentId: enrollment.success ? enrollment.data : null,
    rawStatus: raw.status,
    status,
    replyCount: raw.email_reply_count,
    interestStatus: raw.lt_interest_status ?? null,
    lastStep:
      last === undefined
        ? null
        : {
            id: last.stepID,
            source: last.from,
            executedAt: last.timestamp_executed,
          },
  });
}
export function createLeadOperations(
  client: Instantly,
  execute: CampaignRunner,
): Pick<
  SendingCampaignPort,
  "addLeads" | "listLeads" | "listCampaignLeads" | "stopLead" | "resumeLead"
> {
  return {
    addLeads: (input, context, dispatchBoundary) => {
      if (typeof dispatchBoundary !== "function")
        return Promise.resolve({
          outcome: "not_dispatched" as const,
          reasonCode: "dispatch_boundary_required",
        });
      const parsed = addLeadsRequest.safeParse(input);
      if (!parsed.success)
        return Promise.resolve({
          outcome: "rejected" as const,
          errorCode: "provider_request_invalid",
          kind: "invalid_request" as const,
          retryable: false as const,
        });
      const value = parsed.data;
      return execute(
        "addLeads",
        true,
        context,
        async (signal) => {
          const raw = responseValue(
            receipt,
            await client.leads.bulkAdd(
              {
                campaign_id: value.campaignId,
                leads: value.leads.map((item) => ({
                  email: item.email,
                  first_name: item.firstName,
                  ...(item.lastName === null
                    ? {}
                    : { last_name: item.lastName }),
                  custom_variables: {
                    provena_enrollment_id: item.enrollmentId,
                  },
                })),
                verify_leads_on_import: false,
                skip_if_in_workspace: false,
                skip_if_in_campaign: false,
                skip_if_in_list: false,
              },
              { signal },
            ),
          );
          const created = raw.created_leads ?? [];
          if (
            raw.total_sent !== value.leads.length ||
            raw.leads_uploaded > raw.total_sent ||
            raw.skipped_count > raw.total_sent ||
            raw.leads_uploaded + raw.skipped_count > raw.total_sent ||
            created.length > raw.leads_uploaded ||
            new Set(created.map((item) => item.id)).size !== created.length ||
            new Set(created.map((item) => item.index)).size !==
              created.length ||
            created.some(
              (item) =>
                value.leads[item.index]?.email.toLowerCase() !==
                item.email.toLowerCase(),
            )
          )
            refuseResponse();
          return Object.freeze({
            requested: raw.total_sent,
            uploaded: raw.leads_uploaded,
            skipped: raw.skipped_count,
            created,
          });
        },
        dispatchBoundary,
      );
    },
    listCampaignLeads: (input, context) =>
      execute("listCampaignLeads", false, context, async (signal, tally) => {
        const request = requestValue(
          pageRequest.extend({ campaignId: providerId }),
          input,
        );
        const raw = responseValue(
          pageSchema(lead),
          await client.leads.list(
            {
              campaign: request.campaignId,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        if (raw.items.some((item) => item.campaign !== request.campaignId))
          refuseResponse();
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => mapLead(item, tally)),
        });
      }),
    listLeads: (input, context) =>
      execute("listLeads", false, context, async (signal, tally) => {
        const request = requestValue(
          pageRequest.extend({
            campaignId: providerId,
            emails: z.array(address).min(1).max(1000),
          }),
          input,
        );
        const raw = responseValue(
          pageSchema(lead),
          await client.leads.list(
            {
              campaign: request.campaignId,
              contacts: request.emails,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        // A wrong campaign is a broken filter, never an opportunity to infer ownership.
        if (
          raw.items.some(
            (item) =>
              (item.campaign !== null &&
                item.campaign !== undefined &&
                item.campaign !== request.campaignId) ||
              (item.email !== null &&
                item.email !== undefined &&
                !request.emails.some(
                  (email) => email.toLowerCase() === item.email?.toLowerCase(),
                )),
          )
        )
          refuseResponse();
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => mapLead(item, tally)),
        });
      }),
    stopLead: (input, context) =>
      execute("stopLead", true, context, async (signal) => {
        const value = requestValue(control, input);
        responseValue(
          acknowledged,
          await client.leads.updateInterestStatus(
            {
              campaign_id: value.campaignId,
              lead_email: value.email,
              interest_value: -1,
            },
            { signal },
          ),
        );
        return Object.freeze({ acknowledged: true });
      }),
    resumeLead: (input, context) =>
      execute("resumeLead", true, context, async (signal) => {
        const value = requestValue(control, input);
        responseValue(
          acknowledged,
          await client.leads.updateInterestStatus(
            {
              campaign_id: value.campaignId,
              lead_email: value.email,
              interest_value: null,
            },
            { signal },
          ),
        );
        return Object.freeze({ acknowledged: true });
      }),
  };
}
