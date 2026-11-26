import type { AutonomousSourcingExclusionKind } from "@provena/domain";

/** One exclusion on the Role's list, as the Exclusions section draws it. */
export type AutonomousSourcingExclusionView = Readonly<{
  exclusionId: string;
  /** The version a later lift of the exclusion compares and sets. */
  lockVersion: number;
  displayName: string;
  /** The excluded host, which covers its subdomains. */
  domain: string | null;
  kind: AutonomousSourcingExclusionKind;
  /** The Member's reason, when they gave one. */
  note: string | null;
  /** When it was made, as an ISO time, so the view stays serialisable. */
  createdAt: string;
  /** Who added it. Null for the client company's own exclusion. */
  createdByName: string | null;
  /** False only for the client company's own exclusion. */
  liftable: boolean;
}>;

/** Why a listed company is excluded, in the words its row uses. */
export type AutonomousSourcingCompanyExclusionView = Readonly<{
  kind: AutonomousSourcingExclusionKind;
  note: string | null;
}>;

/** What the Exclusions section shows. Serialisable, for client components. */
export type AutonomousSourcingExclusionSectionView = Readonly<{
  /** The client company's own first, then the newest. */
  exclusions: readonly AutonomousSourcingExclusionView[];
  /** True when more exclusions are active than the section lists. */
  truncated: boolean;
}>;
