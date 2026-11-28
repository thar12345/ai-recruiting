import { z } from "zod";

import {
  epochMsSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const contactChannels = ["email", "phone", "linkedin", "x"] as const;

export const contactStatuses = [
  "verified",
  "found",
  "risky",
  "notFound",
  "pending",
] as const;

const channelSchema = z.enum(contactChannels);

/**
 * A row of a person who may be contacted. A looked-up value is only possible
 * for the three statuses that found one, so the type cannot say "verified"
 * without a value, or "pending" with one.
 */
const visibleRowSchema = z.discriminatedUnion("status", [
  z.object({ channel: channelSchema, status: z.literal("pending") }),
  z.object({
    channel: channelSchema,
    status: z.literal("notFound"),
    checkedAt: epochMsSchema,
  }),
  z.object({
    channel: channelSchema,
    status: z.enum(["verified", "found", "risky"]),
    value: textSchema,
    checkedAt: epochMsSchema,
  }),
]);

/**
 * A row of a person on the do-not-contact list. It has no `value` key, and the
 * object schema strips any that a stored payload carries, so a suppressed
 * person's details never reach the renderer.
 */
const hiddenRowSchema = z.object({
  channel: channelSchema,
  status: z.enum(contactStatuses),
  checkedAt: epochMsSchema.nullable(),
});

const personFields = { name: textSchema, headline: textSchema };

export const contactDetailsSchema = z
  .discriminatedUnion("doNotContact", [
    z.object({
      ...personFields,
      doNotContact: z.literal(false),
      rows: z.array(visibleRowSchema).min(1).max(contactChannels.length),
      /** The proposal behind "Enrich now". Without it the button is absent. */
      enrichProposalId: textSchema.optional(),
    }),
    z.object({
      ...personFields,
      doNotContact: z.literal(true),
      /** When the person asked to be removed. */
      listedSince: epochMsSchema,
      rows: z.array(hiddenRowSchema).min(1).max(contactChannels.length),
    }),
  ])
  .superRefine((data, context) => {
    const channels = data.rows.map(({ channel }) => channel);

    if (new Set(channels).size !== channels.length) {
      context.addIssue({
        code: "custom",
        message: "Each channel appears once.",
        path: ["rows"],
      });
    }
  });

export type ContactDetailsData = z.infer<typeof contactDetailsSchema>;
export type ContactDetailsStatus = (typeof contactStatuses)[number];
export type ContactChannel = (typeof contactChannels)[number];

export const contactDetailsSkeleton: V2ChatSkeletonShape = "list";
