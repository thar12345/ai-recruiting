import type {
  AutonomousSourcingPersonaSkipReason,
  AutonomousSourcingStopReason,
} from "@provena/application";
import type {
  AutonomousSourcingPersonaEmployment,
  AutonomousSourcingPersonaSourceGroup,
} from "@provena/domain";

/**
 * One persona in the terms the page draws: the fields of a stored persona and the
 * version it is. Serialisable, for client components.
 */
export type AutonomousSourcingPersonaView = Readonly<{
  personaVersionId: string;
  versionNumber: number;
  origin: "agent" | "human_edit";
  /** When the version was saved, as an ISO instant. */
  writtenAt: string;
  /** The cycle that wrote the version; null for a version a Member wrote. */
  writtenInCycle: number | null;
  employment: AutonomousSourcingPersonaEmployment;
  titles: readonly string[];
  /** Empty means the search is not limited to a place. */
  locations: readonly string[];
  experienceMinYears: number;
  /** Null means the range is open at the top. */
  experienceMaxYears: number | null;
  minTenureMonths: number;
  education: string | null;
  rationale: string;
}>;

export type AutonomousSourcingSearchesCompanyView = Readonly<{
  cyclePersonaId: string;
  targetCompanyId: string;
  name: string;
  domain: string | null;
  sourceGroup: AutonomousSourcingPersonaSourceGroup;
  /** How many persona versions the company has, across cycles. */
  versionCount: number;
}>;

export type AutonomousSourcingReadyCompanyView =
  AutonomousSourcingSearchesCompanyView &
    Readonly<{
      persona: AutonomousSourcingPersonaView;
      /** The cycle that wrote a persona this cycle reused; null when this cycle wrote it. */
      reusedFromCycle: number | null;
      reused: boolean;
    }>;

export type AutonomousSourcingSkippedCompanyView =
  AutonomousSourcingSearchesCompanyView &
    Readonly<{ reason: AutonomousSourcingPersonaSkipReason }>;

/** Why the page has no personas to list. */
export type AutonomousSourcingSearchesEmptyKey =
  "none" | "unavailable" | "noCompanies";

/** What the Searches page shows. Serialisable, for client components. */
export type AutonomousSourcingSearchesView = Readonly<{
  cycleNumber: number | null;
  stopReason: AutonomousSourcingStopReason | null;
  /** False while the persona prompt is switched off. */
  promptAvailable: boolean;
  /** Null when there are companies to list. */
  emptyKey: AutonomousSourcingSearchesEmptyKey | null;
  ready: readonly AutonomousSourcingReadyCompanyView[];
  /** Companies whose persona the cycle has not finished writing. */
  waiting: readonly AutonomousSourcingSearchesCompanyView[];
  skipped: readonly AutonomousSourcingSkippedCompanyView[];
  notReached: readonly AutonomousSourcingSearchesCompanyView[];
  /** True when more companies qualified than the page lists. */
  truncated: boolean;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is a ready view with an empty key. */
export type AutonomousSourcingSearchesState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingSearchesView }>
  | Readonly<{ status: "not_found" }>
  | Readonly<{ status: "unavailable" }>;
