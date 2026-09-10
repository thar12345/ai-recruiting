import type { CrustCapabilityDiscoveryOutcome } from "@provena/application";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";

/** Two free discovery calls; a separately confirmed isolated account is required. */
export async function loadA5CanaryCrustAccount(maximumMilliCredits: 60 | 150) {
  const { apiKey } = await loadA5SelectedWorkflowsCrustConfig();
  if (!apiKey) throw new Error("Canary configuration unavailable.");
  const { createCrustCapabilityDiscovery } =
    await import("@provena/integrations/crust");
  const discovery = await createCrustCapabilityDiscovery({
    apiKey,
    fetchApi: fetch,
  }).discover({
    correlationId: "a5-canary-account-preflight",
    deadline: new Date(Date.now() + 30_000),
    tokenLimitRpm: null,
  });
  const spacing = validateA5CanaryCrustAccount(discovery, maximumMilliCredits);
  if (spacing !== null) await new Promise((done) => setTimeout(done, spacing));
  return { apiKey };
}

/** Closed account assessment is shared by every separately bounded canary. */
export function validateA5CanaryCrustAccount(
  discovery: CrustCapabilityDiscoveryOutcome,
  maximumMilliCredits: 60 | 150,
): number | null {
  if (
    discovery.outcome !== "available" ||
    discovery.value.inventory.endpoints.search.access !== "granted" ||
    (discovery.value.inventory.endpoints.search.effectiveRateLimitRpm ?? 0) <=
      0 ||
    discovery.value.creditsRemaining === null ||
    discovery.value.creditsRemaining * 1000 < maximumMilliCredits ||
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
