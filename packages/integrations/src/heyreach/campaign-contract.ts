import type { HeyReachDraftSpecification } from "@provena/application";
import { z } from "zod";

export const heyReachCampaignIdSchema = z
  .union([
    z.number().int().positive().safe(),
    z
      .string()
      .regex(/^[1-9][0-9]{0,15}$/u)
      .refine((value) => Number.isSafeInteger(Number(value))),
  ])
  .transform(String);
const canonicalIdSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,15}$/u)
  .refine((value) => Number.isSafeInteger(Number(value)));
export const heyReachDraftSpecificationSchema = z
  .object({
    workspaceId: canonicalIdSchema,
    name: z
      .string()
      .min(1)
      .max(50)
      .refine((value) => value.trim() === value),
    listId: canonicalIdSchema,
    senderAccountId: canonicalIdSchema,
    stage: z.enum(["invite", "message"]),
    externalReference: z.string().regex(/^[A-Za-z0-9_-]{1,100}$/u),
    providerText: z
      .string()
      .min(1)
      .max(8000)
      .refine((value) => value.trim().length > 0)
      .refine((value) => !/<\/?[a-z][^>]*>|<!--[\s\S]*?-->/iu.test(value))
      .refine((value) => !/[{}]/u.test(value.replaceAll("{FIRST_NAME}", ""))),
    exclusions: z
      .object({
        excludeContactedFromOtherCampaigns: z.boolean(),
        excludeHasOtherAccConversations: z.boolean(),
        excludeContactedFromSenderInOtherCampaign: z.boolean(),
        excludeFromLeadBlacklist: z.literal(true),
        excludeFromCompanyBlacklist: z.literal(true),
        excludeListId: canonicalIdSchema.nullable(),
      })
      .strict(),
  })
  .strict()
  .refine((value) => value.exclusions.excludeListId !== value.listId)
  .refine(
    (value) => value.stage !== "invite" || value.providerText.length <= 300,
  );

export const heyReachTorontoSchedule = Object.freeze({
  dailyStartTime: "09:00:00",
  dailyEndTime: "20:00:00",
  timeZoneId: "America/Toronto",
  enabledMonday: true,
  enabledTuesday: true,
  enabledWednesday: true,
  enabledThursday: true,
  enabledFriday: true,
  enabledSaturday: true,
  enabledSunday: true,
  startDate: null,
  endDate: null,
});

export type HeyReachSequenceNode = Readonly<{
  nodeType: "CHECK_IS_CONNECTION" | "CONNECTION_REQUEST" | "MESSAGE" | "END";
  actionDelay: number;
  actionDelayUnit: "HOUR" | "DAY";
  externalReference?: string | undefined;
  payload?:
    | Readonly<{
        messages: readonly string[];
        fallbackMessage: string;
        toBeWithdrawnAfterDays?: null | undefined;
      }>
    | undefined;
  conditionalNode?: HeyReachSequenceNode | undefined;
  unconditionalNode?: HeyReachSequenceNode | undefined;
}>;

function end(
  actionDelay: number,
  actionDelayUnit: "HOUR" | "DAY" = "HOUR",
): HeyReachSequenceNode {
  return { nodeType: "END", actionDelay, actionDelayUnit };
}

export function serializeHeyReachStage(
  specification: HeyReachDraftSpecification,
): HeyReachSequenceNode {
  const spec = heyReachDraftSpecificationSchema.parse(specification);
  if (spec.stage === "message")
    return {
      nodeType: "MESSAGE",
      actionDelay: 0,
      actionDelayUnit: "HOUR",
      externalReference: spec.externalReference,
      payload: {
        messages: [spec.providerText],
        fallbackMessage: spec.providerText,
      },
      unconditionalNode: end(3),
    };
  return {
    nodeType: "CHECK_IS_CONNECTION",
    actionDelay: 0,
    actionDelayUnit: "HOUR",
    externalReference: spec.externalReference,
    conditionalNode: end(0),
    unconditionalNode: {
      nodeType: "CONNECTION_REQUEST",
      actionDelay: 0,
      actionDelayUnit: "HOUR",
      payload: {
        messages: [spec.providerText],
        fallbackMessage: spec.providerText,
        toBeWithdrawnAfterDays: null,
      },
      conditionalNode: end(3),
      unconditionalNode: end(100, "DAY"),
    },
  };
}

export function serializeHeyReachSettings(spec: HeyReachDraftSpecification) {
  return {
    name: spec.name,
    linkedInUserListId: Number(spec.listId),
    ...spec.exclusions,
    excludeListId:
      spec.exclusions.excludeListId === null
        ? null
        : Number(spec.exclusions.excludeListId),
  };
}

export function matchesHeyReachSequence(
  actual: unknown,
  expected: HeyReachSequenceNode,
): boolean {
  const schema: z.ZodType<HeyReachSequenceNode> = z.lazy(() =>
    z.object({
      nodeType: z.enum([
        "CHECK_IS_CONNECTION",
        "CONNECTION_REQUEST",
        "MESSAGE",
        "END",
      ]),
      actionDelay: z.number().int(),
      actionDelayUnit: z.enum(["HOUR", "DAY"]),
      externalReference: z
        .string()
        .nullish()
        .transform((value) => value ?? undefined),
      payload: z
        .object({
          messages: z.array(z.string()),
          fallbackMessage: z.string(),
          toBeWithdrawnAfterDays: z.null().optional(),
        })
        .nullish()
        .transform((value) => value ?? undefined),
      conditionalNode: schema
        .nullish()
        .transform((value) => value ?? undefined),
      unconditionalNode: schema
        .nullish()
        .transform((value) => value ?? undefined),
    }),
  );
  const parsed = schema.safeParse(actual);
  if (!parsed.success) return false;
  return JSON.stringify(parsed.data) === JSON.stringify(schema.parse(expected));
}
