import { z } from "zod";

import {
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

const actionSchema = z.strictObject({ target: v2ChatTargetSchema });

const baseFields = { title: textSchema, text: textSchema };

/**
 * One variant per tone. Each is strict, so a payload that mixes tones (a
 * retry on a warning, an action on an error) fails validation and renders as
 * unsupported rather than showing a control the tone does not have.
 */
export const noticeSchema = z.discriminatedUnion("tone", [
  z.strictObject({
    tone: z.literal("error"),
    ...baseFields,
    retry: z.strictObject({ prompt: textSchema }).optional(),
  }),
  z.strictObject({
    tone: z.literal("warning"),
    ...baseFields,
    action: actionSchema.optional(),
  }),
  z.strictObject({
    tone: z.literal("info"),
    ...baseFields,
    action: actionSchema.optional(),
  }),
  z.strictObject({
    tone: z.literal("unavailable"),
    ...baseFields,
    action: actionSchema,
  }),
]);

export type NoticeData = z.infer<typeof noticeSchema>;

export const noticeSkeleton: V2ChatSkeletonShape = "line";
