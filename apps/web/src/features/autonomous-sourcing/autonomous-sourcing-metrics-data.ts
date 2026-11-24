import "server-only";

import { loadAutonomousSourcingReviewMetrics } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import {
  autonomousSourcingReviewMetricsWindowDays,
  type AutonomousSourcingReviewMetricsSplit,
  type AutonomousSourcingReviewMetricsWindow,
} from "@provena/domain";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import { loadAutonomousSourcingHomeData } from "./autonomous-sourcing-data";
import type {
  AutonomousSourcingMetricsRoleTitlesStatus,
  AutonomousSourcingMetricsState,
} from "./autonomous-sourcing-metrics-state";
import { toAutonomousSourcingMetricsView } from "./autonomous-sourcing-metrics-view-model";

const roleIdSchema = z.uuid();

/**
 * The titles of the Roles the home read lists, read apart from the figures so a failure of one
 * leaves the other. The home read lists active Roles only and cuts its list short, so a Role
 * without a title here is inactive or beyond the cut, and the page cannot tell which: it calls
 * both "Role not listed".
 */
async function readRoleTitles(): Promise<
  Readonly<{
    status: AutonomousSourcingMetricsRoleTitlesStatus;
    titles: ReadonlyMap<string, string> | null;
  }>
> {
  const home = await loadAutonomousSourcingHomeData();
  if (home.status === "unavailable") {
    return Object.freeze({ status: "unavailable", titles: null });
  }
  return Object.freeze({
    status: "ready",
    titles: new Map(
      home.status === "ready"
        ? home.view.rows.map((row) => [row.roleId, row.roleTitle] as const)
        : [],
    ),
  });
}

/**
 * The review quality figures of one Role, or of every Role when `roleId` is null, for a window
 * and a split, as of now. Memoised for the request. A failed read is `unavailable`, never a
 * table of zeros, and a Role that does not exist is `not_found`. Across Roles the Role titles
 * come from the home read, which fails on its own: the figures stay and the per-Role table
 * says its titles are unavailable.
 */
export const loadAutonomousSourcingMetricsData = cache(
  async (
    roleId: string | null,
    window: AutonomousSourcingReviewMetricsWindow,
    split: AutonomousSourcingReviewMetricsSplit,
  ): Promise<AutonomousSourcingMetricsState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    let parsedRoleId: string | null = null;
    if (roleId !== null) {
      const parsed = roleIdSchema.safeParse(roleId);
      if (!parsed.success) return Object.freeze({ status: "not_found" });
      parsedRoleId = parsed.data;
    }

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingReviewMetrics>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadAutonomousSourcingReviewMetrics(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        {
          asOf: new Date(),
          roleId: parsedRoleId,
          split,
          windowDays: autonomousSourcingReviewMetricsWindowDays(window),
        },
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
    if (result.outcome !== "loaded") {
      return Object.freeze({ status: "unavailable" });
    }

    const roleTitles =
      parsedRoleId === null
        ? await readRoleTitles()
        : Object.freeze({ status: "not_needed" as const, titles: null });
    return Object.freeze({
      roleTitles: roleTitles.status,
      status: "ready",
      view: toAutonomousSourcingMetricsView(
        window,
        result.view,
        roleTitles.titles,
      ),
    });
  },
);
