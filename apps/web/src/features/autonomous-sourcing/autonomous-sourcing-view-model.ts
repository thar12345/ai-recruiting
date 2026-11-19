import type { AutonomousSourcingHome } from "@provena/application";

import type { AutonomousSourcingHomeView } from "./autonomous-sourcing-state";

const microUsdPerUsd = 1_000_000;

export function toAutonomousSourcingHomeView(
  home: AutonomousSourcingHome,
): AutonomousSourcingHomeView {
  return Object.freeze({
    limits: Object.freeze({
      companiesPerCycle: home.policy.companiesPerCycle,
      cycleCapUsd: home.policy.cycleCapMicroUsd / microUsdPerUsd,
      monthlyRoleCapUsd: home.policy.monthlyRoleCapMicroUsd / microUsdPerUsd,
      profilesPerCompany: home.policy.profilesPerCompany,
    }),
    rows: Object.freeze(
      home.roles.map((role) =>
        Object.freeze({
          companyName: role.companyName,
          enabled: role.enabled,
          lockVersion: role.lockVersion.toString(),
          readiness: role.readiness,
          roleId: role.roleId,
          roleTitle: role.roleTitle,
        }),
      ),
    ),
    truncated: home.truncated,
  });
}
