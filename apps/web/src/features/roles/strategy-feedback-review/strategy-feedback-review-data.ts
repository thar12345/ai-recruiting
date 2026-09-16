import "server-only";

import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";

import { randomUUID } from "node:crypto";

import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { redirect } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

import { strategyFeedbackReviewStore } from "./strategy-feedback-review-bridge";

/** Load only the protected, bounded feedback-review projection for this Role. */
export async function loadStrategyFeedbackReviewPanelData(roleId: string) {
  const actor = await requireActiveMember();
  let database: Database | undefined;
  let result: Awaited<
    ReturnType<
      ReturnType<
        typeof strategyFeedbackReviewStore
      >["loadStrategyFeedbackReview"]
    >
  >;
  try {
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
      readDiagnostics: await sourcingReadReporter(),
    });
    result = await strategyFeedbackReviewStore(
      database,
    ).loadStrategyFeedbackReview({
      actorAuthUserId: actor.authUserId,
      actorMemberId: actor.id,
      roleId,
    });
  } catch {
    return Object.freeze({ outcome: "unavailable" as const });
  } finally {
    await database?.close().catch(() => undefined);
  }
  if (result.outcome === "forbidden") redirect("/not-authorized");
  if (result.outcome !== "ready") return result;
  return Object.freeze({
    actionIdempotencyKeys: Object.freeze(
      Object.fromEntries(
        result.workspace.reviews.map(({ reviewId }) => [
          reviewId,
          Object.freeze({ accept: randomUUID(), reject: randomUUID() }),
        ]),
      ),
    ),
    outcome: "ready" as const,
    requestIdempotencyKey: randomUUID(),
    workspace: result.workspace,
  });
}
