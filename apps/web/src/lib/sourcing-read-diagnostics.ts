import "server-only";

import { randomUUID } from "node:crypto";
import type { ReadDiagnosticReporter } from "@provena/application";
import { contextFromHeaders } from "@provena/observability";
import { headers } from "next/headers";
import { cache } from "react";
import { sourcingReadSuccessSampleRate, webLogger } from "@/observability";

const requestEvidence = cache(async () => {
  const context = contextFromHeaders(await headers());
  // Sampling is server chosen; a caller cannot force verbose production reads.
  const sampled =
    Number.parseInt(randomUUID().slice(0, 2), 16) <
    256 * sourcingReadSuccessSampleRate;
  return { context, sampled, sqlCount: 0, handleCount: 0 };
});

/** One bounded diagnostic joins loader, request and the logger's active trace. */
export async function sourcingReadReporter(
  loaderCorrelationId?: string,
): Promise<ReadDiagnosticReporter | undefined> {
  let evidence: Awaited<ReturnType<typeof requestEvidence>>;
  try {
    evidence = await requestEvidence();
  } catch {
    return undefined;
  }
  const loaderId = loaderCorrelationId ?? randomUUID();
  return (diagnostic) => {
    if (diagnostic.outcome === "cancelled") return;
    if (diagnostic.stage === "sql") evidence.sqlCount += 1;
    if (diagnostic.stage === "handle") evidence.handleCount += 1;
    if (diagnostic.outcome === "success" && !evidence.sampled) return;
    const fields = {
      ...evidence.context,
      loader_correlation_id: loaderId,
      operation: diagnostic.operation,
      stage: diagnostic.stage,
      elapsed_ms: Math.round(diagnostic.elapsedMs * 1000) / 1000,
      outcome: diagnostic.outcome,
      category: diagnostic.category,
      code: diagnostic.code,
      schema_paths: diagnostic.schemaPaths,
      sql_count_so_far: evidence.sqlCount,
      handle_count_so_far: evidence.handleCount,
    };
    if (diagnostic.outcome === "failure")
      webLogger.error(fields, "sourcing_read");
    else webLogger.info(fields, "sourcing_read");
  };
}
