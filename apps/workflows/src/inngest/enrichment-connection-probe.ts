import {
  evaluateEnrichmentDiscoveryRequestTiming,
  isEnrichmentAdmissionProofCurrent,
  parseEnrichmentDiscoveryProbeLease,
  parseLatchEnrichmentDiscoveryBilling,
  parseLatchEnrichmentDiscoveryBillingResult,
  parseReserveEnrichmentDiscoveryProbe,
  parseReserveEnrichmentDiscoveryProbeResult,
  parseSettleCrustCapabilityProbe,
  parseSettleEnrichmentDiscoveryProbeResult,
  projectCrustCapabilityDiscoveryObservation,
  type CrustCapabilityDiscoveryPort,
  type CrustCapabilityDiscoveryProbePort,
  type EnrichmentDiscoveryProbeLease,
  type ReserveEnrichmentDiscoveryProbe,
  type ReserveEnrichmentDiscoveryProbeResult,
  type SettleCrustCapabilityProbe,
} from "@provena/application";

export interface EnrichmentConnectionProbeSteps {
  run(id: string, operation: () => Promise<unknown>): Promise<unknown>;
}

export type EnrichmentConnectionProbeResult =
  | Exclude<ReserveEnrichmentDiscoveryProbeResult, { outcome: "admitted" }>
  | Readonly<{
      outcome: "recorded";
      observation: CrustSettlement["observation"];
    }>
  | Readonly<{ outcome: "billing_stopped" }>;

type CrustSettlement = SettleCrustCapabilityProbe;

type Evidence = Readonly<{
  outcome: "observed";
  lease: EnrichmentDiscoveryProbeLease;
  settlement: CrustSettlement;
}>;

type ObservationStep =
  | Evidence
  | Exclude<ReserveEnrichmentDiscoveryProbeResult, { outcome: "admitted" }>;

function record(
  input: unknown,
  keys: readonly string[],
): input is Record<string, unknown> {
  return (
    typeof input === "object" &&
    input !== null &&
    !Array.isArray(input) &&
    Object.keys(input).length === keys.length &&
    keys.every((key) => Object.hasOwn(input, key))
  );
}

function parseEvidence(
  input: unknown,
  command: ReserveEnrichmentDiscoveryProbe,
): Evidence | null {
  if (
    !record(input, ["outcome", "lease", "settlement"]) ||
    input.outcome !== "observed"
  )
    return null;
  const lease = parseEnrichmentDiscoveryProbeLease(input.lease);
  const settlement = parseSettleCrustCapabilityProbe(input.settlement);
  return lease !== null &&
    settlement !== null &&
    lease.probeToken === command.probeToken &&
    settlement.probeToken === command.probeToken &&
    settlement.correlationId === command.correlationId &&
    settlement.connectionId === lease.connectionId &&
    settlement.observation.accountObservation.observedAt === lease.startedAt
    ? { outcome: "observed", lease, settlement }
    : null;
}

async function observe(
  store: CrustCapabilityDiscoveryProbePort,
  discovery: CrustCapabilityDiscoveryPort,
  command: ReserveEnrichmentDiscoveryProbe,
  now: () => Date,
): Promise<ObservationStep> {
  // SQL repeats this timing check after its connection lock and checks its watermark.
  // A callback older than its request window cannot obtain another network lease.
  if (
    evaluateEnrichmentDiscoveryRequestTiming(command, null, now()) !== "fresh"
  )
    return { outcome: "stale" };
  let reserved: ReserveEnrichmentDiscoveryProbeResult | null;
  try {
    reserved = parseReserveEnrichmentDiscoveryProbeResult(
      await store.reserveCrustCapabilityProbe(command),
      command,
      now(),
    );
  } catch {
    return { outcome: "unavailable" };
  }
  if (reserved === null) return { outcome: "unavailable" };
  if (reserved.outcome !== "admitted") return reserved;
  const lease = reserved.lease;
  // Sample again immediately before HTTP, including time spent validating the reply.
  const checked = parseReserveEnrichmentDiscoveryProbeResult(
    reserved,
    command,
    now(),
  );
  if (checked?.outcome !== "admitted") return { outcome: "stale" };
  const deadline = new Date(
    Math.min(now().valueOf() + 10_000, Date.parse(lease.expiresAt) - 1),
  );
  if (
    !Number.isFinite(deadline.valueOf()) ||
    deadline.valueOf() <= now().valueOf()
  )
    return { outcome: "stale" };
  let raw: unknown;
  try {
    // CE02 owns cancellation and the total <=10s transport deadline. No SDK or local retry.
    raw = await discovery.discover({
      correlationId: command.correlationId,
      deadline,
      tokenLimitRpm: lease.tokenLimitRpm,
    });
  } catch {
    raw = {
      outcome: "failed",
      errorCode: "provider_unavailable",
      observedInventory: null,
      creditsRemaining: null,
      receipts: [],
    };
  }
  const observation = projectCrustCapabilityDiscoveryObservation(
    raw,
    lease.startedAt,
  );
  if (observation === null) return { outcome: "unavailable" };
  const settlement = parseSettleCrustCapabilityProbe({
    connectionId: lease.connectionId,
    probeToken: command.probeToken,
    correlationId: command.correlationId,
    observation,
  });
  if (settlement === null) return { outcome: "unavailable" };
  return { outcome: "observed", lease, settlement };
}

