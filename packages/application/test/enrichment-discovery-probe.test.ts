import { describe, expect, it } from "vitest";
import {
  evaluateEnrichmentDiscoveryRequestTiming,
  parseEnrichmentDiscoveryProbeLease,
  parseLatchEnrichmentDiscoveryBilling,
  parseReserveEnrichmentDiscoveryProbe,
  parseReserveEnrichmentDiscoveryProbeResult,
  parseSettleEnrichmentDiscoveryProbe,
} from "../src/enrichment-discovery-probe.ts";
import { projectEnrichmentDiscoveryObservation } from "../src/enrichment-discovery-observation.ts";

const connectionId = "00000000-0000-4000-8000-000000000001";
const probeToken = "00000000-0000-4000-8000-000000000002";
const correlationId = "00000000-0000-4000-8000-000000000003";
const at = "2026-09-07T12:00:00.000Z";
const now = new Date(at);
const command = { probeToken, correlationId, requestedAt: at };
const lease = {
  connectionId,
  probeToken,
  startedAt: at,
  expiresAt: "2026-09-07T12:00:30.000Z",
  tokenLimitRpm: null,
};
const access = {
  personalEmailGranted: true,
  personalEmailStatusGranted: true,
  effectiveRateLimitRpm: null,
  tokenLimitRpm: null,
};
const metadata = {
  creditsUsed: null,
  requestId: null,
  retryAfterMs: null,
  rateRemaining: null,
};
const healthy = projectEnrichmentDiscoveryObservation(
  {
    outcome: "available",
    value: { ...access, creditsRemaining: null },
    receipts: [
      { endpoint: "permissions", httpStatus: 200, metadata },
      { endpoint: "credits", httpStatus: 200, metadata },
    ],
  },
  at,
);

it("keeps one strict shared reserve command for parent and cron with no entrypoint bypass", () => {
  expect(parseReserveEnrichmentDiscoveryProbe(command)).toEqual(command);
  expect(
    parseReserveEnrichmentDiscoveryProbe({ ...command, force: true }),
  ).toBeNull();
  expect(
    parseReserveEnrichmentDiscoveryProbe({ ...command, source: "parent" }),
  ).toBeNull();
});

describe("bounded, exact probe lease results", () => {
  it("accepts a current exact lease but no foreign, future, or expired ownership", () => {
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease },
        command,
        now,
      ),
    ).toEqual({ outcome: "admitted", lease });
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease: { ...lease, probeToken: correlationId } },
        command,
        now,
      ),
    ).toBeNull();
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease },
        command,
        new Date(lease.expiresAt),
      ),
    ).toBeNull();
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease },
        command,
        new Date("2026-09-07T11:59:59.999Z"),
      ),
    ).toBeNull();
    const cappedLease = {
      ...lease,
      tokenLimitRpm: 120,
    };
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease: cappedLease },
        command,
        now,
      ),
    ).toEqual({ outcome: "admitted", lease: cappedLease });
  });
  it.each([
    { expiresAt: at },
    { expiresAt: "2026-09-07T12:00:30.001Z" },
    { expiresAt: "forever" },
    { connectionId: "crust" },
    { tokenLimitRpm: -1 },
    { allowedCalls: 2 },
  ])("rejects unbounded or expanded ownership %j", (patch) => {
    expect(
      parseEnrichmentDiscoveryProbeLease({ ...lease, ...patch }),
    ).toBeNull();
  });
  it("keeps revocation, billing and cooldown distinct without an admitted lease", () => {
    for (const result of [
      { outcome: "revoked" },
      { outcome: "unavailable" },
      { outcome: "refused", errorCode: "provider_discovery_billed" },
      { outcome: "waiting", nextEligibleAt: "2026-09-07T12:15:00.000Z" },
    ])
      expect(
        parseReserveEnrichmentDiscoveryProbeResult(result, command, now),
      ).toEqual(result);
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "waiting", nextEligibleAt: at },
        command,
        now,
      ),
    ).toBeNull();
  });
  it("reuses only an unexpired original proof; cache cannot grant more time or known zero credits", () => {
    const proof = healthy?.admissionProof;
    expect(proof).not.toBeNull();
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "current", proof },
        command,
        now,
      ),
    ).toEqual({ outcome: "current", proof });
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "current", proof },
        command,
        new Date("2026-09-07T12:45:00.000Z"),
      ),
    ).toBeNull();
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "current", proof: { ...proof, creditsRemaining: 0 } },
        command,
        now,
      ),
    ).toBeNull();
  });
});

