// @vitest-environment node

import { describe, expect, it } from "vitest";

import {
  enrichmentRetryErrorCodes,
  parseEnrichmentRetryActionState,
  parseEnrichmentRetryRequest,
  projectEnrichmentRetryResult,
  type EnrichmentRetryRequest,
} from "./enrichment-action-state";

const request: EnrichmentRetryRequest = {
  roleId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  batchId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
  expectedGeneration: 2,
  idempotencyKey: "same-request.2:synthetic",
};
const success = {
  outcome: "retried",
  batchId: request.batchId,
  generation: 3,
  requestOutboxId: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
  retriedCount: 4,
};

describe("enrichment Retry request", () => {
  it("preserves the exact key and current-generation expectation", () => {
    expect(parseEnrichmentRetryRequest(request)).toEqual(request);
    expect(Object.isFrozen(parseEnrichmentRetryRequest(request))).toBe(true);
  });

  it.each([
    {},
    { ...request, roleId: request.roleId.toUpperCase() },
    { ...request, roleId: "00000000-0000-0000-0000-000000000000" },
    { ...request, batchId: "ffffffff-ffff-ffff-ffff-ffffffffffff" },
    { ...request, expectedGeneration: "2" },
    { ...request, expectedGeneration: -1 },
    { ...request, expectedGeneration: 1.5 },
    { ...request, expectedGeneration: Number.MAX_SAFE_INTEGER },
    { ...request, idempotencyKey: "" },
    { ...request, idempotencyKey: "a".repeat(201) },
    { ...request, idempotencyKey: "changed request" },
    { ...request, actorMemberId: request.roleId },
  ])("refuses malformed or expanded request %#", (input) => {
    expect(parseEnrichmentRetryRequest(input)).toBeNull();
  });
});

describe("Retry result projection", () => {
  it.each(["retried", "replayed"])("retains the one %s intent", (outcome) => {
    expect(
      projectEnrichmentRetryResult({ ...success, outcome }, request),
    ).toEqual({
      status: "success",
      request,
      generation: 3,
      requestOutboxId: success.requestOutboxId,
      retriedCount: 4,
      replayed: outcome === "replayed",
    });
  });

  it.each(enrichmentRetryErrorCodes)(
    "preserves controlled refusal %s",
    (outcome) => {
      expect(projectEnrichmentRetryResult({ outcome }, request)).toEqual({
        status: "error",
        code: outcome,
        request,
      });
    },
  );

  it("returns the database rolling-budget boundary without making a new request", () => {
    expect(
      projectEnrichmentRetryResult(
        { outcome: "retry_after", nextEligibleAt: "2026-09-08T10:00:00.000Z" },
        request,
      ),
    ).toEqual({
      status: "waiting",
      code: "retry_after",
      nextEligibleAt: "2026-09-08T10:00:00.000Z",
      request,
    });
  });

  it.each(["batch_in_progress", "recovering"])(
    "does not invent recovery time for %s",
    (reasonCode) => {
      expect(
        projectEnrichmentRetryResult(
          { outcome: "unavailable", reasonCode },
          request,
        ),
      ).toEqual({
        status: "waiting",
        code: reasonCode,
        nextEligibleAt: null,
        request,
      });
    },
  );

  it.each([
    null,
    { ...success, batchId: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" },
    { ...success, generation: 4 },
    { ...success, retriedCount: 0 },
    { ...success, retriedCount: 501 },
    { ...success, requestOutboxId: success.requestOutboxId.toUpperCase() },
    { ...success, providerResult: "private result" },
    { outcome: "unavailable" },
    { outcome: "unavailable", reasonCode: "provider_raw_error" },
    { outcome: "retry_after", nextEligibleAt: "2026-02-30T00:00:00.000Z" },
  ])(
    "keeps exact request and treats unreadable/mismatched response %# as unconfirmed",
    (input) => {
      expect(projectEnrichmentRetryResult(input, request)).toEqual({
        status: "unconfirmed",
        request,
      });
    },
  );
});

describe("serialized Retry action state", () => {
  const states = [
    { status: "idle" },
    { status: "error", code: "invalid_request", request: null },
    { status: "error", code: "stale_generation", request },
    { status: "unconfirmed", request },
    { status: "waiting", code: "recovering", nextEligibleAt: null, request },
    {
      status: "waiting",
      code: "retry_after",
      nextEligibleAt: "2026-09-08T10:00:00.000Z",
      request,
    },
    {
      status: "success",
      request,
      generation: 3,
      requestOutboxId: success.requestOutboxId,
      retriedCount: 4,
      replayed: false,
    },
  ];

  it.each(states)("round-trips the closed state %#", (state) => {
    expect(
      parseEnrichmentRetryActionState(JSON.parse(JSON.stringify(state))),
    ).toEqual(state);
  });

  it.each([
    { status: "error", code: "not_found", request: null },
    { status: "unconfirmed", request: null },
    { status: "waiting", code: "retry_after", nextEligibleAt: null, request },
    {
      status: "waiting",
      code: "recovering",
      nextEligibleAt: "2026-09-08T10:00:00.000Z",
      request,
    },
    {
      status: "waiting",
      code: "recovering",
      nextEligibleAt: null,
      request,
      attemptId: success.requestOutboxId,
    },
    {
      status: "success",
      request,
      generation: 4,
      requestOutboxId: success.requestOutboxId,
      retriedCount: 4,
      replayed: false,
    },
  ])("refuses false certainty or expanded state %#", (state) => {
    expect(parseEnrichmentRetryActionState(state)).toBeNull();
  });
});
