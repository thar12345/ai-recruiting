import type { AutonomousSourcingReadiness } from "@provena/application";
import type { AutonomousSourcingPersonaMode } from "@provena/domain";

/** What the page shows about one active Role. Serialisable, for client components. */
export type AutonomousSourcingRowView = Readonly<{
  roleId: string;
  roleTitle: string;
  companyName: string;
  enabled: boolean;
  /** A Role in `role_personas` shows a link to the new sourcing in place of the switch. */
  personaMode: AutonomousSourcingPersonaMode;
  /** The Role's lock version as a decimal string; the switch posts it back. */
  lockVersion: string;
  readiness: AutonomousSourcingReadiness;
}>;

export type AutonomousSourcingHomeView = Readonly<{
  rows: readonly AutonomousSourcingRowView[];
  /** True when more Roles qualified than the page lists. */
  truncated: boolean;
}>;

/** Unavailable is never drawn as an empty list: an honest empty list is `empty`. */
export type AutonomousSourcingHomeState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingHomeView }>
  | Readonly<{ status: "empty" }>
  | Readonly<{ status: "unavailable" }>;
