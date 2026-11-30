import "server-only";

import {
  loadAutonomousSourcingReviewQueue,
  loadAutonomousSourcingTargetMarketSignals,
  type LoadAutonomousSourcingTargetMarketSignalsPortResult,
} from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";
import { cache } from "react";
import { z } from "zod";

import { requireActiveMember } from "@/lib/auth/require-member";
import {
  candidateCompensationViewSchema,
  type CandidateCompensationView,
} from "@/features/roles/compensation-contract";

import type { AutonomousSourcingReviewState } from "./autonomous-sourcing-review-state";
import { toAutonomousSourcingReviewView } from "./autonomous-sourcing-review-view-model";

const roleIdSchema = z.uuid();

/**
 * One Role's review queue and its latest decisions. Memoised for the request. A
 * failed read is `unavailable`, never an empty queue. The market signals of the
 * companies that found the people on the cards are read apart, by their target ids: a
 * failed read of them leaves every card whole and draws no signals or score.
 */
export const loadAutonomousSourcingReviewData = cache(
  async (
    roleId: string,
    includeAboveBudget = false,
  ): Promise<AutonomousSourcingReviewState> => {
    // A redirect is control flow and must stay outside the try block.
    const actor = await requireActiveMember();
    const parsedRoleId = roleIdSchema.safeParse(roleId);
    if (!parsedRoleId.success) return Object.freeze({ status: "not_found" });

    let database: Database | undefined;
    let result: Awaited<ReturnType<typeof loadAutonomousSourcingReviewQueue>>;
    let market: LoadAutonomousSourcingTargetMarketSignalsPortResult | null =
      null;
    const compensations = new Map<string, CandidateCompensationView>();
    try {
      database = createDatabase(loadWebServerConfig().databaseUrl, {
        runtime: "web",
      });
      result = await loadAutonomousSourcingReviewQueue(
        database,
        { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
        parsedRoleId.data,
        includeAboveBudget,
      );
      if (result.outcome === "loaded") {
        try {
          const read = await database.loadCandidateCompensations({
            actorAuthUserId: actor.authUserId,
            actorMemberId: actor.id,
            roleId: parsedRoleId.data,
            resultIds: result.queue.cards.map((card) => card.resultId),
            source: "autonomous",
          });
          if (read.outcome === "loaded") {
            for (const row of read.rows) {
              compensations.set(
                row.resultId,
                candidateCompensationViewSchema.parse({
                  status: row.status,
                  estimate: row.estimate,
                  estimatedAt: row.estimatedAt,
                }),
              );
            }
          }
        } catch {
          // A failed estimate read leaves the candidate available for a decision.
        }
        try {
          market = await loadAutonomousSourcingTargetMarketSignals(
            database,
            { actorAuthUserId: actor.authUserId, actorMemberId: actor.id },
            parsedRoleId.data,
            [
              ...new Set(
                result.queue.cards.map((card) => card.company.targetCompanyId),
              ),
            ],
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

    if (result.outcome === "actor_forbidden") redirect("/not-authorized");
    if (result.outcome === "role_not_found") {
      return Object.freeze({ status: "not_found" });
    }
    const view = toAutonomousSourcingReviewView(
      parsedRoleId.data,
      result.queue,
      new Date(),
      market,
    );
    return Object.freeze({
      status: "ready",
      view: {
        ...view,
        cards: view.cards.map((card) => ({
          ...card,
          compensation: compensations.get(card.resultId) ?? null,
        })),
      },
    });
  },
);
