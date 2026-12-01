import {
  buildAutonomousSourcingPersonaSearchPlan,
  compileAutonomousSourcingPersonaSearchVariants,
  fingerprintAutonomousSourcingPersonaSearchText,
  type AutonomousSourcingPersonaSearchCandidate,
  type AutonomousSourcingPersonaSearchCompanySkipReason,
  type AutonomousSourcingPersonaSearchPlan,
  type AutonomousSourcingPersonaSearchPlanLoadOutcome,
  type AutonomousSourcingPersonaSearchPlanRefusal,
  type AutonomousSourcingPersonaSearchPlanSaveOutcome,
  type AutonomousSourcingPersonaSearchPlanStop,
  type AutonomousSourcingPersonaSearchVariant,
  type AutonomousSourcingSearchTextEmployment,
} from "@provena/domain";

/**
 * The search plan of a Role in the role_personas mode: what a round will send, saved before any of it
 * is paid for. The database hands over the active personas at their current versions, the source
 * companies of each, the pinned policy's numbers, the room the spend caps leave and the fingerprints
 * to skip; the domain compiles, orders and caps the searches; the database re-checks every rule under
 * the cycle's lock and saves the plan all or nothing, once. Nothing here calls a provider. Query text
 * holds persona criteria and a company name, and is never logged.
 */

export type AutonomousSourcingPersonaSearchPlanSourceCompany = Readonly<{
  targetCompanyId: string;
  name: string;
  domain: string | null;
  listPosition: number;
  skipReason: AutonomousSourcingPersonaSearchCompanySkipReason | null;
}>;

export type AutonomousSourcingPersonaSearchPlanPersonaInputs = Readonly<{
  personaId: string;
  versionId: string;
  approvedCount: number;
  rejectedCount: number;
  /** A fixed width UTC time, so that text order is time order. */
  createdAt: string;
  /**
   * The persona upkeep found its last round at this version had nothing new to find, so it is
   * given no search until a new version replaces it.
   */
  exhausted: boolean;
  titles: readonly string[];
  employment: AutonomousSourcingSearchTextEmployment;
  locations: readonly string[];
  sourceCompanies: readonly AutonomousSourcingPersonaSearchPlanSourceCompany[];
}>;

export type AutonomousSourcingPersonaSearchPlanInputs = Readonly<{
  cycleId: string;
  roleId: string;
  limits: Readonly<{
    searchesMax: number;
    marketSearchesPerPersona: number;
    marketSpendShareMaxPercent: number;
  }>;
  numResults: number;
  reserveMicroUsd: number;
  headroom: Readonly<{ cycleMicroUsd: number; monthMicroUsd: number }>;
  exhaustedFingerprints: readonly string[];
  personas: readonly AutonomousSourcingPersonaSearchPlanPersonaInputs[];
}>;

/** What a saved plan came to: counts, the stop that ended it and the personas with nothing left. */
export type AutonomousSourcingPersonaSearchPlanSummary = Readonly<{
  plannedCount: number;
  notSentCount: number;
  stopReason: AutonomousSourcingPersonaSearchPlanStop | null;
  exhaustedPersonaIds: readonly string[];
}>;

export type LoadAutonomousSourcingPersonaSearchPlanInputsResult =
  | Readonly<{
      outcome: "loaded";
      inputs: AutonomousSourcingPersonaSearchPlanInputs;
    }>
  | Readonly<{
      outcome: "already_planned";
      summary: AutonomousSourcingPersonaSearchPlanSummary;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaSearchPlanLoadOutcome,
        "loaded" | "already_planned"
      >;
    }>;

export type SaveAutonomousSourcingPersonaSearchPlanCommand = Readonly<{
  cycleId: string;
  plan: AutonomousSourcingPersonaSearchPlan;
  correlationId: string;
}>;

export type SaveAutonomousSourcingPersonaSearchPlanResult =
  | Readonly<{
      outcome: Extract<
        AutonomousSourcingPersonaSearchPlanSaveOutcome,
        "planned" | "replayed"
      >;
      summary: AutonomousSourcingPersonaSearchPlanSummary;
    }>
  | Readonly<{
      outcome: "refused";
      refusalCode: AutonomousSourcingPersonaSearchPlanRefusal;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaSearchPlanSaveOutcome,
        "planned" | "replayed" | "refused"
      >;
    }>;

export interface AutonomousSourcingPersonaSearchPlanPort {
  /** Locks nothing and writes nothing. */
  loadAutonomousSourcingPersonaSearchPlanInputs: (
    cycleId: string,
  ) => Promise<LoadAutonomousSourcingPersonaSearchPlanInputsResult>;
  /**
   * Saves the plan all or nothing, once for the cycle: a second save answers `replayed` with the
   * stored summary, and a plan that breaks a rule is refused with its code and writes nothing.
   */
  saveAutonomousSourcingPersonaSearchPlan: (
    command: SaveAutonomousSourcingPersonaSearchPlanCommand,
  ) => Promise<SaveAutonomousSourcingPersonaSearchPlanResult>;
}

