import {
  autonomousSourcingPolicyDefaults,
  autonomousSourcingPolicyGroups,
  autonomousSourcingPolicySettings,
  defaultMarketSignalRulesDocument,
  marketSignalRulesDocumentKinds,
  marketSignalStrengths,
  type AutonomousSourcingPolicyGroup,
  type AutonomousSourcingPolicyIntegerSetting,
} from "@provena/domain";

import englishMessages from "../messages/en.json";

const copy = englishMessages.Product.AutonomousSourcing.settings;
const items: Readonly<Record<string, string>> = copy.items;

export type ExpectedPolicyRow = Readonly<{
  appliesAt: string;
  label: string;
  value: string;
}>;

const usd = new Intl.NumberFormat("en-US", {
  currency: "USD",
  maximumFractionDigits: 6,
  minimumFractionDigits: 2,
  style: "currency",
});
const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("en-US", {
  maximumFractionDigits: 1,
  style: "percent",
});

function counted(value: number, one: string, other: string): string {
  return `${whole.format(value)} ${value === 1 ? one : other}`;
}

function integerValue(
  setting: AutonomousSourcingPolicyIntegerSetting,
  stored: number,
): string {
  switch (setting.unit) {
    case "micro_usd":
      return usd.format(stored / 1_000_000);
    case "percent":
      return percent.format(stored / 100);
    case "days":
      return counted(stored, "day", "days");
    case "hours":
      return counted(stored, "hour", "hours");
    case "credits":
      return counted(stored, "credit", "credits");
    case "count":
      return whole.format(stored);
  }
}

/**
 * What the panel shows for one group of the seeded version, read from the domain catalogue the
 * migration's seed is tied to, in the catalogue's order.
 */
export function expectedSeedRows(
  group: AutonomousSourcingPolicyGroup,
): readonly ExpectedPolicyRow[] {
  return autonomousSourcingPolicySettings
    .filter((setting) => setting.group === group)
    .flatMap((setting): ExpectedPolicyRow[] => {
      const appliesAt = copy.appliesAt[setting.appliesAt];
      if (setting.kind === "integer") {
        const stored = autonomousSourcingPolicyDefaults[setting.key];
        if (typeof stored !== "number") throw new Error("Not a number.");
        return [
          {
            appliesAt,
            label: items[setting.key] ?? "",
            value: integerValue(setting, stored),
          },
        ];
      }
      if (setting.kind === "switch") {
        const stored = autonomousSourcingPolicyDefaults[setting.key];
        if (typeof stored !== "boolean") throw new Error("Not a switch.");
        return [
          {
            appliesAt,
            label: items[setting.key] ?? "",
            value: stored ? copy.values.on : copy.values.off,
          },
        ];
      }
      if (setting.kind === "date") {
        const stored = autonomousSourcingPolicyDefaults[setting.key];
        if (stored !== null) throw new Error("The go-live date starts unset.");
        return [
          {
            appliesAt,
            label: items[setting.key] ?? "",
            value: copy.values.unset,
          },
        ];
      }
      return [
        ...marketSignalRulesDocumentKinds.map((kind) => {
          const months = defaultMarketSignalRulesDocument.fadeMonths[kind];
          return {
            appliesAt,
            label: copy.items[`fade_${kind}`],
            value:
              months === null
                ? copy.values.noFade
                : `Fades after ${counted(months, "month", "months")}`,
          };
        }),
        ...marketSignalStrengths.map((strength) => ({
          appliesAt,
          label: copy.items[`weight_${strength}`],
          value: counted(
            defaultMarketSignalRulesDocument.weights[strength],
            "point",
            "points",
          ),
        })),
      ];
    });
}

export const policyGroups = autonomousSourcingPolicyGroups.map((group) => ({
  group,
  title: copy.groups[group].title,
}));
