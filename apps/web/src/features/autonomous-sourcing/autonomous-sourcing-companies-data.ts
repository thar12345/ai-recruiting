import "server-only";

import {
  loadAutonomousSourcingExclusions,
  loadAutonomousSourcingTargetList,
} from "@provena/application";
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
 * One Role's target companies in the planner's order, with the exclusions that
 * cover them and the whole exclusion list. Memoised for the request. A failed read
 * of either is `unavailable`, never an empty list, and a Role that does not exist,
 * or an id that is not a Role id, is `not_found`.
 */
export const loadAutonomousSourcingCompaniesData = cache(
  async (roleId: string): Promise<AutonomousSourcingCompaniesState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    const memberActor = {
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
    };
    let database: Database | undefined;
    let list: Awaited<ReturnType<typeof loadAutonomousSourcingTargetList>>;
    let exclusions: Awaited<
      ReturnType<typeof loadAutonomousSourcingExclusions>
    >;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      list = await loadAutonomousSourcingTargetList(
        database,
        memberActor,
        parsedRoleId.data,
      );
      exclusions = await loadAutonomousSourcingExclusions(
        database,
        memberActor,
        parsedRoleId.data,
      );
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (
      list.outcome === "actor_forbidden" ||
      exclusions.outcome === "actor_forbidden"
    ) {
      redirect("/not-authorized");
    }
    if (
      list.outcome === "role_not_found" ||
      exclusions.outcome === "role_not_found"
    ) {
      return Object.freeze({ status: "not_found" });
    }
    return Object.freeze({
      status: "ready",
      view: toAutonomousSourcingCompaniesView(list.view, exclusions.view),
    });
  },
);
