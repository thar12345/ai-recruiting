import "server-only";

import {
  loadAutonomousSourcingExclusions,
  loadAutonomousSourcingTargetList,
  loadAutonomousSourcingTargetListBuild,
  loadAutonomousSourcingTargetMarketSignals,
  type LoadAutonomousSourcingTargetListBuildPortResult,
  type LoadAutonomousSourcingTargetMarketSignalsPortResult,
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
 * cover them, the whole exclusion list and the latest build of the list. Memoised
 * for the request. A failed read of the list or the exclusions is `unavailable`,
 * never an empty list. A failed read of the build only is an alert in its panel
 * beside the list: the list is never hidden because a status could not be read. The
 * market signals of the listed companies are read apart, by their target ids, and a
 * failed read of them is one alert above the list with no company drawn a score. A
 * Role that does not exist, or an id that is not a Role id, is `not_found`.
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
    let build: LoadAutonomousSourcingTargetListBuildPortResult | null = null;
    let market: LoadAutonomousSourcingTargetMarketSignalsPortResult | null =
      null;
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
      try {
        build = await loadAutonomousSourcingTargetListBuild(
          database,
          memberActor,
          parsedRoleId.data,
        );
      } catch {
        build = null;
      }
      if (list.outcome === "loaded") {
        try {
          market = await loadAutonomousSourcingTargetMarketSignals(
            database,
            memberActor,
            parsedRoleId.data,
            list.view.companies.map((company) => company.targetCompanyId),
          );
        } catch {
          market = null;
        }
      }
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
      view: toAutonomousSourcingCompaniesView(
        list.view,
        exclusions.view,
        build,
        market,
      ),
    });
  },
);
