import "server-only";

import {
  loadAutonomousSourcingAdvance,
  loadAutonomousSourcingPersonaModes,
  loadAutonomousSourcingRole,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingRoleState } from "./autonomous-sourcing-role-state";
import { toAutonomousSourcingRoleView } from "./autonomous-sourcing-role-view-model";

const roleIdSchema = z.uuid();

/**
 * One Role's cycle state and what the engine is doing for it. Memoised for the
 * request, so the layout and the page it wraps share one read. A failed read of
 * either is `unavailable`, never an empty page.
 */
export const loadAutonomousSourcingRoleData = cache(
  async (roleId: string): Promise<AutonomousSourcingRoleState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingRole>>;
    let advance: Awaited<ReturnType<typeof loadAutonomousSourcingAdvance>>;
    let modes: Awaited<ReturnType<typeof loadAutonomousSourcingPersonaModes>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      const member = {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      };
      result = await loadAutonomousSourcingRole(
        database,
        member,
        parsedRoleId.data,
      );
      advance = await loadAutonomousSourcingAdvance(
        database,
        member,
        parsedRoleId.data,
      );
      modes = await loadAutonomousSourcingPersonaModes(database, member, [
        parsedRoleId.data,
      ]);
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (
      result.outcome === "actor_forbidden" ||
      advance.outcome === "actor_forbidden" ||
      modes.outcome === "actor_forbidden"
    ) {
      redirect("/not-authorized");
    }
    if (
      result.outcome === "role_not_found" ||
      advance.outcome === "role_not_found"
    ) {
      return Object.freeze({ status: "not_found" });
    }
    // A Role without a mode is never drawn as a per-company Role: its controls would start work the
    // other engine owns.
    if (modes.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }
    const personaMode = modes.modes.get(parsedRoleId.data);
    if (personaMode === undefined)
      return Object.freeze({ status: "unavailable" });
    return Object.freeze({
      status: "ready",
      view: toAutonomousSourcingRoleView(
        result.view,
        advance.view,
        personaMode,
      ),
    });
  },
);
