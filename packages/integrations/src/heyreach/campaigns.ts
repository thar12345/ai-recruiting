import "server-only";
import type {
  HeyReachCampaignPort,
  HeyReachDraftInspection,
  HeyReachDraftSpecification,
  ProviderCallContext,
  ProviderCallOutcome,
} from "@provena/application";
import { z } from "zod";
import {
  callProviderWithDeadline,
  classifyProviderHttpStatus,
} from "../outreach/execution.ts";
import {
  heyReachCampaignIdSchema,
  heyReachDraftSpecificationSchema,
  heyReachTorontoSchedule,
  matchesHeyReachSequence,
  serializeHeyReachSettings,
  serializeHeyReachStage,
} from "./campaign-contract.ts";

const resourceSchema = z.object({ campaignId: heyReachCampaignIdSchema });
const listSchema = z.object({
  id: heyReachCampaignIdSchema,
  name: z.string(),
  totalItemsCount: z.number().int().nonnegative().safe(),
  campaignIds: z.array(heyReachCampaignIdSchema),
});
const createdListSchema = z.object({
  id: heyReachCampaignIdSchema,
  name: z.string(),
  count: z.literal(0),
  listType: z.literal("USER_LIST"),
  isDeleted: z.literal(false),
});
const campaignSchema = z.object({
  id: heyReachCampaignIdSchema,
  name: z.string(),
  status: z.string(),
  linkedInUserListId: heyReachCampaignIdSchema,
  campaignAccountIds: z.array(heyReachCampaignIdSchema),
  progressStats: z.object({
    totalUsers: z.number().int().nonnegative().safe(),
  }),
  excludeInOtherCampaigns: z.boolean(),
  excludeHasOtherAccConversations: z.boolean(),
  excludeContactedFromSenderInOtherCampaign: z.boolean(),
  excludeFromLeadBlacklist: z.boolean(),
  excludeFromCompanyBlacklist: z.boolean(),
  excludeListId: heyReachCampaignIdSchema.nullable().optional(),
  schedule: z.unknown().optional(),
});
const scheduleSchema = z.object({
  dailyStartTime: z.string(),
  dailyEndTime: z.string(),
  timeZoneId: z.string(),
  enabledMonday: z.boolean(),
  enabledTuesday: z.boolean(),
  enabledWednesday: z.boolean(),
  enabledThursday: z.boolean(),
  enabledFriday: z.boolean(),
  enabledSaturday: z.boolean(),
  enabledSunday: z.boolean(),
  startDate: z.null(),
  endDate: z.null(),
});
const invalid: ProviderCallOutcome = Object.freeze({
  outcome: "rejected",
  errorCode: "heyreach_campaign_input_invalid",
  kind: "invalid_request",
  retryable: false,
});
const unavailable: ProviderCallOutcome = Object.freeze({
  outcome: "rejected",
  errorCode: "heyreach_campaign_configuration_unavailable",
  kind: "permanent",
  retryable: false,
});

async function readJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new Error("response_invalid");
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.byteLength;
      if (total > 65536) throw new Error("response_too_large");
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
  return JSON.parse(new TextDecoder().decode(bytes));
}

function rejection(status: number): ProviderCallOutcome {
  if (status >= 500 || status === 408)
    return {
      outcome: "ambiguous",
      reasonCode: "heyreach_campaign_response_uncertain",
    };
  const details = classifyProviderHttpStatus(status);
  return {
    outcome: "rejected",
    errorCode: "heyreach_campaign_request_rejected",
    kind: details.kind,
    retryable: details.retryable,
  };
}

export const unavailableHeyReachCampaigns: HeyReachCampaignPort =
  Object.freeze<HeyReachCampaignPort>({
    findCreatedDraft: async () => ({
      state: "indeterminate",
      reasonCode: "heyreach_configuration_unavailable",
    }),
    createEmptyList: async () => unavailable,
    createDraft: async () => unavailable,
    writeSequence: async () => unavailable,
    writeSettings: async () => unavailable,
    writeSchedule: async () => unavailable,
    inspectDraft: async () => ({
      outcome: "unavailable",
      errorCode: "configuration_unavailable",
    }),
  });

