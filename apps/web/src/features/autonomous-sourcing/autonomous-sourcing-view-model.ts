import type { AutonomousSourcingHome } from "@provena/application";
import type { AutonomousSourcingPersonaMode } from "@provena/domain";

import type { AutonomousSourcingHomeView } from "./autonomous-sourcing-state";

/**
 * The page's rows, each with the persona mode the Role runs in. A Role the read did not answer for
 * throws, so the page reads as unavailable and never draws a switch for a Role whose mode is unknown.
 */
export function toAutonomousSourcingHomeView(
  home: AutonomousSourcingHome,
  personaModes: ReadonlyMap<string, AutonomousSourcingPersonaMode>,
): AutonomousSourcingHomeView {
  return Object.freeze({
    rows: Object.freeze(
      home.roles.map((role) => {
        const personaMode = personaModes.get(role.roleId);
        if (personaMode === undefined) {
          throw new Error("Missing autonomous sourcing persona mode.");
        }
        return Object.freeze({
          companyName: role.companyName,
          enabled: role.enabled,
          lockVersion: role.lockVersion.toString(),
          personaMode,
          readiness: role.readiness,
          roleId: role.roleId,
          roleTitle: role.roleTitle,
        });
      }),
    ),
    truncated: home.truncated,
  });
}
