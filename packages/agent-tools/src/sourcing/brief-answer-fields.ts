import {
  sourcingBriefCompanySchema,
  sourcingBriefDegreeLevels,
  sourcingBriefMaximumCountryCodes,
  sourcingBriefMaximumMustHaves,
  sourcingBriefMaximumPlaces,
  sourcingBriefMaximumTextLength,
  sourcingBriefQuantifiers,
  sourcingBriefSeniorityLevels,
  sourcingBriefWorkModes,
  sourcingChecklistFundingStages,
} from "@provena/contracts";
import {
  sourcingBriefSources,
  type SourcingBriefItemKey,
} from "@provena/domain";
import { z } from "zod";

/**
 * One flat answer for every item: the model fills the fields its item uses and
 * leaves every other one null. A union would need `oneOf`, which strict
 * function schemas reject. The tool refuses a field the item does not use.
 * `sourcing_update_brief` and `sourcing_ask_question` read their answers with it.
 */
export const briefAnswerFields = z.strictObject({
  any: z.boolean().nullable(),
  companies: z.array(sourcingBriefCompanySchema).min(1).max(50).nullable(),
  countryCodes: z
    .array(z.string())
    .min(1)
    .max(sourcingBriefMaximumCountryCodes)
    .nullable(),
  currency: z.string().nullable(),
  degreeLevels: z
    .array(z.enum(sourcingBriefDegreeLevels))
    .min(1)
    .max(4)
    .nullable(),
  description: z.string().max(sourcingBriefMaximumTextLength).nullable(),
  fields: z.array(z.string()).min(1).max(10).nullable(),
  fundingStages: z.array(z.string()).min(1).nullable(),
  highGrowth: z.boolean().nullable(),
  industries: z.array(z.string()).min(1).nullable(),
  leadsTeam: z.boolean().nullable(),
  levels: z
    .array(z.enum(sourcingBriefSeniorityLevels))
    .min(1)
    .max(7)
    .nullable(),
  max: z.number().int().min(0).max(100_000_000).nullable(),
  maxYears: z.number().int().min(0).max(60).nullable(),
  min: z.number().int().min(0).max(100_000_000).nullable(),
  minTotalRaisedUsd: z.number().int().min(0).max(1_000_000_000_000).nullable(),
  minYears: z.number().int().min(0).max(60).nullable(),
  mustHaves: z
    .array(
      z.strictObject({
        origin: z.enum(sourcingBriefSources),
        text: z.string().max(sourcingBriefMaximumTextLength),
      }),
    )
    .min(1)
    .max(sourcingBriefMaximumMustHaves)
    .nullable(),
  note: z.string().max(sourcingBriefMaximumTextLength).nullable(),
  places: z.array(z.string()).min(1).max(sourcingBriefMaximumPlaces).nullable(),
  quantifier: z.enum(sourcingBriefQuantifiers).nullable(),
  relocationOk: z.boolean().nullable(),
  schools: z.array(z.string()).min(1).max(10).nullable(),
  workMode: z.enum(sourcingBriefWorkModes).nullable(),
});
export type BriefAnswerFields = z.infer<typeof briefAnswerFields>;

const fieldsByItem: Readonly<
  Record<SourcingBriefItemKey, readonly (keyof BriefAnswerFields)[]>
> = {
  company_type: [
    "any",
    "description",
    "fundingStages",
    "highGrowth",
    "industries",
    "minTotalRaisedUsd",
  ],
  compensation: ["currency", "max", "min", "note"],
  education: ["any", "degreeLevels", "fields", "schools"],
  excluded_companies: ["any", "companies", "description", "quantifier"],
  location: ["any", "countryCodes", "places", "relocationOk", "workMode"],
  must_haves: ["mustHaves"],
  seniority: ["any", "leadsTeam", "levels", "maxYears", "minYears"],
  target_companies: ["any", "companies", "description", "quantifier"],
};

/** The fields each item takes, as the tool description tells the model. */
export const answerFieldsText = Object.entries(fieldsByItem)
  .map(
    ([item, fields]) =>
      `${item} uses ${fields.filter((field) => field !== "any").join(", ")}`,
  )
  .join("; ");

