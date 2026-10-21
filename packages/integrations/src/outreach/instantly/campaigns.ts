import {
  type CreateAISalesAgentConfigOutreachSettingsCampaignScheduleSchedulesInnerDays,
  type Instantly,
} from "@instantlyai/sdk";
import {
  campaignNewLeadCeiling,
  type SendingCampaignDay,
  type SendingCampaignPort,
  type SendingCampaignSnapshot,
} from "@provena/application";
import { z } from "zod";
import {
  type CampaignRunner,
  requestValue,
  responseValue,
  refuseResponse,
} from "./campaign-runner.ts";
import {
  address,
  count,
  day,
  pageRequest,
  pageSchema,
  mapPage,
  providerId,
  sequences,
} from "./campaign-schemas.ts";
import type { UnknownEnumTally } from "./telemetry.ts";
import {
  encodeCampaignTimezone,
  decodeCampaignTimezone,
} from "./campaign-timezone.ts";

const schedule = z.object({
  start_date: z.string().nullish(),
  end_date: z.string().nullish(),
  schedules: z
    .array(
      z.object({
        name: z.string().optional(),
        timezone: z.string(),
        timing: z.object({ from: z.string(), to: z.string() }),
        days: z.record(z.string(), z.boolean()),
      }),
    )
    .max(7),
});
const campaign = z.object({
  id: providerId,
  name: z.string().min(1).max(512),
  status: z.number().int(),
  email_list: z.array(address).nullish(),
  daily_limit: count.nullish(),
  daily_max_leads: count.nullish(),
  campaign_schedule: schedule.nullish(),
  stop_on_reply: z.boolean().nullish(),
  open_tracking: z.boolean().nullish(),
  link_tracking: z.boolean().nullish(),
  insert_unsubscribe_header: z.boolean().nullish(),
  sequences: sequences.nullish(),
  is_evergreen: z.boolean().nullish(),
});
const safeSwitches = {
  is_evergreen: false,
  stop_on_reply: true,
  open_tracking: false,
  link_tracking: false,
  insert_unsubscribe_header: false,
} as const;
const copyInput = z.object({
  serializerVersion: z.literal("sending-copy-v1"),
  payloadSha256: z.string().regex(/^[a-f0-9]{64}$/),
  sequences,
});

function mapCampaign(
  raw: z.infer<typeof campaign>,
  tally: UnknownEnumTally,
): SendingCampaignSnapshot {
  const status =
    raw.status === 0
      ? "draft"
      : raw.status === 1
        ? "active"
        : raw.status === 2
          ? "paused"
          : raw.status === 3
            ? "completed"
            : "unknown";
  if (status === "unknown") tally.noteUnknown();
  const window = raw.campaign_schedule?.schedules[0];
  const parsedDay =
    window === undefined ||
    raw.campaign_schedule?.schedules.length !== 1 ||
    raw.campaign_schedule.start_date !== raw.campaign_schedule.end_date
      ? null
      : day.safeParse({
          policyDay: raw.campaign_schedule.start_date,
          timezone: window.timezone,
          from: window.timing.from,
          to: window.timing.to,
          totalDailyLimit: raw.daily_limit,
        });
  const weekday = parsedDay?.success
    ? new Date(`${parsedDay.data.policyDay}T12:00:00Z`).getUTCDay()
    : null;
  const verifiedDay =
    parsedDay?.success &&
    weekday !== null &&
    window?.days[String(weekday)] === true
      ? decodeCampaignTimezone(parsedDay.data, window.name)
      : null;
  return Object.freeze({
    id: raw.id,
    name: raw.name,
    status,
    rawStatus: raw.status,
    mailboxEmails: raw.email_list ?? null,
    dailyLimit: raw.daily_limit ?? null,
    dailyMaxLeads: raw.daily_max_leads ?? null,
    evergreen: raw.is_evergreen ?? null,
    day: verifiedDay,
    stopOnReply: raw.stop_on_reply ?? null,
    openTracking: raw.open_tracking ?? null,
    linkTracking: raw.link_tracking ?? null,
    unsubscribeHeader: raw.insert_unsubscribe_header ?? null,
    sequences: raw.sequences ?? null,
  });
}
function identifiedCampaign(raw: unknown, id: string, tally: UnknownEnumTally) {
  const parsed = responseValue(campaign, raw);
  if (parsed.id !== id) refuseResponse();
  return mapCampaign(parsed, tally);
}
function dayPayload(input: SendingCampaignDay) {
  const value = requestValue(day, input);
  const weekday = new Date(`${value.policyDay}T12:00:00Z`).getUTCDay();
  const encoded = encodeCampaignTimezone(value);
  if (encoded === null) requestValue(z.never(), value);
  const { timezone, name } = encoded!;
  // The pinned generator names optional properties _0.._6, but sends JSON
  // unchanged. Keep the documented numeric wire names, never underscore keys.
  const days: CreateAISalesAgentConfigOutreachSettingsCampaignScheduleSchedulesInnerDays =
    {};
  Object.assign(days, {
    "0": weekday === 0,
    "1": weekday === 1,
    "2": weekday === 2,
    "3": weekday === 3,
    "4": weekday === 4,
    "5": weekday === 5,
    "6": weekday === 6,
  });
  return {
    daily_limit: value.totalDailyLimit,
    daily_max_leads: campaignNewLeadCeiling(value.totalDailyLimit),
    campaign_schedule: {
      start_date: value.policyDay,
      end_date: value.policyDay,
      schedules: [
        {
          name,
          timezone,
          timing: { from: value.from, to: value.to },
          days,
        },
      ],
    },
  };
}