/**
 * Shared parent/cron coordinator behind protected M5 admission. Only the
 * first sensitive step can call CE02; every subsequent step receives validated,
 * content-free evidence and can retry without network. If that first step loses
 * its result, its stable token cannot reserve again and the lease becomes unknown.
 */
export async function probeEnrichmentConnection(
  store: CrustCapabilityDiscoveryProbePort,
  discovery: CrustCapabilityDiscoveryPort,
  steps: EnrichmentConnectionProbeSteps,
  correlationId: string,
  dependencies: Readonly<{ createProbeToken: () => string; now: () => Date }>,
): Promise<EnrichmentConnectionProbeResult> {
  const command = parseReserveEnrichmentDiscoveryProbe(
    await steps.run("checkpoint-crust-probe-request", async () => {
      const now = dependencies.now();
      return Number.isFinite(now.valueOf())
        ? parseReserveEnrichmentDiscoveryProbe({
            probeToken: dependencies.createProbeToken(),
            correlationId,
            requestedAt: now.toISOString(),
          })
        : null;
    }),
  );
  if (command === null || command.correlationId !== correlationId)
    return { outcome: "unavailable" };
  const checkpoint = await steps.run("reserve-and-observe-crust", () =>
    observe(store, discovery, command, dependencies.now),
  );
  const evidence = parseEvidence(checkpoint, command);
  if (evidence === null) {
    const decision = parseReserveEnrichmentDiscoveryProbeResult(
      checkpoint,
      command,
      dependencies.now(),
    );
    return decision !== null && decision.outcome !== "admitted"
      ? decision
      : { outcome: "unavailable" };
  }
  const billing =
    evidence.settlement.observation.accountObservation.billingEvidence;
  if (billing !== null) {
    const latch = parseLatchEnrichmentDiscoveryBilling({
      ...billing,
      connectionId: evidence.lease.connectionId,
      correlationId: command.correlationId,
    });
    if (latch === null) return { outcome: "unavailable" };
    const latched = parseLatchEnrichmentDiscoveryBillingResult(
      await steps.run("latch-crust-discovery-billing", async () => {
        try {
          const result = parseLatchEnrichmentDiscoveryBillingResult(
            await store.latchEnrichmentDiscoveryBilling(latch),
          );
          if (result !== null && result.outcome !== "unavailable")
            return result;
        } catch {
          /* Provider/database diagnostics never enter workflow history. */
        }
        throw new Error("enrichment_discovery_billing_unavailable");
      }),
    );
    if (latched === null || latched.outcome === "unavailable")
      throw new Error("enrichment_discovery_billing_unavailable");
    if (latched.outcome === "revoked") return { outcome: "revoked" };
    // The monotonic latch already cleared proof. Ordinary health settlement must
    // neither undo it nor turn a disconnected configuration into degraded.
    return { outcome: "billing_stopped" };
  }
  const settled = parseSettleEnrichmentDiscoveryProbeResult(
    await steps.run("settle-crust-discovery-observation", async () => {
      try {
        const result = parseSettleEnrichmentDiscoveryProbeResult(
          await store.settleCrustCapabilityProbe(evidence.settlement),
        );
        if (result !== null && result.outcome !== "unavailable") return result;
      } catch {
        /* Retry only the retained safe evidence, without private error text. */
      }
      throw new Error("enrichment_discovery_settlement_unavailable");
    }),
  );
  if (settled === null || settled.outcome === "unavailable")
    throw new Error("enrichment_discovery_settlement_unavailable");
  if (
    settled.outcome === "recorded" &&
    evidence.settlement.observation.contactObservation.admissionProof !==
      null &&
    !isEnrichmentAdmissionProofCurrent(
      evidence.settlement.observation.contactObservation.admissionProof,
      dependencies.now(),
    )
  )
    return { outcome: "stale" };
  return settled.outcome === "recorded"
    ? { outcome: "recorded", observation: evidence.settlement.observation }
    : { outcome: settled.outcome };
}
