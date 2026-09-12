import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import { describe, expect, it, vi } from "vitest";
import {
  crustKnownResponseFields,
  type CrustCapabilityDiscoveryOutcome,
  type CrustCapabilityDiscoveryProbePort,
} from "@provena/application";
import {
  probeEnrichmentConnection,
  type EnrichmentConnectionProbeSteps,
} from "./enrichment-connection-probe";

const connectionId = "00000000-0000-4000-8000-000000000001";
const probeToken = "00000000-0000-4000-8000-000000000002";
const correlationId = "00000000-0000-4000-8000-000000000003";
const at = "2026-09-07T12:00:00.000Z";
const later = "2026-09-07T12:15:00.000Z";
const proofExpiresAt = "2026-09-07T12:45:00.000Z";
const lease = {
  connectionId,
  probeToken,
  startedAt: at,
  expiresAt: "2026-09-07T12:00:30.000Z",
  tokenLimitRpm: null,
};
const metadata = {
  creditsUsed: null,
  requestId: "synthetic-private-diagnostic",
  retryAfterMs: null,
  rateRemaining: null,
};
const enabledFields = Object.freeze(
  crustKnownResponseFields.map((field) =>
    Object.freeze({ field, availability: "enabled" as const }),
  ),
);
const inventory = Object.freeze({
  apiVersion: "2025-11-01" as const,
  tokenLimitRpm: null,
  endpoints: Object.freeze({
    search: Object.freeze({
      capability: "search" as const,
      path: "/person/search" as const,
      access: "granted" as const,
      effectiveRateLimitRpm: 30,
      fields: enabledFields,
    }),
    profileEnrich: Object.freeze({
      capability: "profile_enrich" as const,
      path: "/person/enrich" as const,
      access: "granted" as const,
      effectiveRateLimitRpm: 15,
      fields: enabledFields,
    }),
    contactEnrichment: Object.freeze({
      capability: "contact_enrichment" as const,
      path: "/person/contact/enrich" as const,
      access: "granted" as const,
      effectiveRateLimitRpm: 15,
      fields: enabledFields,
    }),
  }),
});
const available: CrustCapabilityDiscoveryOutcome = {
  outcome: "available",
  value: {
    inventory,
    creditsRemaining: null,
  },
  receipts: [
    { endpoint: "permissions", httpStatus: 200, metadata },
    { endpoint: "credits", httpStatus: 200, metadata },
  ],
};

function fixture() {
  const store = {
    reserveCrustCapabilityProbe: vi
      .fn<CrustCapabilityDiscoveryProbePort["reserveCrustCapabilityProbe"]>()
      .mockResolvedValue({ outcome: "admitted", lease }),
    settleCrustCapabilityProbe: vi
      .fn<CrustCapabilityDiscoveryProbePort["settleCrustCapabilityProbe"]>()
      .mockResolvedValue({ outcome: "recorded" }),
    latchEnrichmentDiscoveryBilling: vi
      .fn<
        CrustCapabilityDiscoveryProbePort["latchEnrichmentDiscoveryBilling"]
      >()
      .mockResolvedValue({ outcome: "latched" }),
  } satisfies CrustCapabilityDiscoveryProbePort;
  const discovery = {
    provider: "crust" as const,
    discover: vi.fn().mockResolvedValue(available),
  };
  const dependencies = {
    createProbeToken: vi.fn(() => probeToken),
    now: vi.fn(() => new Date(at)),
  };
  // Simulates SDK checkpoint replay, never the production database or probe gate.
  const checkpoints = new Map<string, unknown>();
  const steps: EnrichmentConnectionProbeSteps = {
    run: vi.fn(async (id, operation) => {
      if (checkpoints.has(id)) return structuredClone(checkpoints.get(id));
      const value = await operation();
      checkpoints.set(id, structuredClone(value));
      return value;
    }),
  };
  const run = () =>
    probeEnrichmentConnection(
      store,
      discovery,
      steps,
      correlationId,
      dependencies,
    );
  return { store, discovery, dependencies, checkpoints, steps, run };
}

function billed(stage: "permissions" | "credits" = "permissions") {
  return {
    outcome: "failed",
    errorCode: "provider_discovery_billed",
    observedInventory: stage === "credits" ? inventory : null,
    creditsRemaining: null,
    receipts:
      stage === "permissions"
        ? [
            {
              endpoint: "permissions",
              httpStatus: 200,
              metadata: { ...metadata, creditsUsed: 1.25 },
            },
          ]
        : [
            { endpoint: "permissions", httpStatus: 200, metadata },
            {
              endpoint: "credits",
              httpStatus: 200,
              metadata: { ...metadata, creditsUsed: 1.25 },
            },
          ],
  };
}

