import {
  companyAsOfStages,
  roleTargetHintFeederMaximum,
  roleTargetSearchHintsSchemaVersion,
  roleTargetTitleHintMaximum,
  type RoleTargetSearchHints as RoleTargetSearchHintsValue,
} from "@provena/domain";
import { z } from "zod";

export { roleTargetSearchHintsSchemaVersion };

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/u);
const count = z.number().int().min(0);

/**
 * What the persona writer reads about a Role's search: the title variants the role study found, the top
 * feeders (companies people in this role came from) with the day before which joining counts as early, and
 * the usual time in the role. A typed value and not prose, so the writer never parses a sentence. It holds
 * companies and counts only: no person, no profile and no name of a person.
 *
 * The early-join day follows the funding-round rule only; a company's headcount crossing the early-joiner
 * size cannot be dated from the points stored, so the rule states the size it also applies and the day does
 * not claim it.
 */
export const roleTargetSearchHintsSchema = z
  .object({
    earlyJoinRule: z
      .object({
        beforeStage: z.enum(companyAsOfStages),
        headcountUnder: count,
      })
      .strict(),
    feeders: z
      .array(
        z
          .object({
            companyName: z.string().trim().min(1).max(300),
            earlyJoin: z.discriminatedUnion("status", [
              z
                .object({
                  basis: z.enum(["round", "listing"]),
                  before: day,
                  status: z.literal("known"),
                })
                .strict(),
              z.object({ status: z.literal("unknown") }).strict(),
            ]),
            marketCompanyId: z.uuid(),
            peopleCount: count.min(1),
            providerCompanyId: z
              .string()
              .regex(/^[1-9][0-9]{0,18}$/u)
              .nullable(),
            shareBp: count.max(10_000),
          })
          .strict(),
      )
      .max(roleTargetHintFeederMaximum),
    schemaVersion: z.literal(roleTargetSearchHintsSchemaVersion),
    studyId: z.uuid().nullable(),
    studyQuality: z.enum(["usable", "thin"]).nullable(),
    titleVariants: z
      .array(
        z
          .object({
            normalizedTitle: z.string().min(1).max(200).nullable(),
            peopleCount: count.min(1),
            title: z.string().trim().min(1).max(200),
          })
          .strict(),
      )
      .max(roleTargetTitleHintMaximum),
    usualTimeInRole: z
      .object({ medianMonths: count.max(1200), sampleSize: count.min(1) })
      .strict()
      .nullable(),
  })
  .strict() satisfies z.ZodType<RoleTargetSearchHintsValue>;

export type RoleTargetSearchHints = z.infer<typeof roleTargetSearchHintsSchema>;
