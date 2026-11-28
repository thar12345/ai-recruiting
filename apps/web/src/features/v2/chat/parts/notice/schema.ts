import { z } from "zod";

import {
  textSchema,
  v2ChatTargetSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const noticeSchema = z.object({
  tone: z.enum(["error", "warning", "info", "unavailable"]),
  title: textSchema,
  text: textSchema,
  action: z.object({ target: v2ChatTargetSchema }).optional(),
});

export type NoticeData = z.infer<typeof noticeSchema>;

export const noticeSkeleton: V2ChatSkeletonShape = "line";