describe("shared Crust probe coordinator", () => {
  it("checkpoints identity, obtains fresh SQL permission, observes once and records only safe evidence", async () => {
    const f = fixture();
    expect(await f.run()).toMatchObject({
      outcome: "recorded",
      observation: {
        accountObservation: {
          globalStatus: "connected",
          observedAt: at,
        },
      },
    });
    expect(f.dependencies.createProbeToken).toHaveBeenCalledTimes(1);
    expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledWith({
      probeToken,
      correlationId,
      requestedAt: at,
    });
    expect(f.discovery.discover).toHaveBeenCalledWith({
      correlationId,
      deadline: new Date("2026-09-07T12:00:10.000Z"),
      tokenLimitRpm: null,
    });
    expect(
      f.store.reserveCrustCapabilityProbe.mock.invocationCallOrder[0],
    ).toBeLessThan(f.discovery.discover.mock.invocationCallOrder[0] ?? 0);
    expect(f.checkpoints.has("reserve-and-observe-crust")).toBe(true);
    expect(f.store.settleCrustCapabilityProbe.mock.calls[0]?.[0]).toMatchObject(
      {
        connectionId,
        probeToken,
        correlationId,
        observation: {
          searchAdmissionProof: { observedAt: at, expiresAt: proofExpiresAt },
          profileAdmissionProof: { observedAt: at, expiresAt: proofExpiresAt },
          contactObservation: {
            admissionProof: { observedAt: at, expiresAt: proofExpiresAt },
          },
        },
      },
    );
    expect(JSON.stringify([...f.checkpoints.values()])).not.toMatch(
      /synthetic-private|requestId|httpStatus|receipts|Authorization|profileUrl/,
    );
    expect(f.store.latchEnrichmentDiscoveryBilling).not.toHaveBeenCalled();
  });
  it.each([
    { outcome: "revoked" as const },
    { outcome: "stale" as const },
    { outcome: "unavailable" as const },
    { outcome: "waiting" as const, nextEligibleAt: later },
    {
      outcome: "refused" as const,
      errorCode: "provider_discovery_billed" as const,
    },
    {
      outcome: "refused" as const,
      errorCode: "provider_not_configured" as const,
    },
  ])(
    "%j permits no discovery, health write or billing write",
    async (decision) => {
      const f = fixture();
      f.store.reserveCrustCapabilityProbe.mockResolvedValue(decision);
      expect(await f.run()).toEqual(decision);
      expect(f.discovery.discover).not.toHaveBeenCalled();
      expect(f.store.settleCrustCapabilityProbe).not.toHaveBeenCalled();
      expect(f.store.latchEnrichmentDiscoveryBilling).not.toHaveBeenCalled();
    },
  );
  it("a lost reserve response cannot become another request", async () => {
    const f = fixture();
    f.store.reserveCrustCapabilityProbe.mockRejectedValue(
      new Error("synthetic-private-db"),
    );
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
    expect(f.discovery.discover).not.toHaveBeenCalled();
  });
  it("a lease expiring while reserve waits is refused immediately before HTTP", async () => {
    const f = fixture();
    f.store.reserveCrustCapabilityProbe.mockImplementation(async () => {
      f.dependencies.now.mockReturnValue(new Date(lease.expiresAt));
      return { outcome: "admitted", lease };
    });
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.discovery.discover).not.toHaveBeenCalled();
  });
  it("an old SDK callback after cooldown reuses its original request time and never probes", async () => {
    const f = fixture();
    f.checkpoints.set("checkpoint-crust-probe-request", {
      probeToken,
      correlationId,
      requestedAt: at,
    });
    f.dependencies.now.mockReturnValue(new Date("2026-09-07T12:16:00.000Z"));
    expect(await f.run()).toEqual({ outcome: "stale" });
    expect(f.dependencies.createProbeToken).not.toHaveBeenCalled();
    expect(f.store.reserveCrustCapabilityProbe).not.toHaveBeenCalled();
    expect(f.discovery.discover).not.toHaveBeenCalled();
  });
  it("a lost observation checkpoint retries the same token and accepts only SQL's non-admitting replay", async () => {
    const f = fixture();
    const realRun = f.steps.run;
    let lose = true;
    f.steps.run = async (id, operation) => {
      if (id === "reserve-and-observe-crust" && lose) {
        lose = false;
        await operation();
        throw new Error("synthetic-checkpoint-loss");
      }
      return realRun(id, operation);
    };
    f.store.reserveCrustCapabilityProbe
      .mockResolvedValueOnce({ outcome: "admitted", lease })
      .mockResolvedValue({ outcome: "waiting", nextEligibleAt: later });
    await expect(f.run()).rejects.toThrow("synthetic-checkpoint-loss");
    expect(await f.run()).toEqual({
      outcome: "waiting",
      nextEligibleAt: later,
    });
    expect(f.dependencies.createProbeToken).toHaveBeenCalledTimes(1);
    expect(
      f.store.reserveCrustCapabilityProbe.mock.calls.map(
        ([request]) => request,
      ),
    ).toEqual([
      { probeToken, correlationId, requestedAt: at },
      { probeToken, correlationId, requestedAt: at },
    ]);
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(f.store.settleCrustCapabilityProbe).not.toHaveBeenCalled();
  });
  it("lost settlement response retries the retained observation without extending time or calling HTTP", async () => {
    const f = fixture();
    f.store.settleCrustCapabilityProbe.mockRejectedValueOnce(
      new Error("synthetic-private-db"),
    );
    await expect(f.run()).rejects.toThrow(
      "enrichment_discovery_settlement_unavailable",
    );
    const retained = structuredClone(
      f.checkpoints.get("reserve-and-observe-crust"),
    );
    f.dependencies.now.mockReturnValue(new Date("2026-09-07T12:00:20.000Z"));
    expect(await f.run()).toMatchObject({
      outcome: "recorded",
      observation: { accountObservation: { observedAt: at } },
    });
    expect(f.checkpoints.get("reserve-and-observe-crust")).toEqual(retained);
    expect(f.store.settleCrustCapabilityProbe.mock.calls[1]?.[0]).toEqual(
      f.store.settleCrustCapabilityProbe.mock.calls[0]?.[0],
    );
    expect(f.dependencies.createProbeToken).toHaveBeenCalledTimes(1);
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
  });
  it("expired or superseded healthy settlement remains stale rather than creating new proof", async () => {
    const f = fixture();
    f.discovery.discover.mockImplementation(async () => {
      f.dependencies.now.mockReturnValue(new Date("2026-09-07T12:01:00.000Z"));
      return available;
    });
    f.store.settleCrustCapabilityProbe.mockResolvedValue({
      outcome: "stale",
    });
    expect(await f.run()).toEqual({ outcome: "stale" });
    expect(
      f.store.settleCrustCapabilityProbe.mock.calls[0]?.[0].observation
        .contactObservation.admissionProof?.observedAt,
    ).toBe(at);
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
  });
  it("even a memoized recorded result cannot advertise an expired proof as current", async () => {
    const f = fixture();
    await f.run();
    f.dependencies.now.mockReturnValue(new Date(proofExpiresAt));
    expect(await f.run()).toEqual({ outcome: "stale" });
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
  });
  it("provider exceptions become safe failed evidence, never workflow diagnostics", async () => {
    const f = fixture();
    f.discovery.discover.mockRejectedValue(
      new Error("synthetic-private-response"),
    );
    expect(await f.run()).toMatchObject({
      outcome: "recorded",
      observation: {
        accountObservation: { globalErrorCode: "provider_unavailable" },
        contactObservation: {
          errorCode: "provider_unavailable",
          admissionProof: null,
        },
      },
    });
    expect(JSON.stringify([...f.checkpoints.values()])).not.toContain(
      "synthetic-private-response",
    );
  });
  it("late positive billing latches independently of lease expiry and never writes healthy state", async () => {
    const f = fixture();
    f.discovery.discover.mockImplementation(async () => {
      f.dependencies.now.mockReturnValue(new Date("2026-09-07T12:01:00.000Z"));
      return billed();
    });
    expect(await f.run()).toEqual({ outcome: "billing_stopped" });
    expect(f.store.latchEnrichmentDiscoveryBilling).toHaveBeenCalledWith({
      connectionId,
      correlationId,
      discoveryStage: "permissions",
      creditsUsed: 1.25,
    });
    expect(f.store.settleCrustCapabilityProbe).not.toHaveBeenCalled();
  });
  it("lost billing-latch response retries only safe retained billing evidence", async () => {
    const f = fixture();
    f.discovery.discover.mockResolvedValue(billed("credits"));
    f.store.latchEnrichmentDiscoveryBilling
      .mockRejectedValueOnce(new Error("synthetic-private-db"))
      .mockResolvedValue({ outcome: "already_latched" });
    await expect(f.run()).rejects.toThrow(
      "enrichment_discovery_billing_unavailable",
    );
    f.dependencies.now.mockReturnValue(new Date("2026-09-07T13:00:00.000Z"));
    expect(await f.run()).toEqual({ outcome: "billing_stopped" });
    expect(f.store.latchEnrichmentDiscoveryBilling.mock.calls[1]?.[0]).toEqual(
      f.store.latchEnrichmentDiscoveryBilling.mock.calls[0]?.[0],
    );
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
    expect(f.store.settleCrustCapabilityProbe).not.toHaveBeenCalled();
  });
  it("late billing against revoked connection delegates audit-only latch and never submits a health/config mutation", async () => {
    const f = fixture();
    f.discovery.discover.mockResolvedValue(billed());
    f.store.latchEnrichmentDiscoveryBilling.mockResolvedValue({
      outcome: "revoked",
    });
    expect(await f.run()).toEqual({ outcome: "revoked" });
    expect(f.store.settleCrustCapabilityProbe).not.toHaveBeenCalled();
  });
  it("parent and cron use the same durable reserve seam and only its first admitted request probes", async () => {
    const parent = fixture();
    const cron = fixture();
    cron.dependencies.createProbeToken.mockReturnValue(correlationId);
    parent.store.reserveCrustCapabilityProbe
      .mockResolvedValueOnce({ outcome: "admitted", lease })
      .mockResolvedValue({ outcome: "waiting", nextEligibleAt: later });
    const results = await Promise.all([
      parent.run(),
      probeEnrichmentConnection(
        parent.store,
        parent.discovery,
        cron.steps,
        connectionId,
        cron.dependencies,
      ),
    ]);
    expect(results[0]).toMatchObject({ outcome: "recorded" });
    expect(results[1]).toEqual({ outcome: "waiting", nextEligibleAt: later });
    expect(parent.store.reserveCrustCapabilityProbe.mock.calls).toHaveLength(2);
    expect(parent.store.reserveCrustCapabilityProbe.mock.calls[1]?.[0]).toEqual(
      {
        probeToken: correlationId,
        correlationId: connectionId,
        requestedAt: at,
      },
    );
    expect(parent.discovery.discover).toHaveBeenCalledTimes(1);
  });
  it("a later caller cannot bypass the persisted billed stop through the parent path", async () => {
    const scheduled = fixture();
    const parent = fixture();
    scheduled.discovery.discover.mockResolvedValue(billed());
    expect(await scheduled.run()).toEqual({ outcome: "billing_stopped" });
    scheduled.store.reserveCrustCapabilityProbe.mockResolvedValue({
      outcome: "refused",
      errorCode: "provider_discovery_billed",
    });
    parent.dependencies.createProbeToken.mockReturnValue(correlationId);
    expect(
      await probeEnrichmentConnection(
        scheduled.store,
        scheduled.discovery,
        parent.steps,
        connectionId,
        parent.dependencies,
      ),
    ).toEqual({ outcome: "refused", errorCode: "provider_discovery_billed" });
    expect(scheduled.discovery.discover).toHaveBeenCalledTimes(1);
  });
  it("malformed settlement responses retry only retained evidence with a controlled error", async () => {
    const f = fixture();
    const expanded = {
      outcome: "recorded" as const,
      diagnostic: "synthetic-private-db",
    };
    f.store.settleCrustCapabilityProbe.mockResolvedValueOnce(expanded);
    await expect(f.run()).rejects.toThrow(
      "enrichment_discovery_settlement_unavailable",
    );
    expect(await f.run()).toMatchObject({ outcome: "recorded" });
    expect(f.discovery.discover).toHaveBeenCalledTimes(1);
    expect(JSON.stringify([...f.checkpoints.values()])).not.toContain(
      "synthetic-private-db",
    );
  });
  it("does not accept a foreign memoized observation association", async () => {
    const f = fixture();
    await f.run();
    const captured = f.checkpoints.get("reserve-and-observe-crust");
    if (
      typeof captured !== "object" ||
      captured === null ||
      !("settlement" in captured)
    )
      throw new Error("missing evidence");
    f.checkpoints.set("reserve-and-observe-crust", {
      ...captured,
      settlement: { connectionId: correlationId },
    });
    expect(await f.run()).toEqual({ outcome: "unavailable" });
    expect(f.store.settleCrustCapabilityProbe).toHaveBeenCalledTimes(1);
  });
});

