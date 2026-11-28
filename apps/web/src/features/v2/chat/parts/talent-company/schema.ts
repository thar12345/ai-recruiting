import { z } from "zod";

import {
  epochMsSchema,
  scoreSchema,
  textSchema,
  type V2ChatSkeletonShape,
} from "../shared-schemas";

export const talentSignalKinds = [
  "layoffs",
  "headcountShrinking",
  "downRound",
  "leadershipExits",
  "vestingCohort",
  "hiringFreeze",
] as const;

export const talentSignalSources = [
  "newsResearch",
  "ruleOverHeadcount",
  "ruleOverFunding",
  "exa",
] as const;

export const talentHeadcountMonths = 12;

const signalSchema = z.object({
  id: textSchema,
  kind: z.enum(talentSignalKinds),
  strength: z.enum(["low", "medium", "high"]),
  detail: textSchema,
  source: z.enum(talentSignalSources),
  recordedAt: epochMsSchema,
  /** `null` while the rule that raised the signal still holds. */
  fadesAt: epochMsSchema.nullable(),
});

const companyFields = {
  name: textSchema,
  industry: textSchema,
  domain: textSchema,
  /** When the answer was made. Liveness is judged against it, never the clock. */
  asOf: epochMsSchema,
  checkedAt: epochMsSchema,
  headcountSeries: z
    .array(
      z.object({
        month: epochMsSchema,
        headcount: z.number().int().min(0),
      }),
    )
    .length(talentHeadcountMonths),
  lastRound: textSchema.nullable(),
  raisedUsd: z.number().min(0).nullable(),
};

export const talentCompanySchema = z.discriminatedUnion("status", [
  z.object({
    ...companyFields,
    status: z.literal("tracked"),
    openness: scoreSchema,
    signals: z.array(signalSchema),
  }),
  z.object({
    ...companyFields,
    status: z.literal("dormant"),
    dormantSince: epochMsSchema,
  }),
]);

export type TalentCompanyData = z.infer<typeof talentCompanySchema>;
export type TalentSignal = z.infer<typeof signalSchema>;

export const talentCompanySkeleton: V2ChatSkeletonShape = "card";
