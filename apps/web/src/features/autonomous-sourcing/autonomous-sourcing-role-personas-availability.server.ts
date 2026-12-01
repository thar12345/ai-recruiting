import "server-only";

import { loadWebServerConfig } from "@provena/config/web-server";

/**
 * `AUTONOMOUS_SOURCING_ROLE_PERSONAS_ENABLED` as the web runtime reads it. It is exact `"1"`, and
 * unreadable configuration keeps it closed. While it is closed the move to the Role personas mode is
 * refused before the database is reached.
 */
export function autonomousSourcingRolePersonasEnabled(): boolean {
  try {
    return loadWebServerConfig().autonomousSourcingRolePersonasEnabled;
  } catch {
    return false;
  }
}
