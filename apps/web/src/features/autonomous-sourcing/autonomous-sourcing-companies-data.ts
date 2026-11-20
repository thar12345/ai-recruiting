import "server-only";

import { loadAutonomousSourcingTargetList } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingCompaniesState } from "./autonomous-sourcing-companies-state";
import { toAutonomousSourcingCompaniesView } from "./autonomous-sourcing-companies-view-model";

const roleIdSchema = z.uuid();

/**
 * One Role's target companies in the planner's order. Memoised for the request.
 * A failed read is `unavailable`, never an empty list, and a Role that does not
 * exist, or an id that is not a Role id, is `not_found`.
 */
export const loadAutonomousSourcingCompaniesData = cache(
  async (roleId: string): Promise<AutonomousSourcingCompaniesState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingTargetList>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadAutonomousSourcingTargetList(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        parsedRoleId.data,
      );
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (result.outcome === "actor_forbidden") redirect("/not-authorized");
    if (result.outcome === "role_not_found") {
      return Object.freeze({ status: "not_found" });
    }
    return Object.freeze({
      status: "ready",
      view: toAutonomousSourcingCompaniesView(result.view),
    });
  },
);
