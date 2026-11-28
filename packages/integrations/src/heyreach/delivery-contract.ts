import { normalizeSuppressionLinkedInUrl } from "@provena/domain";
import { z } from "zod";
import { heyReachDraftSpecificationSchema } from "./campaign-contract.ts";

export const deliveryId = z
  .string()
  .regex(/^[1-9][0-9]{0,15}$/u)
  .refine((v) => Number.isSafeInteger(Number(v)));
export function deliveryProfile(value: string): string | null {
  const result = normalizeSuppressionLinkedInUrl(value);
  return result.ok ? `https://www.${result.value.normalizedValue}/` : null;
}
const profile = z
  .string()
  .max(2048)
  .refine((value) => deliveryProfile(value) === value);
const plainName = z
  .string()
  .max(8000)
  .refine(
    (value) =>
      !/[\u0000-\u001f\u007f{}<>]/u.test(value) && value.trim() === value,
  );
export const deliveryTarget = z
  .object({
    campaignId: deliveryId,
    specification: heyReachDraftSpecificationSchema,
  })
  .strict();
export const deliveryLead = deliveryTarget
  .extend({
    profileUrl: profile,
    firstName: plainName,
    lastName: plainName.refine((value) => value.length > 0),
  })
  .refine(
    (value) =>
      !value.specification.providerText.includes("{FIRST_NAME}") ||
      value.firstName.length > 0,
  )
  .refine(
    (value) =>
      value.specification.providerText.replaceAll(
        "{FIRST_NAME}",
        () => value.firstName,
      ).length <= (value.specification.stage === "invite" ? 300 : 8000),
  );
export const deliveryMemberId = z
  .string()
  .min(1)
  .max(4096)
  .refine((v) => v.trim() === v && !/[\u0000-\u001f\u007f]/u.test(v));
export const deliveryStop = deliveryTarget.extend({
  profileUrl: profile,
  memberId: deliveryMemberId,
});
export const deliveryPage = deliveryTarget.extend({
  profileUrl: profile,
  offset: z.number().int().min(0).max(1_000_000),
  limit: z.number().int().min(1).max(100),
});

/** Reject unknown node/payload fields so text-only readback cannot silently
 * discard a provider voice version or an extra contact-enabling branch. */
export function isTextOnlySequence(value: unknown): boolean {
  // Bound the recursive schema to small text graphs before parsing hostile JSON.
  const pending: { value: unknown; depth: number }[] = [{ value, depth: 0 }];
  let visited = 0;
  while (pending.length > 0) {
    const current = pending.pop();
    if (!current || ++visited > 32 || current.depth > 16) return false;
    const candidate = current.value;
    if (
      candidate === null ||
      typeof candidate !== "object" ||
      Array.isArray(candidate)
    )
      return false;
    if ("conditionalNode" in candidate && candidate.conditionalNode != null)
      pending.push({
        value: candidate.conditionalNode,
        depth: current.depth + 1,
      });
    if ("unconditionalNode" in candidate && candidate.unconditionalNode != null)
      pending.push({
        value: candidate.unconditionalNode,
        depth: current.depth + 1,
      });
  }
  const node: z.ZodType = z.lazy(() =>
    z
      .object({
        nodeType: z.enum([
          "CHECK_IS_CONNECTION",
          "CONNECTION_REQUEST",
          "MESSAGE",
          "END",
        ]),
        actionDelay: z.number().int(),
        actionDelayUnit: z.enum(["HOUR", "DAY"]),
        externalReference: z.string().nullish(),
        payload: z
          .object({
            messages: z.array(z.string()),
            fallbackMessage: z.string(),
            toBeWithdrawnAfterDays: z.null().optional(),
          })
          .strict()
          .nullish(),
        conditionalNode: node.nullish(),
        unconditionalNode: node.nullish(),
      })
      .strict(),
  );
  return node.safeParse(value).success;
}
