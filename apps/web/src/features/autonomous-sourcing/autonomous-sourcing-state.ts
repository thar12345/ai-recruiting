import type { AutonomousSourcingReadiness } from "@provena/application";

/** What the page shows about one active Role. Serialisable, for client components. */
export type AutonomousSourcingRowView = Readonly<{
  roleId: string;
  roleTitle: string;
  companyName: string;
  enabled: boolean;
  /** The Role's lock version as a decimal string; the switch posts it back. */
  lockVersion: string;
  readiness: AutonomousSourcingReadiness;
}>;

/** The stored policy's numbers, in the units the page shows. */
export type AutonomousSourcingLimitsView = Readonly<{
  cycleCapUsd: number;
  monthlyRoleCapUsd: number;
  profilesPerCompany: number;
  companiesPerCycle: number;
}>;

export type AutonomousSourcingHomeView = Readonly<{
  limits: AutonomousSourcingLimitsView;
  rows: readonly AutonomousSourcingRowView[];
  /** True when more Roles qualified than the page lists. */
  truncated: boolean;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is `empty`. */
export type AutonomousSourcingHomeState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingHomeView }>
  | Readonly<{ status: "empty" }>
  | Readonly<{ status: "unavailable" }>;
