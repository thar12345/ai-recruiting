import type {
  AutonomousSourcingPolicyAppliesAt,
  AutonomousSourcingPolicyGroup,
} from "@provena/domain";

import type englishMessages from "../../../messages/en.json";

/** A row's label in the catalogue: a setting's column name, or one number of the market signal rules. */
export type AutonomousSourcingPolicyItemId =
  keyof typeof englishMessages.Product.AutonomousSourcing.settings.items;

/** A value in the unit the page shows it in; the page formats it. */
export type AutonomousSourcingPolicyValueView =
  | Readonly<{
      kind:
        | "money"
        | "count"
        | "percent"
        | "days"
        | "hours"
        | "credits"
        | "fadeMonths"
        | "weight";
      /** US dollars for money, a fraction for a percent, the stored number otherwise. */
      value: number;
    }>
  /** A calendar day as `YYYY-MM-DD`, shown as written so no time zone can move it. */
  | Readonly<{ kind: "date"; value: string }>
  | Readonly<{ kind: "noFade" | "on" | "off" | "unset" }>;

export type AutonomousSourcingPolicyRowView = Readonly<{
  id: AutonomousSourcingPolicyItemId;
  value: AutonomousSourcingPolicyValueView;
  appliesAt: AutonomousSourcingPolicyAppliesAt;
}>;

export type AutonomousSourcingPolicyGroupView = Readonly<{
  group: AutonomousSourcingPolicyGroup;
  rows: readonly AutonomousSourcingPolicyRowView[];
}>;

/** The settings in force, as the Beta home shows them. Serialisable, for a client component. */
export type AutonomousSourcingPolicyView = Readonly<{
  versionNumber: number;
  /** The seeded version is shown as the default settings and carries no reason. */
  isDefault: boolean;
  /** When the version was written, as an ISO timestamp; shown as a UTC date. */
  changedAt: string;
  /** The operator's plain-text reason; null for the seeded version. */
  reason: string | null;
  groups: readonly AutonomousSourcingPolicyGroupView[];
  /** The IANA time zone the approval weeks of the weekly target run on: the sending policy's. */
  weekTimeZone: string;
}>;

/** An unreadable policy is never drawn as empty or default values. */
export type AutonomousSourcingPolicyState =
  | Readonly<{ status: "ready"; view: AutonomousSourcingPolicyView }>
  | Readonly<{ status: "unavailable" }>;