export function createCampaignOperations(
  client: Instantly,
  execute: CampaignRunner,
): Pick<
  SendingCampaignPort,
  | "createCampaign"
  | "updateCampaignSequence"
  | "configureCampaignDay"
  | "activateCampaign"
  | "pauseCampaign"
  | "readCampaign"
  | "listCampaigns"
  | "listCampaignSubsequences"
> {
  return {
    createCampaign: (input, context) =>
      execute("createCampaign", true, context, async (signal, tally) => {
        const value = requestValue(
          z.object({
            name: z.string().regex(/^provena:[0-9a-f-]{36}:[0-9a-f-]{36}$/),
            mailboxEmail: address,
            copy: copyInput,
            day,
          }),
          input,
        );
        const result = mapCampaign(
          responseValue(
            campaign,
            await client.campaigns.create(
              {
                name: value.name,
                email_list: [value.mailboxEmail],
                sequences: value.copy.sequences,
                ...safeSwitches,
                ...dayPayload(value.day),
              },
              { signal },
            ),
          ),
          tally,
        );
        // Creation has no writable status field. Unexpected active/unknown readback
        // is ambiguous and reconciled by the frozen name; it is never activation.
        if (
          result.status !== "draft" ||
          result.name !== value.name ||
          result.mailboxEmails?.length !== 1 ||
          result.mailboxEmails[0]?.toLowerCase() !==
            value.mailboxEmail.toLowerCase()
        )
          refuseResponse();
        return result;
      }),
    updateCampaignSequence: (input, context) =>
      execute(
        "updateCampaignSequence",
        true,
        context,
        async (signal, tally) => {
          const value = requestValue(
            z.object({ campaignId: providerId, copy: copyInput }),
            input,
          );
          return identifiedCampaign(
            await client.campaigns.update(
              value.campaignId,
              { sequences: value.copy.sequences, ...safeSwitches },
              { signal },
            ),
            value.campaignId,
            tally,
          );
        },
      ),
    configureCampaignDay: (input, context) =>
      execute("configureCampaignDay", true, context, async (signal, tally) => {
        const value = requestValue(
          z.object({ campaignId: providerId, day }),
          input,
        );
        return identifiedCampaign(
          await client.campaigns.update(
            value.campaignId,
            { ...dayPayload(value.day), ...safeSwitches },
            { signal },
          ),
          value.campaignId,
          tally,
        );
      }),
    activateCampaign: (id, context) =>
      execute("activateCampaign", true, context, async (signal, tally) =>
        identifiedCampaign(
          await client.campaigns.activate(requestValue(providerId, id), {
            signal,
          }),
          id,
          tally,
        ),
      ),
    pauseCampaign: (id, context) =>
      execute("pauseCampaign", true, context, async (signal, tally) =>
        identifiedCampaign(
          await client.campaigns.pause(requestValue(providerId, id), {
            signal,
          }),
          id,
          tally,
        ),
      ),
    readCampaign: (id, context) =>
      execute("readCampaign", false, context, async (signal, tally) =>
        identifiedCampaign(
          await client.campaigns.get(requestValue(providerId, id), { signal }),
          id,
          tally,
        ),
      ),
    listCampaignSubsequences: (input, context) =>
      execute("listCampaignSubsequences", false, context, async (signal) => {
        const request = requestValue(
          pageRequest.extend({ campaignId: providerId }),
          input,
        );
        const raw = responseValue(
          pageSchema(z.object({ id: providerId, parent_campaign: providerId })),
          await client.campaignSubsequences.list(
            {
              parent_campaign: request.campaignId,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        if (
          raw.items.some((item) => item.parent_campaign !== request.campaignId)
        )
          refuseResponse();
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => ({
            id: item.id,
            parentCampaignId: item.parent_campaign,
          })),
        });
      }),
    listCampaigns: (input, context) =>
      execute("listCampaigns", false, context, async (signal, tally) => {
        const request = requestValue(
          pageRequest.extend({ name: z.string().min(1).max(512) }),
          input,
        );
        const raw = responseValue(
          pageSchema(campaign),
          await client.campaigns.list(
            {
              search: request.name,
              limit: request.limit,
              ...(request.cursor === null
                ? {}
                : { starting_after: request.cursor }),
            },
            { signal },
          ),
        );
        // Search may be fuzzy. Preserve every row; the owner needs exact-name
        // cardinality over the entire traversal before choosing a create match.
        return mapPage(request, {
          ...raw,
          items: raw.items.map((item) => mapCampaign(item, tally)),
        });
      }),
  };
}
