import "server-only";
import type {
  HeyReachDeliveryPort,
  HeyReachDeliveryTarget,
  HeyReachDeliveryFailure,
  HeyReachDeliveryMutationResult,
  HeyReachCampaignObservation,
  HeyReachSequenceObservation,
  HeyReachListLeadObservation,
  HeyReachCampaignLeadPage,
  ProviderCallContext,
} from "@provena/application";
import { z } from "zod";
import {
  callProviderWithDeadline,
  classifyProviderHttpStatus,
} from "../outreach/execution.ts";
import {
  heyReachCampaignIdSchema,
  heyReachTorontoSchedule,
  matchesHeyReachSequence,
  serializeHeyReachStage,
} from "./campaign-contract.ts";
import {
  deliveryId,
  deliveryMemberId,
  deliveryTarget,
  deliveryLead,
  deliveryStop,
  deliveryPage,
  deliveryProfile,
  isTextOnlySequence,
} from "./delivery-contract.ts";

const count = z.number().int().nonnegative().safe();
const counts = z
  .object({
    addedLeadsCount: count.max(1),
    updatedLeadsCount: count.max(1),
    failedLeadsCount: count.max(1),
  })
  // One lead is sent; HeyReach answers 0/0/0 when it skips that lead.
  .refine(
    (v) => v.addedLeadsCount + v.updatedLeadsCount + v.failedLeadsCount <= 1,
  );
const campaignSchema = z.object({
  id: heyReachCampaignIdSchema,
  name: z.string(),
  linkedInUserListId: heyReachCampaignIdSchema,
  campaignAccountIds: z.array(heyReachCampaignIdSchema),
  status: z.enum(["DRAFT", "SCHEDULED", "IN_PROGRESS", "PAUSED", "FINISHED"]),
  excludeInOtherCampaigns: z.boolean(),
  excludeHasOtherAccConversations: z.boolean(),
  excludeContactedFromSenderInOtherCampaign: z.boolean(),
  excludeFromLeadBlacklist: z.boolean().optional(),
  excludeFromCompanyBlacklist: z.boolean().optional(),
  excludeListId: heyReachCampaignIdSchema.nullable().optional(),
  schedule: z.unknown().optional(),
});
const schedule = z.object({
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
const leadSchema = z.object({
  id: heyReachCampaignIdSchema,
  linkedInUserProfile: z.object({
    linkedin_id: deliveryMemberId,
    profileUrl: z.string().max(2048),
  }),
  linkedInSenderId: heyReachCampaignIdSchema,
  leadCampaignStatus: z.enum([
    "Pending",
    "InSequence",
    "Finished",
    "Paused",
    "Failed",
  ]),
  leadConnectionStatus: z.enum([
    "None",
    "ConnectionSent",
    "ConnectionAccepted",
  ]),
  leadMessageStatus: z.enum(["None", "MessageSent", "MessageReply"]),
  lastActionTime: z.iso.datetime({ offset: true }).nullable(),
});
const pageSchema = z.object({
  totalCount: count,
  items: z.array(leadSchema).max(100),
});
const listCount = z.union([
  count,
  z
    .string()
    .regex(/^(0|[1-9][0-9]*)$/u)
    .transform(Number)
    .refine(Number.isSafeInteger),
]);
const listSchema = z.object({
  totalCount: listCount,
  items: z
    .array(
      z.object({
        profileUrl: z.string().max(2048),
        firstName: z.string().max(8000),
      }),
    )
    .max(2),
});
const invalid: HeyReachDeliveryMutationResult = Object.freeze({
  outcome: "rejected",
  errorCode: "heyreach_delivery_input_invalid",
  kind: "invalid_request",
  retryable: false,
});
const unconfigured: HeyReachDeliveryMutationResult = Object.freeze({
  outcome: "rejected",
  errorCode: "heyreach_delivery_configuration_unavailable",
  kind: "permanent",
  retryable: false,
});
const unavailable = (errorCode: HeyReachDeliveryFailure) => ({
  outcome: "unavailable" as const,
  errorCode,
});

class DeliveryBodyError extends Error {
  constructor(readonly code: "response_invalid" | "response_too_large") {
    super(code);
  }
}
async function boundedText(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  let total = 0;
  const chunks: Uint8Array[] = [];
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > 262144) throw new DeliveryBodyError("response_too_large");
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new DeliveryBodyError("response_invalid");
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new DeliveryBodyError("response_invalid");
  }
}
function rejected(
  status: number,
): Exclude<HeyReachDeliveryMutationResult, { outcome: "acknowledged" }> {
  if (status < 400 || status >= 500 || status === 408 || status === 425)
    return {
      outcome: "ambiguous",
      reasonCode: "heyreach_delivery_response_uncertain",
    };
  const details = classifyProviderHttpStatus(status);
  return {
    outcome: "rejected",
    errorCode: "heyreach_delivery_request_rejected",
    kind: details.kind,
    retryable: details.retryable,
  };
}
function readFailure(status: number): HeyReachDeliveryFailure {
  if (status === 401 || status === 403) return "unauthorized";
  if (status === 404) return "not_found";
  if (status === 429) return "rate_limited";
  return "http_rejected";
}

