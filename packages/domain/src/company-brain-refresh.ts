import {
  companyBrainSections,
  companyBrainLegacySections,
  type CompanyBrainCoverage,
  type CompanyBrainSection,
  type CompanyBrainSectionProvenance,
  type GroundedCompanyBrainDraft,
} from "./company-brain.ts";

export type CompanyBrainRefreshTrigger =
  "manual_legacy_reresearch" | "manual_refresh" | "scheduled_refresh";

export type RefreshableCompanyBrainSection = Readonly<{
  coverage: CompanyBrainCoverage;
  items: readonly Readonly<{
    sourceUrls: readonly string[];
    stableKey: string;
    text: string;
  }>[];
  provenance: CompanyBrainSectionProvenance;
  section: CompanyBrainSection;
}>;

export type CompanyBrainRefreshSectionPlan = Readonly<{
  operation: "preserve" | "replace";
  section: CompanyBrainSection;
}>;

function daysInUtcMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** PostgreSQL-compatible calendar-month addition in UTC, including month-end. */
export function nextCompanyBrainRefreshDueAt(latestResearchAt: Date): Date {
  if (
    !(latestResearchAt instanceof Date) ||
    Number.isNaN(latestResearchAt.getTime())
  ) {
    throw new TypeError("A valid machine-research timestamp is required.");
  }
  const year = latestResearchAt.getUTCFullYear();
  const month = latestResearchAt.getUTCMonth();
  const targetMonth = month + 1;
  const targetYear = year + Math.floor(targetMonth / 12);
  const normalizedMonth = targetMonth % 12;
  return new Date(
    Date.UTC(
      targetYear,
      normalizedMonth,
      Math.min(
        latestResearchAt.getUTCDate(),
        daysInUtcMonth(targetYear, normalizedMonth),
      ),
      latestResearchAt.getUTCHours(),
      latestResearchAt.getUTCMinutes(),
      latestResearchAt.getUTCSeconds(),
      latestResearchAt.getUTCMilliseconds(),
    ),
  );
}

export function refreshableCompanyBrainSections(
  sections: readonly Pick<
    RefreshableCompanyBrainSection,
    "provenance" | "section"
  >[],
  trigger: CompanyBrainRefreshTrigger,
): readonly CompanyBrainSection[] {
  const byName = new Map(sections.map((section) => [section.section, section]));
  return Object.freeze(
    companyBrainSections.filter((section) => {
      const provenance = byName.get(section)?.provenance;
      if (provenance === undefined)
        return (
          sections.length === companyBrainLegacySections.length &&
          companyBrainLegacySections.every((name) => byName.has(name))
        );
      return trigger === "manual_legacy_reresearch"
        ? provenance === "ai_researched" || provenance === "legacy_unverified"
        : provenance === "ai_researched";
    }),
  );
}

function draftItems(
  draft: GroundedCompanyBrainDraft,
  section: CompanyBrainSection,
) {
  return draft.items.filter((item) => item.section === section);
}

function sameAppliedSection(
  current: RefreshableCompanyBrainSection,
  draft: GroundedCompanyBrainDraft,
): boolean {
  if (current.coverage !== draft.coverage[current.section]) return false;
  const next = draftItems(draft, current.section);
  if (current.items.length !== next.length) return false;
  return current.items.every((item, index) => {
    const candidate = next[index];
    return (
      candidate !== undefined &&
      item.stableKey === candidate.stableKey &&
      item.text === candidate.text &&
      item.sourceUrls.length === candidate.sourceUrls.length &&
      item.sourceUrls.every(
        (source, sourceIndex) => source === candidate.sourceUrls[sourceIndex],
      )
    );
  });
}

/** Decide the conservative per-section merge without mutating either snapshot. */
export function planCompanyBrainRefreshMerge(
  currentSections: readonly RefreshableCompanyBrainSection[],
  draft: GroundedCompanyBrainDraft,
  requestedSections: readonly CompanyBrainSection[],
): Readonly<{
  changed: boolean;
  sections: readonly CompanyBrainRefreshSectionPlan[];
}> {
  const current = new Map(
    currentSections.map((section) => [section.section, section]),
  );
  const requested = new Set(requestedSections);
  const plans = companyBrainSections.map((section) => {
    const base = current.get(section);
    if (base === undefined) {
      const completeLegacy =
        currentSections.length === companyBrainLegacySections.length &&
        companyBrainLegacySections.every((name) => current.has(name));
      if (
        !completeLegacy ||
        companyBrainLegacySections.some((name) => name === section)
      ) {
        throw new TypeError("Every Company Brain section is required.");
      }
      return Object.freeze({
        operation: requested.has(section)
          ? ("replace" as const)
          : ("preserve" as const),
        section,
      });
    }
    const newCoverage = draft.coverage[section];
    const preserve =
      !requested.has(section) ||
      base.provenance === "cpl_edited" ||
      base.provenance === "mixed" ||
      (base.coverage === "supported" && newCoverage === "unknown") ||
      sameAppliedSection(base, draft);
    return Object.freeze({
      operation: preserve ? ("preserve" as const) : ("replace" as const),
      section,
    });
  });
  return Object.freeze({
    changed: plans.some((plan) => plan.operation === "replace"),
    sections: Object.freeze(plans),
  });
}
