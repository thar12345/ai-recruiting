import { describe, expect, it } from "vitest";
import {
  projectEnrichmentDiscoveryObservation,
  readEnrichmentDiscoveryBillingEvidence,
} from "../src/enrichment-discovery-observation.ts";
import { parseEnrichmentDiscoveryObservation } from "../src/enrichment-discovery-probe.ts";

const at = "2026-09-07T12:00:00.000Z";
const access = {
  personalEmailGranted: true,
  personalEmailStatusGranted: true,
  effectiveRateLimitRpm: 8,
  tokenLimitRpm: null,
};
const metadata = {
  creditsUsed: null,
  requestId: "synthetic-private-request",
  retryAfterMs: null,
  rateRemaining: null,
};
const receipts = [
  { endpoint: "permissions", httpStatus: 200, metadata },
  { endpoint: "credits", httpStatus: 200, metadata },
];
const success = {
  outcome: "available",
  value: { ...access, creditsRemaining: null },
  receipts,
};
const failed = {
  outcome: "failed",
  errorCode: "provider_unavailable",
  observedAccess: null,
  creditsRemaining: null,
  receipts: [],
};

describe("safe account discovery observations", () => {
  it.each([null, 1, 12.5, Number.MAX_SAFE_INTEGER])(
    "builds an exact proof for full success with credits %s",
    (credits) => {
      const projected = projectEnrichmentDiscoveryObservation(
        { ...success, value: { ...success.value, creditsRemaining: credits } },
        at,
      );
      expect(projected).toMatchObject({
        status: "connected",
        errorCode: null,
        admissionProof: {
          schemaVersion: 1,
          endpointGranted: true,
          observedAt: at,
          expiresAt: "2026-09-07T12:45:00.000Z",
          creditsRemaining: credits,
        },
      });
      expect(parseEnrichmentDiscoveryObservation(projected)).toEqual(projected);
      expect(JSON.stringify(projected)).not.toMatch(
        /requestId|synthetic-private|receipts|httpStatus/,
      );
    },
  );
  it.each([
    ["provider_not_configured", "disconnected"],
    ["provider_authentication_failed", "disconnected"],
    ["provider_not_entitled", "degraded"],
    ["provider_credits_exhausted", "degraded"],
    ["provider_rate_limited", "degraded"],
    ["provider_unavailable", "degraded"],
    ["provider_timeout", "degraded"],
    ["provider_response_malformed", "degraded"],
    ["provider_invalid_request", "degraded"],
  ])("maps %s without granting admission", (errorCode, status) => {
    const result = projectEnrichmentDiscoveryObservation(
      { ...failed, errorCode },
      at,
    );
    expect(result).toMatchObject({ status, errorCode, admissionProof: null });
    expect(parseEnrichmentDiscoveryObservation(result)).toEqual(result);
  });
  it("zero credit never becomes a healthy grant", () => {
    expect(
      projectEnrichmentDiscoveryObservation(
        { ...success, value: { ...success.value, creditsRemaining: 0 } },
        at,
      ),
    ).toMatchObject({
      errorCode: "provider_credits_exhausted",
      admissionProof: null,
    });
  });
  it("retains independent valid partial grants, zero balance and bounded reset on failure", () => {
    const result = projectEnrichmentDiscoveryObservation(
      {
        ...failed,
        observedAccess: access,
        creditsRemaining: 0,
        receipts: [
          {
            ...receipts[0],
            metadata: { ...metadata, retryAfterMs: 86_400_250 },
          },
        ],
      },
      at,
    );
    expect(result).toMatchObject({
      observedAccess: access,
      creditsRemaining: 0,
      retryAfterMs: 86_400_250,
      admissionProof: null,
    });
  });
  it.each([
    { receipts: [] },
    { receipts: [receipts[0]] },
    { receipts: [receipts[1], receipts[0]] },
    { receipts: [receipts[0], receipts[1], receipts[1]] },
    { receipts: [{ ...receipts[0], httpStatus: null }, receipts[1]] },
    { receipts: [{ ...receipts[0], httpStatus: 403 }, receipts[1]] },
    { value: { ...success.value, personalEmailStatusGranted: false } },
    { value: { ...success.value, effectiveRateLimitRpm: -1 } },
    { value: { ...success.value, creditsRemaining: Infinity } },
    { apiKey: "synthetic-secret" },
  ])("refuses an incomplete or malformed success %j", (patch) => {
    expect(
      projectEnrichmentDiscoveryObservation({ ...success, ...patch }, at),
    ).toMatchObject({
      errorCode: "provider_response_malformed",
      admissionProof: null,
    });
  });
  it("known positive billing beats even an otherwise valid success", () => {
    const input = {
      ...success,
      receipts: [
        receipts[0],
        { ...receipts[1], metadata: { ...metadata, creditsUsed: 0.5 } },
      ],
    };
    expect(readEnrichmentDiscoveryBillingEvidence(input)).toEqual({
      discoveryStage: "credits",
      creditsUsed: 0.5,
    });
    expect(projectEnrichmentDiscoveryObservation(input, at)).toMatchObject({
      errorCode: "provider_discovery_billed",
      admissionProof: null,
    });
  });
  it("preserves valid positive usage despite malformed unrelated diagnostics", () => {
    const input = {
      ...failed,
      receipts: [
        {
          endpoint: "permissions",
          httpStatus: 200,
          metadata: {
            ...metadata,
            creditsUsed: 2,
            requestId: { raw: "synthetic-secret" },
          },
        },
      ],
    };
    expect(readEnrichmentDiscoveryBillingEvidence(input)).toEqual({
      discoveryStage: "permissions",
      creditsUsed: 2,
    });
    expect(projectEnrichmentDiscoveryObservation(input, at)).toMatchObject({
      errorCode: "provider_discovery_billed",
      admissionProof: null,
    });
    expect(
      JSON.stringify(projectEnrichmentDiscoveryObservation(input, at)),
    ).not.toContain("synthetic-secret");
  });
  it.each([0, null, -1, Infinity, NaN, "2", Number.MAX_SAFE_INTEGER + 1])(
    "does not invent positive billing from %s",
    (creditsUsed) => {
      expect(
        readEnrichmentDiscoveryBillingEvidence({
          receipts: [
            { ...receipts[0], metadata: { ...metadata, creditsUsed } },
          ],
        }),
      ).toBeNull();
    },
  );
  it("rejects an invented stage and an unsupported billing claim without usage evidence", () => {
    expect(
      readEnrichmentDiscoveryBillingEvidence({
        receipts: [
          {
            endpoint: "/permissions",
            httpStatus: 200,
            metadata: { ...metadata, creditsUsed: 2 },
          },
        ],
      }),
    ).toBeNull();
    expect(
      projectEnrichmentDiscoveryObservation(
        { ...failed, errorCode: "provider_discovery_billed" },
        at,
      ),
    ).toMatchObject({
      errorCode: "provider_response_malformed",
      admissionProof: null,
    });
  });
  it("retains a valid bounded billing receipt despite an expanded malformed receipt list", () => {
    const input = {
      ...success,
      receipts: [
        { ...receipts[0], metadata: { ...metadata, creditsUsed: 2 } },
        receipts[1],
        receipts[1],
      ],
    };
    expect(readEnrichmentDiscoveryBillingEvidence(input)).toEqual({
      discoveryStage: "permissions",
      creditsUsed: 2,
    });
    expect(projectEnrichmentDiscoveryObservation(input, at)).toMatchObject({
      errorCode: "provider_discovery_billed",
      admissionProof: null,
    });
  });
  it("contains canonical Date overflow instead of throwing while building proof expiry", () => {
    expect(
      projectEnrichmentDiscoveryObservation(
        success,
        "+275760-09-13T00:00:00.000Z",
      ),
    ).toMatchObject({
      errorCode: "provider_response_malformed",
      admissionProof: null,
    });
  });
  it("rejects noncanonical times", () => {
    expect(
      projectEnrichmentDiscoveryObservation(success, "2026-09-07T12:00:00Z"),
    ).toBeNull();
  });
});
