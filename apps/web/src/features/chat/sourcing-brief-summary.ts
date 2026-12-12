import { useFormatter, useLocale, useTranslations } from "next-intl";

import type {
  SourcingBrief,
  SourcingChecklistFundingStage,
} from "@provena/contracts";
import type { SourcingBriefItemKey } from "@provena/domain";

/** The most company names a one-line summary spells out. */
const namedCompanies = 3;

export const briefItemMessageKey = {
  company_type: "companyType",
  compensation: "compensation",
  education: "education",
  excluded_companies: "excludedCompanies",
  location: "location",
  must_haves: "mustHaves",
  seniority: "seniority",
  target_companies: "targetCompanies",
} as const satisfies Record<SourcingBriefItemKey, string>;

const fundingStageMessageKey = {
  growth: "growth",
  ipo: "ipo",
  pre_seed: "preSeed",
  seed: "seed",
  series_a: "seriesA",
  series_b: "seriesB",
  series_c: "seriesC",
  series_d: "seriesD",
  series_e: "seriesE",
  series_f: "seriesF",
  series_g: "seriesG",
  series_h: "seriesH",
} as const satisfies Record<SourcingChecklistFundingStage, string>;

export const briefSourceMessageKey = {
  agent: "agent",
  company_brain: "companyBrain",
  member: "member",
  role_brain: "roleBrain",
} as const;

/**
 * One line that says what a brief item holds, written from the item's own data
 * and the product copy: "Currently at Acme Corporation and 2 more", "In United
 * States; Remote", "Senior; 5 to 8 years". An open or skipped item has no line:
 * the card says "not set", "no preference" or "not sure" for it. The same
 * words serve the brief card and, collapsed, the question card, so what the
 * Member answered reads the same wherever it shows. A caller that holds only the
 * first names of a long company list says how many the list has in all.
 */
