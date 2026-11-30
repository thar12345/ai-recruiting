import "server-only";

import {
  loadMarketCompanySignals,
  loadMarketOpennessForFunctionForMember,
  loadMarketSignalsOverview,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import type { MarketSignalFunctionKey } from "@provena/domain";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";

import type {
  MarketCompanyState,
  MarketSignalsOverviewState,
  MarketTeamOpennessState,
} from "./market-signals-state";
import {
  toMarketCompanyView,
  toMarketSignalsOverviewView,
  toMarketTeamOpennessView,
} from "./market-signals-view-model";

const marketCompanyIdSchema = z.uuid();

/**
 * The tracked companies with their live signals and score, and the signals that changed today.
 * Memoised for the request. A failed read is `unavailable`, never an empty list, and a refused
 * Member is sent to the not-authorized page.
 */
export const loadMarketSignalsOverviewData = cache(
  async (): Promise<MarketSignalsOverviewState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadMarketSignalsOverview>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadMarketSignalsOverview(database, {
        actorAuthUserId: actor.authUserId,
        actorMemberId: actor.id,
      });
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (result.outcome === "actor_forbidden") redirect("/not-authorized");
    return Object.freeze({
      status: "ready",
      view: toMarketSignalsOverviewView(result.overview),
    });
  },
);

/**
 * One company, tracked or dormant. Memoised for the request. An id that is not a uuid is
 * `not_found` and opens no database; a company that does not exist is `not_found`; a failed read
 * is `unavailable`.
 */
export const loadMarketCompanyData = cache(
  async (marketCompanyId: string): Promise<MarketCompanyState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedId = marketCompanyIdSchema.safeParse(marketCompanyId);
    if (!parsedId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadMarketCompanySignals>>;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadMarketCompanySignals(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        parsedId.data,
      );
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (result.outcome === "actor_forbidden") redirect("/not-authorized");
    if (result.outcome === "not_found") {
      return Object.freeze({ status: "not_found" });
    }
    return Object.freeze({
      status: "ready",
      view: toMarketCompanyView(result.company, new Date()),
    });
  },
);

/**
 * How open one company is for a role on the chosen team. Memoised for the request. No team chosen
 * is `not_chosen` and opens no database. A refused or malformed request and a failed read are
 * `unavailable`, never a score of zero, and a refused Member is sent to the not-authorized page.
 */
export const loadMarketTeamOpennessData = cache(
  async (
    marketCompanyId: string,
    team: MarketSignalFunctionKey | null,
  ): Promise<MarketTeamOpennessState> => {
    if (team === null) return Object.freeze({ status: "not_chosen" });
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedId = marketCompanyIdSchema.safeParse(marketCompanyId);
    if (!parsedId.success) return Object.freeze({ status: "unavailable" });

    let database: Database | undefined;
    let result: Awaited<
      ReturnType<typeof loadMarketOpennessForFunctionForMember>
    >;
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadMarketOpennessForFunctionForMember(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        { functionKey: team, marketCompanyIds: [parsedId.data] },
      );
    } catch {
      return Object.freeze({ status: "unavailable" });
    } finally {
      await database?.close().catch(() => undefined);
    }

    if (result.outcome === "actor_forbidden") redirect("/not-authorized");
    if (result.outcome === "invalid_request") {
      return Object.freeze({ status: "unavailable" });
    }
    const answer = result.companies[0];
    const view = answer === undefined ? null : toMarketTeamOpennessView(answer);
    return view === null
      ? Object.freeze({ status: "unavailable" })
      : Object.freeze({ status: "ready", view });
  },
);
