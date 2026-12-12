import "server-only";

import {
  loadAutonomousSourcingPolicy,
  loadAutonomousSourcingWeekRule,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingPolicyState } from "./autonomous-sourcing-policy-state";
import { toAutonomousSourcingPolicyView } from "./autonomous-sourcing-policy-view-model";

/**
 * The settings in force and the time zone the approval week runs on, read on their own so that a
 * failure here never blanks the Roles beside it. A failed or refused read is `unavailable`, never
 * default or empty values.
 */
export async function loadAutonomousSourcingPolicyData(): Promise<AutonomousSourcingPolicyState> {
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
    const result = await loadAutonomousSourcingPolicy(database, member);
    const week = await loadAutonomousSourcingWeekRule(database, member);
    // Either read failing is `unavailable`: the panel never draws the settings without the week they
    // are counted in.
    if (result.outcome !== "loaded" || week.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    return Object.freeze({
      status: "ready",
      view: toAutonomousSourcingPolicyView(result.policy, week.timeZone),
    });
  } catch {
    return Object.freeze({ status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
