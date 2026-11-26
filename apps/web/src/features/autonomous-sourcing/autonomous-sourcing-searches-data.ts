import "server-only";

import { loadAutonomousSourcingSearches } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingSearchesState } from "./autonomous-sourcing-searches-state";
import { toAutonomousSourcingSearchesView } from "./autonomous-sourcing-searches-view-model";

const roleIdSchema = z.uuid();

/**
 * One Role's personas for its latest cycle. Memoised for the request. A failed
 * read is `unavailable`, never an empty list.
 */
export const loadAutonomousSourcingSearchesData = cache(
  async (roleId: string): Promise<AutonomousSourcingSearchesState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingSearches>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadAutonomousSourcingSearches(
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
      view: toAutonomousSourcingSearchesView(result.view),
    });
  },
);
