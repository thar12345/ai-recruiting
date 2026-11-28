import { z } from "zod";

import {
  textSchema,
  v2ChatTargetSchema,
  type V2ChatTarget,
} from "./shared-schemas";

/** The most follow-up suggestions a message offers. */
export const v2ChatMaxFollowUps = 3;

/**
 * A part as stored with a message: the kind and its payload, not yet checked.
 * Stored messages are rendered through the registry, which validates them.
 */
export type V2ChatStoredPart = Readonly<{ kind: string; data: unknown }>;

export type V2ChatAssistantMessage = Readonly<{
  /** What the answer was based on, shown as chips above the text. */
  checked: readonly string[];
  text: string;
  parts: readonly V2ChatStoredPart[];
  /** A closing paragraph after the parts. */
  note?: string | undefined;
  openIn: readonly V2ChatTarget[];
  followUps: readonly string[];
}>;

export const v2ChatAssistantMessageSchema: z.ZodType<V2ChatAssistantMessage> =
  z.object({
    checked: z.array(textSchema),
    text: z.string(),
    parts: z.array(z.object({ kind: z.string(), data: z.unknown() })),
    note: z.string().optional(),
    openIn: z.array(v2ChatTargetSchema),
    followUps: z.array(textSchema).max(v2ChatMaxFollowUps),
  });