describe("durable safe settlement and late billing commands", () => {
  it("round-trips the exact safe observation for a lost settlement response", () => {
    const settlement = {
      connectionId,
      probeToken,
      correlationId,
      observation: healthy,
    };
    const first = parseSettleEnrichmentDiscoveryProbe(settlement);
    const replay = parseSettleEnrichmentDiscoveryProbe(
      JSON.parse(JSON.stringify(first)),
    );
    expect(first).toEqual(settlement);
    expect(replay).toEqual(first);
    expect(JSON.stringify(replay)).not.toMatch(
      /receipt|requestId|apiKey|profileUrl/,
    );
    // Parsing retained evidence grants no lease: the database must still fence the old token.
    expect(
      parseReserveEnrichmentDiscoveryProbeResult(
        { outcome: "admitted", lease },
        command,
        new Date("2026-09-07T12:01:00.000Z"),
      ),
    ).toBeNull();
  });
  it.each([
    { status: "connected", admissionProof: null },
    { status: "connected", errorCode: "provider_credits_exhausted" },
    { creditsRemaining: 0 },
    { observedAt: "2026-09-07T12:01:00.000Z" },
    { observedAccess: { ...access, tokenLimitRpm: 5 } },
  ])("refuses contradictory healthy evidence %j", (patch) => {
    expect(
      parseSettleEnrichmentDiscoveryProbe({
        connectionId,
        probeToken,
        correlationId,
        observation: { ...healthy, ...patch },
      }),
    ).toBeNull();
  });
  it("never permits disconnected configuration to be overwritten as degraded by a halt", () => {
    const failed = projectEnrichmentDiscoveryObservation(
      {
        outcome: "failed",
        errorCode: "provider_not_configured",
        observedAccess: null,
        creditsRemaining: null,
        receipts: [],
      },
      at,
    );
    expect(
      parseSettleEnrichmentDiscoveryProbe({
        connectionId,
        probeToken,
        correlationId,
        observation: failed,
      }),
    ).not.toBeNull();
    expect(
      parseSettleEnrichmentDiscoveryProbe({
        connectionId,
        probeToken,
        correlationId,
        observation: { ...failed, status: "degraded" },
      }),
    ).toBeNull();
  });
  it("accepts validated late billing independently of any expired lease, with no row mutation payload", () => {
    const billing = {
      connectionId,
      correlationId,
      discoveryStage: "permissions",
      creditsUsed: 1.25,
    };
    expect(parseLatchEnrichmentDiscoveryBilling(billing)).toEqual(billing);
    expect(
      parseLatchEnrichmentDiscoveryBilling({ ...billing, probeToken }),
    ).toBeNull();
    expect(
      parseLatchEnrichmentDiscoveryBilling({ ...billing, config: {} }),
    ).toBeNull();
    expect(
      parseLatchEnrichmentDiscoveryBilling({ ...billing, status: "connected" }),
    ).toBeNull();
    expect(
      parseLatchEnrichmentDiscoveryBilling({
        ...billing,
        requestId: "synthetic-diagnostic",
      }),
    ).toBeNull();
  });
  it("retains exact late billing evidence through lost-response settlement replay", () => {
    const observation = projectEnrichmentDiscoveryObservation(
      {
        outcome: "failed",
        errorCode: "provider_discovery_billed",
        observedAccess: null,
        creditsRemaining: null,
        receipts: [
          {
            endpoint: "permissions",
            httpStatus: 200,
            metadata: { ...metadata, creditsUsed: 1.25 },
          },
        ],
      },
      at,
    );
    const settlement = { connectionId, probeToken, correlationId, observation };
    expect(
      parseSettleEnrichmentDiscoveryProbe(
        JSON.parse(JSON.stringify(settlement)),
      ),
    ).toEqual(settlement);
    expect(observation?.billingEvidence).toEqual({
      discoveryStage: "permissions",
      creditsUsed: 1.25,
    });
    expect(
      parseSettleEnrichmentDiscoveryProbe({
        ...settlement,
        observation: { ...observation, billingEvidence: null },
      }),
    ).toBeNull();
    expect(
      parseSettleEnrichmentDiscoveryProbe({
        ...settlement,
        observation: { ...observation, errorCode: "provider_unavailable" },
      }),
    ).toBeNull();
  });
  it.each([null, 0, -1, Infinity, "2"])(
    "rejects unsafe or nonpositive latch usage %s",
    (creditsUsed) => {
      expect(
        parseLatchEnrichmentDiscoveryBilling({
          connectionId,
          correlationId,
          discoveryStage: "credits",
          creditsUsed,
        }),
      ).toBeNull();
    },
  );
});

describe("durable requestedAt watermark", () => {
  it.each([
    ["2026-09-07T11:59:30.000Z", "fresh"],
    ["2026-09-07T11:59:29.999Z", "stale"],
    ["2026-09-07T12:00:05.000Z", "fresh"],
    ["2026-09-07T12:00:05.001Z", "stale"],
  ])("bounds request clock %s as %s", (requestedAt, expected) => {
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        { ...command, requestedAt },
        null,
        now,
      ),
    ).toBe(expected);
  });
  it("refuses equal and older timestamps after a newer accepted request", () => {
    const latest = { probeToken: correlationId, requestedAt: at };
    expect(evaluateEnrichmentDiscoveryRequestTiming(command, latest, now)).toBe(
      "stale",
    );
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        { ...command, requestedAt: "2026-09-07T11:59:59.999Z" },
        latest,
        now,
      ),
    ).toBe("stale");
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        { ...command, requestedAt: "2026-09-07T12:00:00.001Z" },
        latest,
        now,
      ),
    ).toBe("fresh");
  });
  it("a repeated token never admits after its lease and cooldown expire", () => {
    const later = new Date("2026-09-07T12:16:00.000Z");
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        command,
        { probeToken, requestedAt: at },
        later,
      ),
    ).toBe("replayed");
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        command,
        { probeToken: correlationId, requestedAt: "2026-09-07T12:15:00.000Z" },
        later,
      ),
    ).toBe("stale");
  });
  it("malformed clocks and missing stable control data defer unavailable", () => {
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(command, null, new Date(NaN)),
    ).toBe("unavailable");
    expect(
      evaluateEnrichmentDiscoveryRequestTiming(
        { probeToken, correlationId },
        null,
        now,
      ),
    ).toBe("unavailable");
  });
});
