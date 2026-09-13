import "server-only";
import { loadWebServerConfig } from "@provena/config/web-server";
import {
  strategyIndexedPreflightResponseSchema,
  type StrategyIndexedPreflightRequest,
  type StrategyIndexedPreflightResponse,
} from "@provena/contracts";

/** IDs only cross this boundary; provider literals are loaded in workflows. */
export async function requestStrategyIndexedPreflight(
  input: StrategyIndexedPreflightRequest,
): Promise<StrategyIndexedPreflightResponse> {
  try {
    const config = loadWebServerConfig();
    const response = await fetch(
      new URL(
        "/api/internal/strategy-preflight",
        config.workflowsInternalBaseUrl,
      ),
      {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        // Longer than the workflows action budget, which waits out cooldowns.
        signal: AbortSignal.timeout(175_000),
        headers: {
          authorization: `Bearer ${config.internalServiceToken}`,
          "content-type": "application/json",
        },
        body: JSON.stringify(input),
      },
    );
    if (response.ok) {
      const parsed = strategyIndexedPreflightResponseSchema.safeParse(
        await response.json(),
      );
      if (parsed.success) return parsed.data;
    }
  } catch {
    /* Readiness stays unavailable; no literal or provider error crosses. */
  }
  return {
    outcome: "unavailable",
    checkedCount: 0,
    remainingCount: null,
    retryAfterSeconds: null,
  };
}
