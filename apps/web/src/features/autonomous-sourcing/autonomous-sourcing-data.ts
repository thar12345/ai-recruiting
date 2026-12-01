import "server-only";

import {
  loadAutonomousSourcingHome,
  loadAutonomousSourcingPersonaModes,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingHomeState } from "./autonomous-sourcing-state";
import { toAutonomousSourcingHomeView } from "./autonomous-sourcing-view-model";

/** The active Roles with their switches. A failed read is `unavailable`, never an empty list. */
export async function loadAutonomousSourcingHomeData(): Promise<AutonomousSourcingHomeState> {
  // A redirect is control flow and must stay outside the try block.
  const actor = await requireActiveMember();
  let database: Database | undefined;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    const member = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    const result = await loadAutonomousSourcingHome(database, member);
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    if (result.home.roles.length === 0) {
      return Object.freeze({ status: "empty" });
    }
    const modes = await loadAutonomousSourcingPersonaModes(
      database,
      member,
      result.home.roles.map((role) => role.roleId),
    );
    if (modes.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    return Object.freeze({
      status: "ready",
      view: toAutonomousSourcingHomeView(result.home, modes.modes),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