export type PlanAutonomousSourcingPersonaSearchesCommand = Readonly<{
  cycleId: string;
  correlationId: string;
}>;

export type PlanAutonomousSourcingPersonaSearchesResult =
  | Readonly<{
      outcome: "planned" | "replayed";
      summary: AutonomousSourcingPersonaSearchPlanSummary;
    }>
  | Readonly<{
      outcome: "refused";
      refusalCode: AutonomousSourcingPersonaSearchPlanRefusal;
    }>
  | Readonly<{
      outcome: Exclude<
        AutonomousSourcingPersonaSearchPlanLoadOutcome,
        "loaded" | "already_planned"
      >;
    }>;

async function fingerprinted(
  candidates: readonly AutonomousSourcingPersonaSearchCandidate[],
): Promise<readonly AutonomousSourcingPersonaSearchVariant[]> {
  return Promise.all(
    candidates.map(async (candidate) =>
      Object.freeze({
        ...candidate,
        fingerprint: await fingerprintAutonomousSourcingPersonaSearchText(
          candidate.text,
        ),
      }),
    ),
  );
}

async function buildPlan(
  inputs: AutonomousSourcingPersonaSearchPlanInputs,
  mentionsProtectedAttribute: (text: string) => boolean,
): Promise<AutonomousSourcingPersonaSearchPlan> {
  const personas = await Promise.all(
    inputs.personas.map(async (persona) => {
      const wording = {
        employment: persona.employment,
        locations: persona.locations,
        mentionsProtectedAttribute,
        titles: persona.titles,
      };
      const companies = await Promise.all(
        persona.sourceCompanies.map(async (company) =>
          Object.freeze({
            listPosition: company.listPosition,
            skipReason: company.skipReason,
            targetCompanyId: company.targetCompanyId,
            // A company that gets no search is not worded, so no text of it is screened or kept,
            // and neither is any company of a persona the upkeep marked exhausted.
            variants:
              company.skipReason === null && !persona.exhausted
                ? await fingerprinted(
                    compileAutonomousSourcingPersonaSearchVariants({
                      ...wording,
                      company: { domain: company.domain, name: company.name },
                    }),
                  )
                : [],
          }),
        ),
      );
      return Object.freeze({
        approvedCount: persona.approvedCount,
        companies,
        createdAt: persona.createdAt,
        exhausted: persona.exhausted,
        marketVariants: persona.exhausted
          ? []
          : await fingerprinted(
              compileAutonomousSourcingPersonaSearchVariants({
                ...wording,
                company: null,
              }),
            ),
        personaId: persona.personaId,
        rejectedCount: persona.rejectedCount,
        versionId: persona.versionId,
      });
    }),
  );
  return buildAutonomousSourcingPersonaSearchPlan({
    exhaustedFingerprints: inputs.exhaustedFingerprints,
    headroom: inputs.headroom,
    limits: inputs.limits,
    personas,
    reserveMicroUsd: inputs.reserveMicroUsd,
  });
}

/**
 * Plans a cycle's searches: loads the inputs, words every persona's searches, builds the plan inside
 * the caps and saves it. A plan the database refuses is built again once from freshly loaded inputs,
 * because a persona, a company or a yield may have moved since the load; a second refusal is
 * returned as it is. A cycle that is already planned answers `replayed` without a save. The
 * `mentionsProtectedAttribute` screen runs over every text, a company's included, and a refused text
 * is stored as a search that was not sent, without its text.
 */
export async function planAutonomousSourcingPersonaSearches(
  port: AutonomousSourcingPersonaSearchPlanPort,
  command: PlanAutonomousSourcingPersonaSearchesCommand,
  options: Readonly<{
    mentionsProtectedAttribute: (text: string) => boolean;
  }>,
): Promise<PlanAutonomousSourcingPersonaSearchesResult> {
  const attempt =
    async (): Promise<PlanAutonomousSourcingPersonaSearchesResult> => {
      const loaded = await port.loadAutonomousSourcingPersonaSearchPlanInputs(
        command.cycleId,
      );
      if (loaded.outcome === "already_planned") {
        return Object.freeze({
          outcome: "replayed" as const,
          summary: loaded.summary,
        });
      }
      if (loaded.outcome !== "loaded") {
        return Object.freeze({ outcome: loaded.outcome });
      }
      const plan = await buildPlan(
        loaded.inputs,
        options.mentionsProtectedAttribute,
      );
      return Object.freeze(
        await port.saveAutonomousSourcingPersonaSearchPlan({
          correlationId: command.correlationId,
          cycleId: command.cycleId,
          plan,
        }),
      );
    };
  const first = await attempt();
  return first.outcome === "refused" ? attempt() : first;
}