export function useSourcingBriefSummary(): (
  key: SourcingBriefItemKey,
  brief: SourcingBrief,
  companyTotal?: number,
) => string | null {
  const t = useTranslations("Product.Chat.sourcingBrief.summary");
  const format = useFormatter();
  const locale = useLocale();

  const list = (values: readonly string[]) =>
    format.list([...values], { type: "conjunction" });
  const regionName = (code: string) => {
    try {
      return new Intl.DisplayNames(locale, { type: "region" }).of(code) ?? code;
    } catch {
      return code;
    }
  };
  const namesOf = (names: readonly string[], total = names.length) => {
    const shown = names.slice(0, namedCompanies);
    return total <= shown.length
      ? list(shown)
      : t("companies.moreNames", {
          count: total - shown.length,
          names: shown.join(", "),
        });
  };
  const money = (amount: number, currency: string) => {
    try {
      return format.number(amount, {
        currency,
        maximumFractionDigits: 0,
        style: "currency",
      });
    } catch {
      return `${currency} ${format.number(amount)}`;
    }
  };

  return (key, brief, companyTotal) => {
    switch (key) {
      case "target_companies":
      case "excluded_companies": {
        const item = brief.items[key];
        const { answer } = item;
        if (answer === null) return null;
        const target = key === "target_companies";
        if (answer.any) {
          return t(target ? "companies.anyTarget" : "companies.anyExcluded");
        }
        const names =
          answer.companies.length === 0
            ? null
            : namesOf(
                answer.companies.map((company) => company.name),
                companyTotal,
              );
        const scope = target
          ? answer.quantifier === "current"
            ? "companies.currentTarget"
            : "companies.pastTarget"
          : answer.quantifier === "current"
            ? "companies.currentExcluded"
            : "companies.pastExcluded";
        if (answer.description !== null) {
          return names === null
            ? t("companies.kind", { description: answer.description })
            : t("companies.kindWithNames", {
                description: answer.description,
                names,
              });
        }
        return names === null ? null : t(scope, { names });
      }
      case "company_type": {
        const { answer } = brief.items.company_type;
        if (answer === null) return null;
        if (answer.any) return t("companyType.any");
        const parts = [
          answer.description,
          answer.industries.length === 0 ? null : list(answer.industries),
          answer.fundingStages.length === 0
            ? null
            : t("companyType.stages", {
                stages: list(
                  answer.fundingStages.map((stage) =>
                    t(`companyType.stage.${fundingStageMessageKey[stage]}`),
                  ),
                ),
              }),
          answer.minTotalRaisedUsd === null
            ? null
            : t("companyType.raised", {
                amount: money(answer.minTotalRaisedUsd, "USD"),
              }),
          answer.highGrowth === null
            ? null
            : t(
                answer.highGrowth
                  ? "companyType.highGrowth"
                  : "companyType.notHighGrowth",
              ),
        ].filter((part): part is string => part !== null);
        return parts.join("; ");
      }
      case "location": {
        const item = brief.items.location;
        const { answer } = item;
        if (answer === null) return null;
        const mode =
          answer.workMode === "any"
            ? null
            : t(`location.workMode.${answer.workMode}`);
        const relocation =
          answer.relocationOk === true ? t("location.relocation") : null;
        if (answer.any) {
          const parts = [t("location.any"), mode, relocation].filter(
            (part): part is string => part !== null,
          );
          return parts.join("; ");
        }
        const where = list([
          ...answer.countryCodes.map(regionName),
          ...answer.places,
        ]);
        const base = t("location.in", { where });
        const tail = [mode, relocation].filter(
          (part): part is string => part !== null,
        );
        return tail.length === 0
          ? base
          : t("location.withMode", { mode: tail.join(", "), where: base });
      }
      case "seniority": {
        const item = brief.items.seniority;
        const { answer } = item;
        if (answer === null) return null;
        if (answer.any) return t("seniority.any");
        const years =
          answer.minYears !== null && answer.maxYears !== null
            ? t("seniority.years", {
                max: answer.maxYears,
                min: answer.minYears,
              })
            : answer.minYears !== null
              ? t("seniority.yearsAtLeast", { min: answer.minYears })
              : answer.maxYears !== null
                ? t("seniority.yearsAtMost", { max: answer.maxYears })
                : null;
        const parts = [
          answer.levels.length === 0
            ? null
            : list(
                answer.levels.map((level) => t(`seniority.levels.${level}`)),
              ),
          years,
          answer.leadsTeam === true ? t("seniority.leadsTeam") : null,
        ].filter((part): part is string => part !== null);
        return parts.join("; ");
      }
      case "education": {
        const item = brief.items.education;
        const { answer } = item;
        if (answer === null) return null;
        const parts = [
          answer.degreeLevels.length === 0
            ? null
            : list(
                answer.degreeLevels.map((level) =>
                  t(`education.degreeLevels.${level}`),
                ),
              ),
          answer.fields.length === 0
            ? null
            : t("education.fields", { fields: list(answer.fields) }),
          answer.schools.length === 0
            ? null
            : t("education.schools", { schools: list(answer.schools) }),
        ].filter((part): part is string => part !== null);
        return parts.length === 0 ? t("education.none") : parts.join(" ");
      }
      case "compensation": {
        const item = brief.items.compensation;
        const { answer } = item;
        if (answer === null) return null;
        const currency = answer.currency ?? "USD";
        const amount =
          answer.min !== null && answer.max !== null
            ? t("compensation.range", {
                max: money(answer.max, currency),
                min: money(answer.min, currency),
              })
            : answer.min !== null
              ? t("compensation.atLeast", { min: money(answer.min, currency) })
              : answer.max !== null
                ? t("compensation.atMost", { max: money(answer.max, currency) })
                : null;
        if (answer.note === null) return amount;
        return amount === null
          ? answer.note
          : t("compensation.withNote", { amount, note: answer.note });
      }
      case "must_haves": {
        const item = brief.items.must_haves;
        const { answer } = item;
        if (answer === null) return null;
        const first = answer.mustHaves[0]?.text;
        return first === undefined
          ? t("mustHaves.count", { count: 0 })
          : t("mustHaves.list", { count: answer.mustHaves.length, first });
      }
    }
  };
}
