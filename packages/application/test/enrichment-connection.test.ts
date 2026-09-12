import { describe, expect, it, vi } from "vitest";
import {
  isEnrichmentAdmissionProofCurrent,
  loadEnrichmentConnectionSummary,
  parseEnrichmentAdmissionProof,
  parseEnrichmentConnectionSummary,
} from "../src/enrichment-connection.ts";

const observedAt = "2026-09-07T12:00:00.000Z";
const proof = {
  schemaVersion: 1,
  observedAt,
  expiresAt: "2026-09-07T12:15:00.000Z",
  endpointGranted: true,
  personalEmailGranted: true,
  personalEmailStatusGranted: true,
  creditsRemaining: null,
  effectiveRateLimitRpm: null,
  tokenLimitRpm: null,
};
const health = {
  provider: "crust",
  status: "connected",
  lastHealthCheckAt: observedAt,
  lastErrorCode: null,
};
const actor = {
  actorMemberId: "00000000-0000-4000-8000-000000000001",
  actorAuthUserId: "00000000-0000-4000-8000-000000000002",
};

describe("M4 admission proof operand", () => {
  it("retains unknown credits and rate limits, including a real zero-RPM wait", () => {
    expect(parseEnrichmentAdmissionProof(proof)).toEqual(proof);
    expect(
      parseEnrichmentAdmissionProof({ ...proof, effectiveRateLimitRpm: 0 })
        ?.effectiveRateLimitRpm,
    ).toBe(0);
  });
  it.each([
    { endpointGranted: false },
    { personalEmailGranted: false },
    { personalEmailStatusGranted: false },
    { schemaVersion: 2 },
    { observedAt: "2026-09-07T12:00:00Z" },
    { expiresAt: observedAt },
    { expiresAt: "2026-09-07T12:45:00.001Z" },
    { creditsRemaining: -1 },
    { creditsRemaining: Infinity },
    { creditsRemaining: Number.MAX_SAFE_INTEGER + 1 },
    { effectiveRateLimitRpm: 1.5 },
    { tokenLimitRpm: -1 },
    { requestId: "synthetic-diagnostic" },
  ])("rejects invalid/expanded proof %j", (patch) => {
    expect(parseEnrichmentAdmissionProof({ ...proof, ...patch })).toBeNull();
  });
  it("keeps stored shape separate from current freshness without extending the interval", () => {
    const parsed = parseEnrichmentAdmissionProof(proof);
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(
      isEnrichmentAdmissionProofCurrent(parsed, new Date(observedAt)),
    ).toBe(true);
    expect(
      isEnrichmentAdmissionProofCurrent(
        parsed,
        new Date("2026-09-07T11:59:59.999Z"),
      ),
    ).toBe(false);
    expect(
      isEnrichmentAdmissionProofCurrent(parsed, new Date(proof.expiresAt)),
    ).toBe(false);
    expect(isEnrichmentAdmissionProofCurrent(parsed, new Date(NaN))).toBe(
      false,
    );
    expect(parsed.expiresAt).toBe(proof.expiresAt);
  });
});

describe("independent Settings enrichment facts", () => {
  it("keeps a known credit balance when health is malformed and figures are absent", () => {
    expect(
      parseEnrichmentConnectionSummary({
        health: { ...health, status: "healthy" },
        credits: { outcome: "available", remaining: 12.5 },
        figures: { outcome: "unavailable" },
      }),
    ).toEqual({
      health: null,
      credits: { outcome: "available", remaining: 12.5 },
      figures: { outcome: "unavailable" },
    });
  });
  it("keeps health when credits fail and never invents historical zero counts", () => {
    expect(
      parseEnrichmentConnectionSummary({
        health,
        credits: { outcome: "available", remaining: -1 },
        figures: { outcome: "available", attempts: 0 },
      }),
    ).toEqual({
      health,
      credits: { outcome: "unavailable" },
      figures: { outcome: "unavailable" },
    });
  });
  it("distinguishes no stored row from an observed disconnected account", () => {
    for (const candidate of [
      { ...health, status: "pending", lastHealthCheckAt: null },
      {
        ...health,
        status: "disconnected",
        lastErrorCode: "provider_not_configured",
      },
    ])
      expect(
        parseEnrichmentConnectionSummary({
          health: candidate,
          credits: { outcome: "available", remaining: null },
          figures: { outcome: "unavailable" },
        }).health,
      ).toEqual(candidate);
  });
  it("refuses sensitive expanded health instead of forwarding it to the browser", () => {
    const result = parseEnrichmentConnectionSummary({
      health: { ...health, apiKey: "synthetic-secret" },
      credits: { outcome: "available", remaining: null },
      figures: { outcome: "unavailable" },
    });
    expect(result.health).toBeNull();
    expect(JSON.stringify(result)).not.toContain("synthetic-secret");
  });
  it("passes the active pair to the protected read and contains failures", async () => {
    const read = vi.fn().mockResolvedValue({
      health,
      credits: { outcome: "unavailable" },
      figures: { outcome: "unavailable" },
    });
    expect(
      (
        await loadEnrichmentConnectionSummary(
          { loadEnrichmentConnectionSummary: read },
          actor,
        )
      ).health,
    ).toEqual(health);
    expect(read).toHaveBeenCalledWith(actor);
    read.mockRejectedValue(new Error("synthetic-private-error"));
    expect(
      await loadEnrichmentConnectionSummary(
        { loadEnrichmentConnectionSummary: read },
        actor,
      ),
    ).toEqual({
      health: null,
      credits: { outcome: "unavailable" },
      figures: { outcome: "unavailable" },
    });
  });
});