export const unavailableHeyReachDelivery: HeyReachDeliveryPort =
  Object.freeze<HeyReachDeliveryPort>({
    addLead: async () => unconfigured,
    startCampaign: async () => unconfigured,
    pauseCampaign: async () => unconfigured,
    stopLead: async () => unconfigured,
    readCampaign: async () => unavailable("configuration_unavailable"),
    readSequence: async () => unavailable("configuration_unavailable"),
    readListLead: async () => unavailable("configuration_unavailable"),
    readCampaignLeadPage: async () => unavailable("configuration_unavailable"),
  });

/** Uncomposed foundation: creating this adapter grants no live delivery authority.
 * The configured key/workspace binding must come from trusted composition. */
export function createHeyReachDelivery(
  options: Readonly<{
    apiKey: string;
    workspaceId: string;
    fetchApi: typeof fetch;
  }>,
): HeyReachDeliveryPort {
  const { apiKey, workspaceId, fetchApi } = options;
  if (!apiKey.trim() || !deliveryId.safeParse(workspaceId).success)
    return unavailableHeyReachDelivery;
  function snapshotTarget(input: HeyReachDeliveryTarget) {
    const result = deliveryTarget.safeParse(input);
    return result.success &&
      result.data.specification.workspaceId === workspaceId
      ? result.data
      : null;
  }
  function request(
    path: string,
    method: "GET" | "POST",
    signal: AbortSignal,
    body?: unknown,
  ) {
    return fetchApi(`https://api.heyreach.io/api/public/${path}`, {
      method,
      headers: {
        "X-API-KEY": apiKey,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal,
      cache: "no-store",
      redirect: "error",
    });
  }
  function signal(context: ProviderCallContext) {
    const remaining = context.deadline.getTime() - Date.now();
    return Number.isFinite(remaining) && remaining > 0
      ? AbortSignal.timeout(Math.min(remaining, 20_000))
      : null;
  }
  async function read(
    path: string,
    context: ProviderCallContext,
    body?: unknown,
  ): Promise<
    | Readonly<{ outcome: "read"; value: unknown }>
    | ReturnType<typeof unavailable>
  > {
    const abort = signal(context);
    if (!abort) return unavailable("deadline_expired");
    try {
      const response = await request(
        path,
        body === undefined ? "GET" : "POST",
        abort,
        body,
      );
      if (response.status !== 200) {
        await response.body?.cancel().catch(() => undefined);
        return unavailable(readFailure(response.status));
      }
      return { outcome: "read", value: json(await boundedText(response)) };
    } catch (error) {
      return unavailable(
        abort.aborted
          ? "deadline_expired"
          : error instanceof DeliveryBodyError
            ? error.code
            : "read_failed",
      );
    }
  }
  async function mutate(
    input: HeyReachDeliveryTarget,
    path: string,
    context: ProviderCallContext,
    body?: unknown,
    operation: "import" | "control" | "pause" = "control",
  ): Promise<HeyReachDeliveryMutationResult> {
    if (!Number.isFinite(context.deadline.getTime())) return invalid;
    const remaining = context.deadline.getTime() - Date.now();
    if (remaining <= 0)
      return {
        outcome: "rejected",
        errorCode: "heyreach_delivery_deadline_expired_before_call",
        kind: "transient",
        retryable: true,
      };
    const boundedContext = {
      ...context,
      deadline: new Date(
        Math.min(context.deadline.getTime(), Date.now() + 20_000),
      ),
    };
    let acknowledgment: HeyReachDeliveryMutationResult | null = null;
    const result = await callProviderWithDeadline(
      boundedContext,
      async (abort) => {
        const response = await request(path, "POST", abort, body);
        if (
          !response.ok ||
          (response.status !== 200 && response.status !== 204)
        ) {
          await response.body?.cancel().catch(() => undefined);
          return rejected(response.status);
        }
        const text = await boundedText(response);
        let importCounts = null;
        if (operation === "import") {
          if (response.status !== 200)
            return {
              outcome: "ambiguous" as const,
              reasonCode: "heyreach_import_response_invalid",
            };
          const parsed = counts.safeParse(json(text));
          if (!parsed.success)
            return {
              outcome: "ambiguous" as const,
              reasonCode: "heyreach_import_response_invalid",
            };
          importCounts = {
            added: parsed.data.addedLeadsCount,
            updated: parsed.data.updatedLeadsCount,
            failed: parsed.data.failedLeadsCount,
          };
          // A list import that neither added nor updated the one lead left
          // the list unchanged: HeyReach skipped it (for example a lead held
          // by another campaign) and nothing can reach LinkedIn from it.
          if (importCounts.added === 0 && importCounts.updated === 0)
            return {
              outcome: "rejected" as const,
              errorCode: "heyreach_import_not_added",
              kind: "permanent" as const,
              retryable: false,
            };
        } else if (text.trim() !== "" && text.trim() !== "null") {
          // HeyReach documents a JSON null body for successful control calls
          // such as StopLeadInCampaign; any other body is unproven.
          const paused =
            operation === "pause"
              ? z
                  .object({
                    totalCount: listCount,
                    items: z
                      .array(z.object({ id: heyReachCampaignIdSchema }))
                      .max(1000),
                  })
                  .safeParse(json(text))
              : null;
          if (!paused?.success)
            return {
              outcome: "ambiguous" as const,
              reasonCode: "heyreach_control_response_invalid",
            };
        }
        acknowledgment = {
          outcome: "acknowledged",
          campaignId: input.campaignId,
          importCounts,
          contactProof: false,
          cancellationProof: false,
        };
        return { outcome: "accepted" as const, externalId: input.campaignId };
      },
      (value) => value,
    );
    return result.outcome === "accepted" && acknowledgment !== null
      ? acknowledgment
      : result.outcome === "accepted"
        ? {
            outcome: "ambiguous",
            reasonCode: "heyreach_delivery_receipt_missing",
          }
        : result;
  }
  return {
    async addLead(input, context) {
      const frozen = deliveryLead.safeParse(input);
      if (
        !frozen.success ||
        frozen.data.specification.workspaceId !== workspaceId
      )
        return invalid;
      input = frozen.data;
      // HeyReach refuses AddLeadsToCampaignV2 on a DRAFT campaign ("You
      // cannot add new leads to a draft campaign", PRO-609 P04). A lead added
      // to the draft's own list is enrolled with the fixed sender when the
      // campaign starts, so the import targets the list.
      return mutate(
        input,
        "list/AddLeadsToListV2",
        context,
        {
          listId: Number(input.specification.listId),
          leads: [
            {
              firstName: input.firstName,
              lastName: input.lastName,
              location: "",
              summary: "",
              companyName: "",
              position: "",
              about: "",
              emailAddress: "",
              customUserFields: [],
              profileUrl: input.profileUrl,
            },
          ],
        },
        "import",
      );
    },
    async startCampaign(input, context) {
      const frozen = snapshotTarget(input);
      return frozen
        ? mutate(
            frozen,
            `campaign/StartCampaign?campaignId=${frozen.campaignId}`,
            context,
          )
        : invalid;
    },
    async pauseCampaign(input, context) {
      const frozen = snapshotTarget(input);
      return frozen
        ? mutate(
            frozen,
            `campaign/Pause?campaignId=${frozen.campaignId}`,
            context,
            undefined,
            "pause",
          )
        : invalid;
    },
    async stopLead(input, context) {
      const frozen = deliveryStop.safeParse(input);
      if (
        !frozen.success ||
        frozen.data.specification.workspaceId !== workspaceId
      )
        return invalid;
      input = frozen.data;
      return mutate(input, "campaign/StopLeadInCampaign", context, {
        campaignId: Number(input.campaignId),
        leadMemberId: input.memberId,
        leadUrl: input.profileUrl,
      });
    },
    async readCampaign(input, context): Promise<HeyReachCampaignObservation> {
      const frozen = snapshotTarget(input);
      if (!frozen) return unavailable("invalid_request");
      input = frozen;
      const result = await read(
        `campaign/GetById?campaignId=${input.campaignId}`,
        context,
      );
      if (result.outcome !== "read") return result;
      const parsed = campaignSchema.safeParse(result.value);
      if (!parsed.success) return unavailable("response_invalid");
      const value = parsed.data,
        spec = input.specification;
      if (
        value.id !== input.campaignId ||
        value.name !== spec.name ||
        value.linkedInUserListId !== spec.listId ||
        value.campaignAccountIds.length !== 1 ||
        value.campaignAccountIds[0] !== spec.senderAccountId
      )
        return unavailable("scope_mismatch");
      const settingsAvailable =
        value.excludeFromLeadBlacklist !== undefined &&
        value.excludeFromCompanyBlacklist !== undefined &&
        value.excludeListId !== undefined;
      const expected = spec.exclusions;
      const settingsMatch =
        value.excludeInOtherCampaigns ===
          expected.excludeContactedFromOtherCampaigns &&
        value.excludeHasOtherAccConversations ===
          expected.excludeHasOtherAccConversations &&
        value.excludeContactedFromSenderInOtherCampaign ===
          expected.excludeContactedFromSenderInOtherCampaign &&
        value.excludeFromLeadBlacklist === true &&
        value.excludeFromCompanyBlacklist === true &&
        value.excludeListId === expected.excludeListId;
      const calendar = schedule.safeParse(value.schedule);
      return {
        outcome: "observed",
        campaignId: value.id,
        status: value.status,
        settingsVerification: !settingsAvailable
          ? "unavailable"
          : settingsMatch
            ? "matched"
            : "mismatch",
        scheduleVerification:
          value.schedule === undefined
            ? "unavailable"
            : calendar.success &&
                JSON.stringify(calendar.data) ===
                  JSON.stringify(heyReachTorontoSchedule)
              ? "matched"
              : "mismatch",
        contactProof: false,
        cancellationProof: false,
      };
    },
    async readSequence(input, context): Promise<HeyReachSequenceObservation> {
      const frozen = snapshotTarget(input);
      if (!frozen) return unavailable("invalid_request");
      input = frozen;
      const result = await read(
        `campaign/GetCampaignSequence?campaignId=${input.campaignId}`,
        context,
      );
      if (result.outcome !== "read") return result;
      return {
        outcome: "observed",
        campaignId: input.campaignId,
        sequenceVerification:
          isTextOnlySequence(result.value) &&
          matchesHeyReachSequence(
            result.value,
            serializeHeyReachStage(input.specification),
          )
            ? "matched"
            : "mismatch",
      };
    },
    async readListLead(input, context): Promise<HeyReachListLeadObservation> {
      const frozen = deliveryLead.safeParse(input);
      if (
        !frozen.success ||
        frozen.data.specification.workspaceId !== workspaceId
      )
        return unavailable("invalid_request");
      input = frozen.data;
      const result = await read("list/GetLeadsFromList", context, {
        listId: Number(input.specification.listId),
        offset: 0,
        limit: 2,
        leadProfileUrl: input.profileUrl,
      });
      if (result.outcome !== "read") return result;
      const parsed = listSchema.safeParse(result.value);
      if (!parsed.success) return unavailable("response_invalid");
      if (parsed.data.totalCount < parsed.data.items.length)
        return unavailable("pagination_inconsistent");
      if (
        parsed.data.items.some(
          (row) => deliveryProfile(row.profileUrl) !== input.profileUrl,
        ) ||
        parsed.data.items.length > 1 ||
        parsed.data.totalCount > 1
      )
        return unavailable("scope_mismatch");
      const row = parsed.data.items[0];
      return {
        outcome: "observed",
        matchingLeads: row ? 1 : 0,
        firstNameVerification: !row
          ? "unavailable"
          : row.firstName === input.firstName
            ? "matched"
            : "mismatch",
        absenceProof: false,
      };
    },
    async readCampaignLeadPage(
      input,
      context,
    ): Promise<HeyReachCampaignLeadPage> {
      const frozen = deliveryPage.safeParse(input);
      if (
        !frozen.success ||
        frozen.data.specification.workspaceId !== workspaceId
      )
        return unavailable("invalid_request");
      input = frozen.data;
      const result = await read("campaign/GetLeadsFromCampaign", context, {
        campaignId: Number(input.campaignId),
        offset: input.offset,
        limit: input.limit,
        timeFilter: "Everywhere",
      });
      if (result.outcome !== "read") return result;
      const parsed = pageSchema.safeParse(result.value);
      if (!parsed.success) return unavailable("response_invalid");
      const page = parsed.data;
      if (
        page.items.length > input.limit ||
        page.totalCount < page.items.length ||
        new Set(page.items.map((row) => row.id)).size !== page.items.length
      )
        return unavailable("pagination_inconsistent");
      if (
        page.items.some(
          (row) => deliveryProfile(row.linkedInUserProfile.profileUrl) === null,
        )
      )
        return unavailable("response_invalid");
      const matches = page.items.filter(
        (row) =>
          deliveryProfile(row.linkedInUserProfile.profileUrl) ===
          input.profileUrl,
      );
      if (
        matches.length > 1 ||
        page.items.some(
          (row) => row.linkedInSenderId !== input.specification.senderAccountId,
        )
      )
        return unavailable("scope_mismatch");
      return {
        outcome: "observed",
        matches: matches.map((row) => ({
          campaignLeadId: row.id,
          memberId: row.linkedInUserProfile.linkedin_id,
          senderAccountId: row.linkedInSenderId,
          profileUrl: input.profileUrl,
          campaignStatus: row.leadCampaignStatus,
          connectionStatus: row.leadConnectionStatus,
          messageStatus: row.leadMessageStatus,
          lastActionAt: row.lastActionTime,
        })),
        reportedTotalCount: page.totalCount,
        nextOffset:
          page.items.length === input.limit &&
          input.offset + page.items.length < page.totalCount
            ? input.offset + page.items.length
            : null,
        absenceProof: false,
        pendingCoverage: "incomplete_by_provider_contract",
      };
    },
  };
}
