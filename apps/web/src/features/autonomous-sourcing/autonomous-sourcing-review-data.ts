import "server-only";

import { loadAutonomousSourcingReviewQueue } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type { AutonomousSourcingReviewState } from "./autonomous-sourcing-review-state";
import { toAutonomousSourcingReviewView } from "./autonomous-sourcing-review-view-model";

const roleIdSchema = z.uuid();

/**
 * One Role's review queue and its latest decisions. Memoised for the request. A
 * failed read is `unavailable`, never an empty queue.
 */
export const loadAutonomousSourcingReviewData = cache(
  async (roleId: string): Promise<AutonomousSourcingReviewState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingReviewQueue>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadAutonomousSourcingReviewQueue(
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
      view: toAutonomousSourcingReviewView(
        parsedRoleId.data,
        result.queue,
        new Date(),
      ),
    });
  },
);
