import "server-only";

import {
  loadAutonomousSourcingOutcomeMetrics,
  loadAutonomousSourcingReviewMetrics,
} from "@provena/application";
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
  AutonomousSourcingOutcomeState,
} from "./autonomous-sourcing-metrics-state";
import { toAutonomousSourcingMetricsView } from "./autonomous-sourcing-metrics-view-model";
import { toAutonomousSourcingOutcomeMetricsView } from "./autonomous-sourcing-outcome-metrics-view-model";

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

type ReviewResult = Awaited<
  ReturnType<typeof loadAutonomousSourcingReviewMetrics>
>;
type OutcomeResult = Awaited<
  ReturnType<typeof loadAutonomousSourcingOutcomeMetrics>
>;

/** A read that failed is nothing: the other read is not touched by it. */
async function settle<T>(read: () => Promise<T>): Promise<T | undefined> {
  try {
    return await read();
  } catch {
    return undefined;
  }
}

/**
 * The review quality figures and the cost and outcome figures of one Role, or of every Role when
 * `roleId` is null, for a window and a split, as of now. Memoised for the request. The two reads
 * run side by side and each fails on its own: a failed review read is `unavailable` and never a
 * table of zeros, and a failed outcome read leaves the review figures and is unavailable in its
 * own sections only. A Role that does not exist is `not_found`. The outcome read is not split.
 * Across Roles the Role titles come from the home read, which fails on its own: the figures stay
 * and the per-Role tables say their titles are unavailable.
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
    let review: ReviewResult | undefined;
    let outcome: OutcomeResult | undefined;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      const member = {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      };
      const asOf = new Date();
      const windowDays = autonomousSourcingReviewMetricsWindowDays(window);
      const handle = database;
      [review, outcome] = await Promise.all([
        settle(() =>
          loadAutonomousSourcingReviewMetrics(handle, member, {
            asOf,
            roleId: parsedRoleId,
            split,
            windowDays,
          }),
        ),
        settle(() =>
          loadAutonomousSourcingOutcomeMetrics(handle, member, {
            asOf,
            roleId: parsedRoleId,
            windowDays,
          }),
        ),
      ]);
    } catch {
      review = undefined;
      outcome = undefined;
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (
      review?.outcome === "actor_forbidden" ||
      outcome?.outcome === "actor_forbidden"
    ) {
      redirect("/not-authorized");
    }
    if (review?.outcome === "role_not_found") {
      return Object.freeze({ status: "not_found" });
    }

    const loadedReview = review?.outcome === "loaded" ? review : null;
    const loadedOutcome = outcome?.outcome === "loaded" ? outcome : null;
    const roleTitles =
      parsedRoleId === null && (loadedReview !== null || loadedOutcome !== null)
        ? await readRoleTitles()
        : Object.freeze({ status: "not_needed" as const, titles: null });
    const outcomeState: AutonomousSourcingOutcomeState =
      loadedOutcome === null
        ? Object.freeze({ status: "unavailable" })
        : Object.freeze({
            roleTitles: roleTitles.status,
            status: "ready",
            view: toAutonomousSourcingOutcomeMetricsView(
              window,
              loadedOutcome.view,
              roleTitles.titles,
            ),
          });
    if (loadedReview === null) {
      return Object.freeze({ outcome: outcomeState, status: "unavailable" });
    }
    return Object.freeze({
      outcome: outcomeState,
      roleTitles: roleTitles.status,
      status: "ready",
      view: toAutonomousSourcingMetricsView(
        window,
        loadedReview.view,
        roleTitles.titles,
      ),
    });
  },
);
