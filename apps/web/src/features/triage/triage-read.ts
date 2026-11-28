import "server-only";

import { randomUUID } from "node:crypto";

import { diagnoseReadFailure, type TriageActor } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase, type Database } from "@provena/database";
import { unstable_rethrow } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";
import { sourcingReadReporter } from "@/lib/sourcing-read-diagnostics";
import { webLogger } from "@/observability";

import type { TriageRegionData } from "./view-model";

export type TriageReadOperation =
  | "badge"
  | "counts"
  | "inbox"
  | "linkedin_review"
  | "linkedin_reviews"
  | "thread";

const readStages = {
  actor: "auth",
  configuration: "handle",
  read: "loader",
} as const;

type Unavailable = Extract<TriageRegionData<never>, { status: "unavailable" }>;

/** A read that answered with a refusal the region cannot draw. */
export function triageReadRefused(
  operation: TriageReadOperation,
  outcome: string,
): Unavailable {
  const correlationId = randomUUID();
  webLogger.warn(
    { correlation_id: correlationId, operation, outcome },
    "triage_read_refused",
  );
  return Object.freeze({ correlationId, status: "unavailable" });
}

/**
 * One region's read. It never throws: a Next.js redirect from the Member guard
 * is rethrown as control flow, and every other failure becomes `unavailable`
 * with a correlation id logged beside the stage and the content-free category
 * `diagnoseReadFailure` classifies, never the error itself.
 */
export async function runTriageRead<Result>(
  operation: TriageReadOperation,
  read: (database: Database, actor: TriageActor) => Promise<Result>,
): Promise<Result | Unavailable> {
  let database: Database | undefined;
  let failureStage: "actor" | "configuration" | "read" = "actor";
  const diagnostics = await sourcingReadReporter();
  const startedAt = performance.now();
  try {
    const member = await requireActiveMember();
    failureStage = "configuration";
    database = createDatabase(loadWebServerConfig().databaseUrl, {
      readDiagnostics: diagnostics,
      runtime: "web",
    });
    failureStage = "read";
    return await read(database, {
      actorAuthUserId: member.authUserId,
      actorMemberId: member.id,
    });
  } catch (error) {
    unstable_rethrow(error);
    const correlationId = randomUUID();
    const { diagnostic } = diagnoseReadFailure(
      error,
      diagnostics,
      `triage_${operation}`,
      readStages[failureStage],
      startedAt,
    );
    webLogger.error(
      {
        category: diagnostic.category,
        code: diagnostic.code,
        correlation_id: correlationId,
        failure_stage: failureStage,
        operation,
      },
      "triage_read_failed",
    );
    return Object.freeze({ correlationId, status: "unavailable" });
  } finally {
    await database?.close().catch(() => undefined);
  }
}
