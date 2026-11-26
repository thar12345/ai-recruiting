import type {
  AutonomousSourcingSearchesCompany,
  AutonomousSourcingSearchesPersona,
  AutonomousSourcingSearchesView as ApplicationSearchesView,
} from "@provena/application";

import type {
  AutonomousSourcingPersonaView,
  AutonomousSourcingReadyCompanyView,
  AutonomousSourcingSearchesCompanyView,
  AutonomousSourcingSearchesEmptyKey,
  AutonomousSourcingSearchesView,
  AutonomousSourcingSkippedCompanyView,
} from "./autonomous-sourcing-searches-state";

function toPersonaView(
  version: AutonomousSourcingSearchesPersona,
): AutonomousSourcingPersonaView {
  const { persona } = version;
  return Object.freeze({
    education: persona.education,
    employment: persona.employment,
    experienceMaxYears: persona.experienceYears.max,
    experienceMinYears: persona.experienceYears.min,
    locations: persona.locations,
    minTenureMonths: persona.minTenureMonths,
    origin: version.origin,
    personaVersionId: version.personaVersionId,
    rationale: persona.rationale,
    titles: persona.titles,
    versionNumber: version.versionNumber,
    writtenAt: version.createdAt.toISOString(),
    writtenInCycle: version.cycleNumber,
  });
}

function toCompanyView(
  company: AutonomousSourcingSearchesCompany,
): AutonomousSourcingSearchesCompanyView {
  return Object.freeze({
    cyclePersonaId: company.cyclePersonaId,
    domain: company.companyDomain,
    name: company.companyName,
    sourceGroup: company.sourceGroup,
    targetCompanyId: company.targetCompanyId,
    versionCount: company.versionCount,
  });
}

function emptyKeyOf(
  view: ApplicationSearchesView,
): AutonomousSourcingSearchesEmptyKey | null {
  if (view.cycle === null) return "none";
  // A cycle that ended because the prompt is off says so, whatever else it holds.
  if (view.cycle.stopReason === "persona_prompt_unavailable") {
    return "unavailable";
  }
  return view.companies.length === 0 ? "noCompanies" : null;
}

/**
 * Projects the application view into what the page draws. A ready company shows
 * its persona; a company the cycle has not finished is waiting; a skipped one
 * carries its reason; and one the cycle ended before reaching is not reached.
 * A persona this cycle reused names the cycle that wrote it.
 */
export function toAutonomousSourcingSearchesView(
  view: ApplicationSearchesView,
): AutonomousSourcingSearchesView {
  const ready: AutonomousSourcingReadyCompanyView[] = [];
  const waiting: AutonomousSourcingSearchesCompanyView[] = [];
  const skipped: AutonomousSourcingSkippedCompanyView[] = [];
  const notReached: AutonomousSourcingSearchesCompanyView[] = [];
  for (const company of view.companies) {
    const base = toCompanyView(company);
    if (company.status === "ready" && company.persona !== null) {
      ready.push(
        Object.freeze({
          ...base,
          persona: toPersonaView(company.persona),
          reused: company.reused,
          reusedFromCycle: company.reused ? company.persona.cycleNumber : null,
        }),
      );
    } else if (company.status === "skipped" && company.skipReason !== null) {
      skipped.push(Object.freeze({ ...base, reason: company.skipReason }));
    } else if (company.status === "not_reached") {
      notReached.push(base);
    } else {
      waiting.push(base);
    }
  }
  return Object.freeze({
    cycleNumber: view.cycle === null ? null : view.cycle.cycleNumber,
    emptyKey: emptyKeyOf(view),
    notReached: Object.freeze(notReached),
    promptAvailable: view.promptAvailable,
    ready: Object.freeze(ready),
    skipped: Object.freeze(skipped),
    stopReason: view.cycle === null ? null : view.cycle.stopReason,
    truncated: view.truncated,
    waiting: Object.freeze(waiting),
  });
}
