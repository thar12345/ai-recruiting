import {
  normalizeInboxLocalPart,
  normalizeSendingDomainName,
  normalizeSendingForwardingDomain,
  isSendingForwardingDomainSelfReference,
} from "@provena/domain";
import { z } from "zod";

/**
 * The request and response of the workflows app's internal sending-orders
 * route: the one way the web app learns whether a sending domain is free and
 * whether a whole order would be valid, without holding the provider key.
 *
 * The response carries no price. The provider quotes one on every simulation,
 * and the only guarantee that a quote never reaches the web app is that this
 * schema has nowhere to put it: every object is strict, and the route parses
 * its own response against this schema before sending it.
 */

const maximumPersonNameLength = 120;
const maximumMailboxesPerOrder = 5;
const maximumSuggestions = 5;
const suggestedTopLevelDomains = new Set(["com", "org"]);

const sendingDomainNameSchema = z
  .string()
  .max(253)
  .transform((value, context) => {
    const normalized = normalizeSendingDomainName(value);
    if (!normalized.ok) {
      context.addIssue({ code: "custom", message: "invalid_sending_domain" });
      return z.NEVER;
    }
    return normalized.value;
  });

const inboxLocalPartSchema = z
  .string()
  .max(64)
  .transform((value, context) => {
    const normalized = normalizeInboxLocalPart(value);
    if (!normalized.ok) {
      context.addIssue({ code: "custom", message: "invalid_inbox_local_part" });
      return z.NEVER;
    }
    return normalized.value;
  });

const forwardingDomainSchema = z
  .string()
  .max(2_048)
  .transform((value, context) => {
    const normalized = normalizeSendingForwardingDomain(value);
    if (normalized === null) {
      context.addIssue({
        code: "custom",
        message: "invalid_forwarding_domain",
      });
      return z.NEVER;
    }
    return normalized;
  });

const personNameSchema = z.string().trim().min(1).max(maximumPersonNameLength);

export const sendingOrderMailboxProducts = ["airmail", "google"] as const;

export const sendingOrderRequestSchema = z.discriminatedUnion("mode", [
  z.strictObject({
    domainName: sendingDomainNameSchema,
    mode: z.literal("domain"),
  }),
  z.strictObject({
    domainName: sendingDomainNameSchema,
    mode: z.literal("suggestions"),
  }),
  z
    .strictObject({
      domainName: sendingDomainNameSchema,
      forwardingDomain: forwardingDomainSchema,
      mailboxes: z
        .array(
          z.strictObject({
            firstName: personNameSchema,
            lastName: personNameSchema,
            localPart: inboxLocalPartSchema,
          }),
        )
        .min(1)
        .max(maximumMailboxesPerOrder),
      mode: z.literal("simulate"),
      product: z.enum(sendingOrderMailboxProducts),
    })
    .refine(
      (request) =>
        !isSendingForwardingDomainSelfReference(
          request.forwardingDomain,
          request.domainName,
        ),
      {
        message: "self_forwarding_domain",
        path: ["forwardingDomain"],
      },
    ),
]);

export type SendingOrderRequest = z.output<typeof sendingOrderRequestSchema>;

/**
 * A suggestion the dialog may offer in place of a taken domain. Only `.com`
 * and `.org` are offered because the sending model treats other registries as
 * a deliverability risk, and the route trims the provider's list to this rule.
 */
function isSuggestedDomain(value: string): boolean {
  const normalized = normalizeSendingDomainName(value);
  if (!normalized.ok || normalized.value !== value) {
    return false;
  }
  const topLevelDomain = value.slice(value.lastIndexOf(".") + 1);
  return suggestedTopLevelDomains.has(topLevelDomain);
}

const suggestedDomainSchema = z
  .string()
  .max(253)
  .refine(isSuggestedDomain, { message: "not_a_suggested_domain" });

/**
 * Mirrors the application port's `OrderRejection` without
 * `provider_unavailable`, which the route reports as `unverified` instead.
 */
export const sendingOrderInvalidReasons = [
  "domain_invalid",
  "domain_restricted",
  "domain_unavailable",
  "mailbox_invalid",
  "payment_failed",
  "unsupported",
] as const;

/** Mirrors the application port's `MailboxRejection`. */
export const sendingOrderMailboxReasons = [
  "first_name_required",
  "last_name_required",
  "other",
  "prefix_invalid",
] as const;

export const sendingOrderUnverifiedReasons = [
  "not_configured",
  "provider_unavailable",
  "rate_limited",
] as const;

export const sendingOrderResponseSchema = z.discriminatedUnion("outcome", [
  z.strictObject({ outcome: z.literal("available") }),
  z.strictObject({
    outcome: z.literal("taken"),
    suggestions: z.array(suggestedDomainSchema).max(maximumSuggestions),
  }),
  z.strictObject({ outcome: z.literal("restricted") }),
  z.strictObject({
    outcome: z.literal("suggestions"),
    suggestions: z.array(suggestedDomainSchema).max(maximumSuggestions),
  }),
  z.strictObject({ outcome: z.literal("valid") }),
  z.strictObject({
    mailboxReasons: z.array(
      z.strictObject({
        localPart: z.string().max(64),
        reason: z.enum(sendingOrderMailboxReasons),
      }),
    ),
    outcome: z.literal("invalid"),
    reason: z.enum(sendingOrderInvalidReasons),
  }),
  z.strictObject({
    outcome: z.literal("unverified"),
    reason: z.enum(sendingOrderUnverifiedReasons),
  }),
]);

export type SendingOrderResponse = z.output<typeof sendingOrderResponseSchema>;

export type SendingOrderOutcome = SendingOrderResponse["outcome"];

export function selectSuggestedDomains(
  candidates: readonly string[],
): string[] {
  return candidates.filter(isSuggestedDomain).slice(0, maximumSuggestions);
}