/**
 * What an item that takes `any` states when it is not "any", so `any: true`
 * must leave these null. It mirrors each item's answer schema, which refuses
 * the mix only as a generic invalid brief.
 */
const detailFieldsByItem: Readonly<
  Partial<Record<SourcingBriefItemKey, readonly (keyof BriefAnswerFields)[]>>
> = {
  company_type: [
    "description",
    "fundingStages",
    "highGrowth",
    "industries",
    "minTotalRaisedUsd",
  ],
  education: ["degreeLevels", "fields", "schools"],
  excluded_companies: ["companies", "description"],
  location: ["countryCodes", "places"],
  seniority: ["leadsTeam", "levels", "maxYears", "minYears"],
  target_companies: ["companies", "description"],
};

/** The item's own answer from the flat one, or why the flat one cannot be it. */
export function answerFor(
  item: SourcingBriefItemKey,
  flat: BriefAnswerFields,
):
  | Readonly<{ answer: unknown; ok: true }>
  | Readonly<{ ok: false; reason: string }> {
  // Compensation and must_haves are optional and have no "any": the Member's
  // "no preference" on them is a skip, so say that instead of a stray field.
  if (flat.any === true && !fieldsByItem[item].includes("any")) {
    return { ok: false, reason: "no_preference_is_a_skip" };
  }
  const allowed = new Set<string>(fieldsByItem[item]);
  const stray = (Object.keys(flat) as (keyof BriefAnswerFields)[]).some(
    (key) => flat[key] !== null && !allowed.has(key),
  );
  if (stray) return { ok: false, reason: "answer_field_not_for_item" };
  if (
    flat.any === true &&
    (detailFieldsByItem[item] ?? []).some((key) => flat[key] !== null)
  ) {
    return { ok: false, reason: "any_with_details" };
  }
  switch (item) {
    case "target_companies":
    case "excluded_companies":
      return {
        answer: {
          any: flat.any ?? false,
          companies: flat.companies ?? [],
          description: flat.description,
          quantifier: flat.quantifier ?? "any",
        },
        ok: true,
      };
    case "company_type": {
      const stages = flat.fundingStages ?? [];
      const known = stages.filter(
        (stage): stage is (typeof sourcingChecklistFundingStages)[number] =>
          (sourcingChecklistFundingStages as readonly string[]).includes(stage),
      );
      if (known.length !== stages.length) {
        return { ok: false, reason: "funding_stage_unknown" };
      }
      return {
        answer: {
          any: flat.any ?? false,
          description: flat.description,
          fundingStages: known,
          highGrowth: flat.highGrowth,
          industries: flat.industries ?? [],
          minTotalRaisedUsd: flat.minTotalRaisedUsd,
        },
        ok: true,
      };
    }
    case "location":
      // Only a country is checked on a profile, so a place with no country
      // ("nyc") would leave the Member's location unchecked.
      if (
        flat.any !== true &&
        (flat.places ?? []).length > 0 &&
        (flat.countryCodes ?? []).length === 0
      ) {
        return { ok: false, reason: "places_need_country_codes" };
      }
      return {
        answer: {
          any: flat.any ?? false,
          countryCodes: flat.countryCodes ?? [],
          places: flat.places ?? [],
          relocationOk: flat.relocationOk,
          workMode: flat.workMode ?? "any",
        },
        ok: true,
      };
    case "seniority":
      return {
        answer: {
          any: flat.any ?? false,
          leadsTeam: flat.leadsTeam,
          levels: flat.levels ?? [],
          maxYears: flat.maxYears,
          minYears: flat.minYears,
        },
        ok: true,
      };
    case "education":
      // `any: true` leaves every list null, so it records no requirement.
      return {
        answer: {
          degreeLevels: flat.degreeLevels ?? [],
          fields: flat.fields ?? [],
          schools: flat.schools ?? [],
        },
        ok: true,
      };
    case "compensation":
      return {
        answer: {
          currency: flat.currency,
          max: flat.max,
          min: flat.min,
          note: flat.note,
        },
        ok: true,
      };
    case "must_haves":
      return { answer: { mustHaves: flat.mustHaves ?? [] }, ok: true };
  }
}
