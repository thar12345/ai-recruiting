import type { AutonomousSourcingCurrentPolicy } from "@provena/application";
import {
  autonomousSourcingPolicyGroups,
  autonomousSourcingPolicySettings,
  marketSignalRulesDocumentKinds,
  marketSignalStrengths,
  type AutonomousSourcingPolicyIntegerSetting,
  type AutonomousSourcingPolicyUnit,
} from "@provena/domain";

import type {
  AutonomousSourcingPolicyGroupView,
  AutonomousSourcingPolicyItemId,
  AutonomousSourcingPolicyRowView,
  AutonomousSourcingPolicyValueView,
  AutonomousSourcingPolicyView,
} from "./autonomous-sourcing-policy-state";

const microUsdPerUsd = 1_000_000;
const percentPerWhole = 100;

/**
 * Each setting outside the rules document gets its own row, as do the fades and weights the
 * document stores. Talent Intelligence manages its fades separately.
 */
export const autonomousSourcingPolicyItemIds: ReadonlySet<string> = new Set([
  ...autonomousSourcingPolicySettings
    .filter((setting) => setting.kind !== "rules")
    .map((setting) => setting.key),
  ...marketSignalRulesDocumentKinds.map((kind) => `fade_${kind}`),
  ...marketSignalStrengths.map((strength) => `weight_${strength}`),
]);

/** The set above names exactly the labels of the catalogue; this module's test checks it. */
function isItemId(id: string): id is AutonomousSourcingPolicyItemId {
  return autonomousSourcingPolicyItemIds.has(id);
}

function itemId(id: string): AutonomousSourcingPolicyItemId {
  if (!isItemId(id)) throw new Error("Unknown autonomous sourcing policy row.");
  return id;
}

const unitKinds = {
  count: "count",
  credits: "credits",
  days: "days",
  hours: "hours",
  micro_usd: "money",
  percent: "percent",
} as const satisfies Record<
  AutonomousSourcingPolicyUnit,
  AutonomousSourcingPolicyValueView["kind"]
>;

function integerValue(
  setting: AutonomousSourcingPolicyIntegerSetting,
  stored: number,
): AutonomousSourcingPolicyValueView {
  const kind = unitKinds[setting.unit];
  if (kind === "money") {
    return Object.freeze({ kind, value: stored / microUsdPerUsd });
  }
  if (kind === "percent") {
    return Object.freeze({ kind, value: stored / percentPerWhole });
  }
  return Object.freeze({ kind, value: stored });
}

function row(
  id: string,
  value: AutonomousSourcingPolicyValueView,
  setting: Readonly<{
    appliesAt: AutonomousSourcingPolicyRowView["appliesAt"];
  }>,
): AutonomousSourcingPolicyRowView {
  return Object.freeze({
    appliesAt: setting.appliesAt,
    id: itemId(id),
    value,
  });
}

function settingRows(
  policy: AutonomousSourcingCurrentPolicy,
  setting: (typeof autonomousSourcingPolicySettings)[number],
): readonly AutonomousSourcingPolicyRowView[] {
  if (setting.kind === "integer") {
    const stored = policy.settings[setting.key];
    if (stored === undefined) throw new Error("Missing policy setting.");
    return [row(setting.key, integerValue(setting, stored), setting)];
  }
  if (setting.kind === "switch") {
    const stored = policy.switchSettings[setting.key];
    if (stored === undefined) throw new Error("Missing policy setting.");
    return [
      row(setting.key, Object.freeze({ kind: stored ? "on" : "off" }), setting),
    ];
  }
  if (setting.kind === "date") {
    const stored = policy.dateSettings[setting.key];
    if (stored === undefined) throw new Error("Missing policy setting.");
    return [
      row(
        setting.key,
        stored === null
          ? Object.freeze({ kind: "unset" as const })
          : Object.freeze({ kind: "date" as const, value: stored }),
        setting,
      ),
    ];
  }
  const rules = policy.marketSignalRules;
  return [
    ...marketSignalRulesDocumentKinds.map((kind) => {
      const months = rules.fadeMonths[kind];
      return row(
        `fade_${kind}`,
        months === null
          ? Object.freeze({ kind: "noFade" as const })
          : Object.freeze({ kind: "fadeMonths" as const, value: months }),
        setting,
      );
    }),
    ...marketSignalStrengths.map((strength) =>
      row(
        `weight_${strength}`,
        Object.freeze({
          kind: "weight" as const,
          value: rules.weights[strength],
        }),
        setting,
      ),
    ),
  ];
}

/**
 * The settings in force, grouped as the catalogue groups them, each row in the catalogue's order.
 * Every setting the catalogue lists has a row, so a setting added to the catalogue without a label
 * fails here rather than going unshown.
 */
export function toAutonomousSourcingPolicyView(
  policy: AutonomousSourcingCurrentPolicy,
  weekTimeZone: string,
): AutonomousSourcingPolicyView {
  const groups: readonly AutonomousSourcingPolicyGroupView[] =
    autonomousSourcingPolicyGroups.map((group) =>
      Object.freeze({
        group,
        rows: Object.freeze(
          autonomousSourcingPolicySettings
            .filter((setting) => setting.group === group)
            .flatMap((setting) => settingRows(policy, setting)),
        ),
      }),
    );
  return Object.freeze({
    changedAt: policy.changedAt.toISOString(),
    groups: Object.freeze(groups),
    isDefault: policy.origin === "migration",
    reason: policy.reason,
    versionNumber: policy.versionNumber,
    weekTimeZone,
  });
}
