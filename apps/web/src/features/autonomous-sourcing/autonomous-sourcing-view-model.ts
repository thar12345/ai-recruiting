import type { AutonomousSourcingHome } from "@provena/application";

import type { AutonomousSourcingHomeView } from "./autonomous-sourcing-state";

export function toAutonomousSourcingHomeView(
  home: AutonomousSourcingHome,
): AutonomousSourcingHomeView {
  return Object.freeze({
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