export function createHeyReachCampaigns(
  options: Readonly<{
    apiKey: string;
    workspaceId: string;
    fetchApi: typeof fetch;
  }>,
): HeyReachCampaignPort {
  const configuredWorkspace = heyReachCampaignIdSchema.safeParse(
    options.workspaceId,
  );
  if (!options.apiKey.trim() || !configuredWorkspace.success)
    return unavailableHeyReachCampaigns;
  function request(path: string, signal: AbortSignal, body?: unknown) {
    return options.fetchApi(`https://api.heyreach.io/api/public/${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        "X-API-KEY": options.apiKey,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      cache: "no-store",
      redirect: "error",
      signal,
    });
  }
  function validSpec(spec: HeyReachDraftSpecification): boolean {
    const parsed = heyReachDraftSpecificationSchema.safeParse(spec);
    return (
      parsed.success && parsed.data.workspaceId === configuredWorkspace.data
    );
  }
  async function mutate(
    path: string,
    body: unknown,
    context: ProviderCallContext,
    externalId: string | null,
    created: "campaign" | "list" | null = null,
  ): Promise<ProviderCallOutcome> {
    if (!Number.isFinite(context.deadline.getTime())) return invalid;
    return callProviderWithDeadline(
      context,
      async (signal): Promise<ProviderCallOutcome> => {
        const response = await request(path, signal, body);
        if (!response.ok) return rejection(response.status);
        if (created === null)
          return response.status === 200 || response.status === 204
            ? { outcome: "accepted", externalId }
            : {
                outcome: "ambiguous",
                reasonCode: "heyreach_campaign_acknowledgment_unrecognized",
              };
        const responseBody = await readJson(response);
        if (created === "list") {
          const parsed = createdListSchema.safeParse(responseBody);
          return parsed.success
            ? { outcome: "accepted", externalId: parsed.data.id }
            : {
                outcome: "ambiguous",
                reasonCode: "heyreach_list_response_invalid",
              };
        }
        const parsed = resourceSchema.safeParse(responseBody);
        return parsed.success
          ? { outcome: "accepted", externalId: parsed.data.campaignId }
          : {
              outcome: "ambiguous",
              reasonCode: "heyreach_campaign_response_invalid",
            };
      },
      (outcome) => outcome,
    );
  }
  function validateUpdate(
    input: Readonly<{
      campaignId: string;
      specification: HeyReachDraftSpecification;
    }>,
  ): boolean {
    return (
      heyReachCampaignIdSchema.safeParse(input.campaignId).success &&
      validSpec(input.specification)
    );
  }
  async function guardEmptyDraft(
    spec: HeyReachDraftSpecification,
    campaignId: string | null,
    context: ProviderCallContext,
  ): Promise<ProviderCallOutcome | null> {
    const remaining = context.deadline.getTime() - Date.now();
    if (!Number.isFinite(remaining) || remaining <= 0)
      return {
        outcome: "rejected",
        errorCode: "heyreach_preflight_deadline",
        kind: "transient",
        retryable: true,
      };
    const signal = AbortSignal.timeout(Math.min(remaining, 30000));
    try {
      const listResponse = await request(
        `list/GetById?listId=${spec.listId}`,
        signal,
      );
      if (!listResponse.ok)
        return {
          outcome: "rejected",
          errorCode: "heyreach_preflight_unavailable",
          kind: "transient",
          retryable: true,
        };
      const list = listSchema.safeParse(await readJson(listResponse));
      if (!list.success)
        return {
          outcome: "rejected",
          errorCode: "heyreach_preflight_invalid",
          kind: "unknown",
          retryable: false,
        };
      if (
        list.data.id !== spec.listId ||
        list.data.totalItemsCount !== 0 ||
        list.data.campaignIds.some((id) => id !== campaignId)
      )
        return {
          outcome: "rejected",
          errorCode: "heyreach_list_not_empty_or_exclusive",
          kind: "conflict",
          retryable: false,
        };
      if (campaignId === null) return null;
      const response = await request(
        `campaign/GetById?campaignId=${campaignId}`,
        signal,
      );
      if (!response.ok)
        return {
          outcome: "rejected",
          errorCode: "heyreach_preflight_unavailable",
          kind: "transient",
          retryable: true,
        };
      const campaign = campaignSchema.safeParse(await readJson(response));
      if (!campaign.success)
        return {
          outcome: "rejected",
          errorCode: "heyreach_preflight_invalid",
          kind: "unknown",
          retryable: false,
        };
      const actual = campaign.data;
      if (
        actual.id !== campaignId ||
        actual.name !== spec.name ||
        actual.status !== "DRAFT" ||
        actual.progressStats.totalUsers !== 0 ||
        actual.linkedInUserListId !== spec.listId ||
        actual.campaignAccountIds.length !== 1 ||
        actual.campaignAccountIds[0] !== spec.senderAccountId
      )
        return {
          outcome: "rejected",
          errorCode: "heyreach_campaign_not_empty_fixed_sender_draft",
          kind: "conflict",
          retryable: false,
        };
      return null;
    } catch {
      return {
        outcome: "rejected",
        errorCode: "heyreach_preflight_unavailable",
        kind: "transient",
        retryable: true,
      };
    }
  }
  const port: HeyReachCampaignPort = {
    async findCreatedDraft(specification, context) {
      if (!validSpec(specification))
        return {
          state: "indeterminate",
          reasonCode: "heyreach_draft_input_invalid",
        };
      const remaining = context.deadline.getTime() - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0)
        return {
          state: "indeterminate",
          reasonCode: "heyreach_draft_deadline",
        };
      try {
        const response = await request(
          "campaign/GetAll",
          AbortSignal.timeout(Math.min(remaining, 30000)),
          {
            offset: 0,
            keyword: specification.name,
            statuses: ["DRAFT"],
            accountIds: [Number(specification.senderAccountId)],
            limit: 10,
          },
        );
        if (!response.ok)
          return {
            state: "indeterminate",
            reasonCode: "heyreach_draft_lookup_unavailable",
          };
        const result = z
          .object({
            totalCount: z.number().int().nonnegative(),
            items: z
              .array(
                z.object({
                  id: heyReachCampaignIdSchema,
                  name: z.string(),
                  linkedInUserListId: heyReachCampaignIdSchema,
                  campaignAccountIds: z.array(heyReachCampaignIdSchema),
                }),
              )
              .max(10),
          })
          .safeParse(await readJson(response));
        if (
          !result.success ||
          result.data.totalCount !== result.data.items.length
        )
          return {
            state: "indeterminate",
            reasonCode: "heyreach_draft_lookup_incomplete",
          };
        const candidates = result.data.items.filter(
          (item) =>
            item.name === specification.name &&
            item.linkedInUserListId === specification.listId &&
            item.campaignAccountIds.length === 1 &&
            item.campaignAccountIds[0] === specification.senderAccountId,
        );
        if (candidates.length !== 1)
          return {
            state: "indeterminate",
            reasonCode: "heyreach_draft_lookup_nonunique",
          };
        const candidate = candidates[0];
        if (!candidate)
          return {
            state: "indeterminate",
            reasonCode: "heyreach_draft_lookup_nonunique",
          };
        const inspected = await port.inspectDraft(
          { campaignId: candidate.id, specification },
          context,
        );
        return inspected.outcome === "matched"
          ? {
              state: "confirmed",
              externalId: candidate.id,
              observedAt: new Date(),
            }
          : {
              state: "indeterminate",
              reasonCode: "heyreach_draft_identity_unverified",
            };
      } catch {
        return {
          state: "indeterminate",
          reasonCode: "heyreach_draft_lookup_failed",
        };
      }
    },
    async createEmptyList(input, context) {
      const parsed = z
        .object({
          workspaceId: heyReachCampaignIdSchema,
          name: z.string().trim().min(1).max(50),
        })
        .strict()
        .safeParse(input);
      if (
        !parsed.success ||
        parsed.data.workspaceId !== configuredWorkspace.data
      )
        return invalid;
      return mutate(
        "list/CreateEmptyList",
        { name: parsed.data.name, type: "USER_LIST" },
        context,
        null,
        "list",
      );
    },
    async createDraft(specification, context) {
      if (!validSpec(specification)) return invalid;
      const preflight = await guardEmptyDraft(specification, null, context);
      if (preflight) return preflight;
      return mutate(
        "campaign/Create",
        {
          ...serializeHeyReachSettings(specification),
          linkedInAccountIds: [Number(specification.senderAccountId)],
          schedule: heyReachTorontoSchedule,
          sequence: serializeHeyReachStage(specification),
        },
        context,
        null,
        "campaign",
      );
    },
    async writeSequence(input, context) {
      if (!validateUpdate(input)) return invalid;
      const preflight = await guardEmptyDraft(
        input.specification,
        input.campaignId,
        context,
      );
      if (preflight) return preflight;
      return mutate(
        "campaign/UpdateSequence",
        {
          campaignId: Number(input.campaignId),
          sequence: serializeHeyReachStage(input.specification),
        },
        context,
        input.campaignId,
      );
    },
    async writeSettings(input, context) {
      if (!validateUpdate(input)) return invalid;
      const preflight = await guardEmptyDraft(
        input.specification,
        input.campaignId,
        context,
      );
      if (preflight) return preflight;
      return mutate(
        "campaign/UpdateSettings",
        {
          campaignId: Number(input.campaignId),
          ...serializeHeyReachSettings(input.specification),
        },
        context,
        input.campaignId,
      );
    },
    async writeSchedule(input, context) {
      if (!validateUpdate(input)) return invalid;
      const preflight = await guardEmptyDraft(
        input.specification,
        input.campaignId,
        context,
      );
      if (preflight) return preflight;
      return mutate(
        "campaign/UpdateSchedule",
        {
          campaignId: Number(input.campaignId),
          schedule: heyReachTorontoSchedule,
        },
        context,
        input.campaignId,
      );
    },
    async inspectDraft(input, context): Promise<HeyReachDraftInspection> {
      if (!validateUpdate(input))
        return { outcome: "unavailable", errorCode: "invalid_request" };
      const remaining = context.deadline.getTime() - Date.now();
      if (!Number.isFinite(remaining) || remaining <= 0)
        return { outcome: "unavailable", errorCode: "deadline_expired" };
      const signal = AbortSignal.timeout(Math.min(remaining, 30000));
      try {
        const campaignResponse = await request(
          `campaign/GetById?campaignId=${input.campaignId}`,
          signal,
        );
        if (!campaignResponse.ok)
          return {
            outcome: "unavailable",
            errorCode: "campaign_read_unavailable",
          };
        const campaign = campaignSchema.safeParse(
          await readJson(campaignResponse),
        );
        if (!campaign.success)
          return {
            outcome: "unavailable",
            errorCode: "campaign_response_invalid",
          };
        const actual = campaign.data,
          spec = input.specification;
        if (
          actual.id !== input.campaignId ||
          actual.name !== spec.name ||
          actual.linkedInUserListId !== spec.listId ||
          actual.campaignAccountIds.length !== 1 ||
          actual.campaignAccountIds[0] !== spec.senderAccountId
        )
          return { outcome: "mismatch", reason: "campaign_identity" };
        if (actual.status !== "DRAFT")
          return { outcome: "mismatch", reason: "campaign_not_draft" };
        if (actual.progressStats.totalUsers !== 0)
          return { outcome: "mismatch", reason: "campaign_not_empty" };
        const listResponse = await request(
          `list/GetById?listId=${spec.listId}`,
          signal,
        );
        if (!listResponse.ok)
          return { outcome: "unavailable", errorCode: "list_read_unavailable" };
        const list = listSchema.safeParse(await readJson(listResponse));
        if (!list.success)
          return { outcome: "unavailable", errorCode: "list_response_invalid" };
        if (
          list.data.id !== spec.listId ||
          list.data.totalItemsCount !== 0 ||
          list.data.campaignIds.some((id) => id !== input.campaignId)
        )
          return { outcome: "mismatch", reason: "campaign_not_empty" };
        const exclusions = spec.exclusions;
        if (
          input.part !== "sequence" &&
          input.part !== "schedule" &&
          (actual.excludeInOtherCampaigns !==
            exclusions.excludeContactedFromOtherCampaigns ||
            actual.excludeHasOtherAccConversations !==
              exclusions.excludeHasOtherAccConversations ||
            actual.excludeContactedFromSenderInOtherCampaign !==
              exclusions.excludeContactedFromSenderInOtherCampaign ||
            actual.excludeFromLeadBlacklist !== true ||
            actual.excludeFromCompanyBlacklist !== true ||
            (actual.excludeListId ?? null) !== exclusions.excludeListId)
        )
          return { outcome: "mismatch", reason: "settings" };
        if (input.part !== "settings" && input.part !== "schedule") {
          const sequenceResponse = await request(
            `campaign/GetCampaignSequence?campaignId=${input.campaignId}`,
            signal,
          );
          if (!sequenceResponse.ok)
            return {
              outcome: "unavailable",
              errorCode: "sequence_read_unavailable",
            };
          if (
            !matchesHeyReachSequence(
              await readJson(sequenceResponse),
              serializeHeyReachStage(spec),
            )
          )
            return { outcome: "mismatch", reason: "sequence" };
        }
        if (input.part === "settings" || input.part === "sequence")
          return {
            outcome: "matched",
            campaignId: input.campaignId,
            scheduleVerification: "unavailable",
          };
        if (actual.schedule === undefined || actual.schedule === null)
          return {
            outcome: "matched",
            campaignId: input.campaignId,
            scheduleVerification: "unavailable",
          };
        const schedule = scheduleSchema.safeParse(actual.schedule);
        if (
          !schedule.success ||
          JSON.stringify(schedule.data) !==
            JSON.stringify(heyReachTorontoSchedule)
        )
          return { outcome: "mismatch", reason: "schedule" };
        return {
          outcome: "matched",
          campaignId: input.campaignId,
          scheduleVerification: "verified",
        };
      } catch {
        return { outcome: "unavailable", errorCode: "draft_inspection_failed" };
      }
    },
  };
  return port;
}
