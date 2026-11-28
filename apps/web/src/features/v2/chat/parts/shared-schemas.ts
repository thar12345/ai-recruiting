import { z } from "zod";

import type {
  SampleCompanyId,
  SampleRoleId,
} from "@/features/v2/sample-data/shared";

/** The shapes a part's loading placeholder can take. */
export type V2ChatSkeletonShape = "line" | "card" | "list" | "chart";

const roleIds = [
  "fe",
  "pe",
  "ae",
  "hod",
] as const satisfies readonly SampleRoleId[];
const companyIds = [
  "string",
  "northwind",
  "lumen",
  "harbor",
] as const satisfies readonly SampleCompanyId[];

export const v2ChatTargetScreens = [
  "home",
  "roles",
  "companies",
  "sourcing",
  "candidates",
  "outreach",
  "triage",
  "metrics",
  "database",
  "settings",
] as const;

export const roleIdSchema = z.enum(roleIds);
export const companyIdSchema = z.enum(companyIds);

/** Trimmed, non-empty text: the one string every payload field starts from. */
export const textSchema = z.string().trim().min(1);

/** A screen of the preview, with the focus and view it should open on. */
export const v2ChatTargetSchema = z.object({
  screen: z.enum(v2ChatTargetScreens),
  company: companyIdSchema.optional(),
  role: roleIdSchema.optional(),
  view: textSchema.optional(),
});

export type V2ChatTarget = z.infer<typeof v2ChatTargetSchema>;

/** Epoch milliseconds, so a payload never carries a date string. */
export const epochMsSchema = z.number().int().nonnegative();

export const countSchema = z.number().int().nonnegative();

/** A 0 to 100 score such as openness. */
export const scoreSchema = z.number().min(0).max(100);