it("runs through real Inngest step execution with a private test-only function and no registration", async () => {
  const f = fixture();
  const client = new Inngest({ id: "crust-probe-test-only", isDev: true });
  const fn = client.createFunction(
    {
      id: "crust-probe-test-only",
      retries: 2,
      triggers: [{ event: "test/crust-probe" }],
    },
    async ({ step }) =>
      probeEnrichmentConnection(
        f.store,
        f.discovery,
        { run: (id, operation) => step.run(id, operation) },
        correlationId,
        f.dependencies,
      ),
  );
  const result = await new InngestTestEngine({ function: fn }).execute({
    events: [{ name: "test/crust-probe", data: {} }],
  });
  expect(result.error).toBeUndefined();
  expect(result.result).toMatchObject({
    outcome: "recorded",
    observation: {
      accountObservation: { globalStatus: "connected", observedAt: at },
      contactObservation: { status: "connected", observedAt: at },
    },
  });
  expect(f.dependencies.createProbeToken).toHaveBeenCalledTimes(1);
  expect(f.discovery.discover).toHaveBeenCalledTimes(1);
  expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
  expect(f.store.settleCrustCapabilityProbe).toHaveBeenCalledTimes(1);
});

it("replays actual SDK checkpoints after a failed settlement without re-executing observation", async () => {
  const f = fixture();
  const client = new Inngest({ id: "crust-probe-replay-test", isDev: true });
  const fn = client.createFunction(
    {
      id: "crust-probe-replay-test",
      retries: 2,
      triggers: [{ event: "test/crust-probe" }],
    },
    async ({ step }) =>
      probeEnrichmentConnection(
        f.store,
        f.discovery,
        { run: (id, operation) => step.run(id, operation) },
        correlationId,
        f.dependencies,
      ),
  );
  const identity = await new InngestTestEngine({ function: fn }).executeStep(
    "checkpoint-crust-probe-request",
    {
      events: [{ name: "test/crust-probe", data: {} }],
    },
  );
  expect(identity.step.error).toBeUndefined();
  const identityStep: InngestTestEngine.MockedStep = {
    id: identity.step.id,
    idIsHashed: true,
    handler: () => identity.step.data,
  };
  const observed = await new InngestTestEngine({
    function: fn,
    steps: [identityStep],
  }).executeStep("reserve-and-observe-crust", {
    events: [{ name: "test/crust-probe", data: {} }],
  });
  expect(observed.step.error).toBeUndefined();
  expect(observed.step.data).toMatchObject({ outcome: "observed" });
  const steps: InngestTestEngine.MockedStep[] = [
    identityStep,
    {
      id: observed.step.id,
      idIsHashed: true,
      handler: () => observed.step.data,
    },
  ];
  f.store.settleCrustCapabilityProbe.mockRejectedValueOnce(
    new Error("synthetic-private-database-error"),
  );
  const failed = await new InngestTestEngine({
    function: fn,
    steps: [...steps],
  }).executeStep("settle-crust-discovery-observation", {
    events: [{ name: "test/crust-probe", data: {} }],
  });
  expect(failed.step.error).toMatchObject({
    message: "enrichment_discovery_settlement_unavailable",
  });
  expect(JSON.stringify(failed.step.error)).not.toContain(
    "synthetic-private-database-error",
  );
  const recovered = await new InngestTestEngine({
    function: fn,
    steps: [...steps],
  }).execute({
    events: [{ name: "test/crust-probe", data: {} }],
  });
  expect(recovered.error).toBeUndefined();
  expect(recovered.result).toMatchObject({ outcome: "recorded" });
  expect(f.dependencies.createProbeToken).toHaveBeenCalledTimes(1);
  expect(f.discovery.discover).toHaveBeenCalledTimes(1);
  expect(f.store.reserveCrustCapabilityProbe).toHaveBeenCalledTimes(1);
  expect(f.store.settleCrustCapabilityProbe).toHaveBeenCalledTimes(2);
  expect(f.store.settleCrustCapabilityProbe.mock.calls[1]?.[0]).toEqual(
    f.store.settleCrustCapabilityProbe.mock.calls[0]?.[0],
  );
});
