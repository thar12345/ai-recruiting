import type { CrustCapabilityDiscoveryOutcome } from "@provena/application";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";

async function discoverA5CanaryCrustAccount(apiKey: string) {
  const { createCrustCapabilityDiscovery } =
    await import("@provena/integrations/crust");
  return createCrustCapabilityDiscovery({
    apiKey,
    fetchApi: fetch,
  }).discover({
    correlationId: "a5-canary-account-preflight",
    deadline: new Date(Date.now() + 30_000),
    tokenLimitRpm: null,
  });
}

/**
 * Two free discovery calls; a separately confirmed isolated account is required.
 * A non-zero reserve refuses any paid call while the balance is below it.
 */
export async function loadA5CanaryCrustAccount(
  maximumMilliCredits: 60 | 90 | 150 | 450,
  minimumCreditsRemaining = 0,
) {
  const { apiKey } = await loadA5SelectedWorkflowsCrustConfig();
  if (!apiKey) throw new Error("Canary configuration unavailable.");
  const discovery = await discoverA5CanaryCrustAccount(apiKey);
  const spacing = validateA5CanaryCrustAccount(
    discovery,
    maximumMilliCredits,
    minimumCreditsRemaining,
  );
  if (spacing !== null) await new Promise((done) => setTimeout(done, spacing));
  if (discovery.outcome !== "available")
    throw new Error("Canary account preflight unavailable.");
  return {
    apiKey,
    creditsRemaining: discovery.value.creditsRemaining,
    searchFields: discovery.value.inventory.endpoints.search.fields,
  };
}

/** Two free discovery calls that only read the balance after a paid canary. */
export async function readA5CanaryCrustBalance(
  apiKey: string,
): Promise<number | null> {
  const discovery = await discoverA5CanaryCrustAccount(apiKey);
  return discovery.outcome === "available"
    ? discovery.value.creditsRemaining
    : discovery.creditsRemaining;
}

/** Closed account assessment is shared by every separately bounded canary. */
export function validateA5CanaryCrustAccount(
  discovery: CrustCapabilityDiscoveryOutcome,
  maximumMilliCredits: 60 | 90 | 150 | 450,
  minimumCreditsRemaining = 0,
): number | null {
  if (
    discovery.outcome !== "available" ||
    discovery.value.inventory.endpoints.search.access !== "granted" ||
    (discovery.value.inventory.endpoints.search.effectiveRateLimitRpm ?? 0) <=
      0 ||
    discovery.value.creditsRemaining === null ||
    discovery.value.creditsRemaining * 1000 < maximumMilliCredits ||
    discovery.value.creditsRemaining < minimumCreditsRemaining ||
    discovery.receipts.some(
      (receipt) => (receipt.metadata.creditsUsed ?? 0) > 0,
    )
  )
    throw new Error("Canary account preflight unavailable.");
  const latestReceipt = discovery.receipts.at(-1);
  if (
    (latestReceipt?.metadata.retryAfterMs ?? 0) > 0 ||
    latestReceipt?.metadata.rateRemaining === 0
  )
    throw new Error("Canary account cooldown unavailable.");
  const rate = discovery.value.inventory.tokenLimitRpm;
  if (rate !== null) {
    const spacing = Math.ceil(60_000 / rate);
    if (!Number.isSafeInteger(spacing) || spacing < 1 || spacing > 60_000)
      throw new Error("Canary aggregate rate unavailable.");
    return spacing;
  }
  return null;
}
