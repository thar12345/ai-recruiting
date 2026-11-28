import { z } from "zod";

import {
  epochMsSchema,
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const messageSchema = z.discriminatedUnion("sender", [
  z.object({
    sender: z.literal("us"),
    body: textSchema,
    sentAt: epochMsSchema,
    step: z.number().int().min(1),
    source: z.enum(["approvedTemplate", "ai"]),
  }),
  z.object({
    sender: z.literal("candidate"),
    body: textSchema,
    sentAt: epochMsSchema,
  }),
  z.object({
    sender: z.literal("ai"),
    body: textSchema,
    sentAt: epochMsSchema,
  }),
]);

const outcomeSchema = z.discriminatedUnion("status", [
  z.object({
    status: z.literal("held"),
    reason: textSchema,
    missingTopics: z.array(textSchema).min(1),
  }),
  z.object({
    status: z.literal("answered"),
    usedItems: z
      .array(z.object({ brain: z.enum(["role", "company"]), item: textSchema }))
      .min(1),
  }),
  z.object({ status: z.literal("suppressed") }),
]);

export const emailThreadSchema = z.object({
  candidateName: textSchema,
  roleId: roleIdSchema,
  label: z.enum(["interested", "question", "other"]),
  messages: z.array(messageSchema).min(1),
  outcome: outcomeSchema,
  /** "Now" for Today and Yesterday, so a stored thread renders the same way. */
  asOf: epochMsSchema,
});

export type EmailThreadData = z.infer<typeof emailThreadSchema>;
export type EmailThreadMessage = EmailThreadData["messages"][number];
export type EmailThreadOutcome = EmailThreadData["outcome"];

export const emailThreadSkeleton: V2ChatSkeletonShape = "card";
