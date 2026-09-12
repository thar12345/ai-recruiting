import "server-only";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  strategyPoolProbeResponseSchema,
  type StrategyPoolProbeRequest,
  type StrategyPoolProbeResponse,
} from "@provena/contracts";

const unavailable: StrategyPoolProbeResponse = Object.freeze({
  outcome: "unavailable",
  totalCount: null,
  observedAt: null,
  routes: [],
});

/** IDs only cross this boundary; the compiled request stays in workflows. */
export async function requestStrategyPoolProbe(
  input: StrategyPoolProbeRequest,
): Promise<StrategyPoolProbeResponse> {
  try {
    const config = loadWebServerConfig();
    const response = await fetch(
      new URL(
        "/api/internal/strategy-pool-probe",
        config.workflowsInternalBaseUrl,
      ),
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(55_000),
        headers: {
          authorization: `Bearer ${config.internalServiceToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
      },
    );
    if (response.ok) {
      const parsed = strategyPoolProbeResponseSchema.safeParse(
        await response.json(),
      );
      if (parsed.success) return parsed.data;
    }
  } catch {
    /* The estimate stays unavailable; no provider error crosses. */
  }
  return unavailable;
}
