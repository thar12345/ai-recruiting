import { z } from "zod";

import {
  epochMsSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const interviewTimeZones = [
  "Europe/Berlin",
  "Europe/London",
  "America/New_York",
] as const;

/**
 * A booking link opens a new tab, so only an https link on the reserved
 * `.example` host is accepted: a payload can never send a person off-site.
 */
const bookingUrlSchema = z.string().refine((value) => {
  if (!URL.canParse(value)) return false;

  const url = new URL(value);

  return url.protocol === "https:" && url.hostname.endsWith(".example");
});

const interviewBase = {
  candidateName: textSchema,
  roleId: roleIdSchema,
  bookingUrl: bookingUrlSchema,
};

export const interviewSchema = z
  .discriminatedUnion("status", [
    z.object({
      ...interviewBase,
      status: z.literal("booked"),
      startsAt: epochMsSchema,
      endsAt: epochMsSchema,
      timeZone: z.enum(interviewTimeZones),
      interviewer: z.object({ name: textSchema, title: textSchema }),
    }),
    z.object({
      ...interviewBase,
      status: z.literal("waiting"),
      linkSentAt: epochMsSchema,
      note: textSchema,
      reminderProposalId: textSchema,
    }),
  ])
  .refine((data) => data.status !== "booked" || data.endsAt > data.startsAt);

export type InterviewData = z.infer<typeof interviewSchema>;

export const interviewSkeleton: V2ChatSkeletonShape = "card";
