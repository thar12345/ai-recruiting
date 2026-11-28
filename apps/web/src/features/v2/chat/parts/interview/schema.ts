import { z } from "zod";

import {
  roleIdSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const interviewSchema = z.object({
  candidateName: textSchema,
  roleId: roleIdSchema,
  status: z.enum(["booked", "waiting"]),
});

export type InterviewData = z.infer<typeof interviewSchema>;

export const interviewSkeleton: V2ChatSkeletonShape = "card";
