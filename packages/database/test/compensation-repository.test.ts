import { describe, expect, it, vi } from "vitest";

import { createCompensationRepository } from "../src/compensation-repository.ts";
import type { TriageQueryExecutor } from "../src/triage-repository-values.ts";

const id = "11111111-1111-4111-8111-111111111111";
const token = "22222222-2222-4222-8222-222222222222";
const timestamp = "2026-11-30T06:00:00Z";
const command = {
  actorMemberId: id,
  actorAuthUserId: token,
  roleId: id,
  resultIds: [token],
  source: "regular" as const,
};
function repository(value: unknown) {
  const execute = vi.fn<TriageQueryExecutor>(async () => [{ value }]);
  return {
    execute,
    port: createCompensationRepository(execute, () => new Error("Unavailable")),
  };
}
const estimated = {
  status: "estimated",
  confidence: 4,
  confidenceReason: "role_and_market_clear",
  range: { min: 0, max: 0 },
};
const estimate = {
  schemaVersion: 1,
  currency: "CAD",
  currentRole: { title: "Engineer", employer: "Example" },
  base: { ...estimated, range: { min: 100000, max: 150000 } },
  bonus: estimated,
  equity: estimated,
  total: { ...estimated, range: { min: 100000, max: 150000 } },
};

describe("compensation repository", () => {
  it("reads a bounded durable claim including the pinned date and effort", async () => {
    const value = {
      outcome: "claimed",
      claimToken: token,
      snapshot: { schemaVersion: 5 },
      model: "gpt-6-sol",
      promptTemplate: "Estimate pay",
      jsonSchema: {},
      reasoningEffort: "medium",
      asOfUtc: "2026-11-30",
    };
    const { port, execute } = repository(value);
    expect(await port.claimCompensation(id)).toEqual(value);
    expect(execute).toHaveBeenCalledOnce();
  });
  it("preserves a busy claim retry time", async () => {
    const { port } = repository({ outcome: "busy", retryAt: timestamp });
    expect(await port.claimCompensation(id)).toEqual({
      outcome: "busy",
      retryAt: timestamp,
    });
    expect(await port.deadLetterCompensation(id)).toEqual({
      outcome: "busy",
      retryAt: timestamp,
    });
  });
  it.each(["settled", "unavailable"])(
    "reads a terminal %s claim",
    async (outcome) => {
      expect(await repository({ outcome }).port.claimCompensation(id)).toEqual({
        outcome,
      });
    },
  );
  it.each([
    { outcome: "busy", retryAt: "invalid" },
    { outcome: "surprise" },
    { outcome: "settled", extra: "unexpected" },
  ])("refuses malformed claims", async (value) => {
    await expect(repository(value).port.claimCompensation(id)).rejects.toThrow(
      "Unavailable",
    );
  });
  it("does not issue a query with an invalid identifier", async () => {
    const { port, execute } = repository(null);
    await expect(port.claimCompensation("invalid")).rejects.toThrow(
      "Unavailable",
    );
    expect(execute).not.toHaveBeenCalled();
  });
  it("settles usage and unknown cost without leaking a provider error", async () => {
    const { port, execute } = repository("settled");
    expect(
      await port.settleCompensation({
        estimateId: id,
        claimToken: token,
        estimate: null,
        usage: null,
        failureCode: "provider_unavailable",
      }),
    ).toBe("settled");
    expect(execute.mock.calls[0]?.slice(-2)).toEqual([null, "unknown"]);
  });
  it("releases the reserve when profile validation prevented a model call", async () => {
    const { port, execute } = repository("settled");
    expect(
      await port.settleCompensation({
        estimateId: id,
        claimToken: token,
        estimate: null,
        usage: null,
        failureCode: "profile_unavailable",
      }),
    ).toBe("settled");
    expect(execute.mock.calls[0]?.slice(-2)).toEqual([0, "calculated"]);
  });
  it("returns a scoped estimated row and pending or unavailable rows", async () => {
    const row = {
      resultId: token,
      status: "estimated",
      estimate,
      estimatedAt: timestamp,
    };
    expect(
      await repository({
        outcome: "loaded",
        rows: [row],
      }).port.loadCandidateCompensations(command),
    ).toEqual({ outcome: "loaded", rows: [row] });
    for (const status of ["pending", "unavailable"]) {
      const item = {
        resultId: token,
        status,
        estimate: null,
        estimatedAt: null,
      };
      expect(
        await repository({
          outcome: "loaded",
          rows: [item],
        }).port.loadCandidateCompensations(command),
      ).toEqual({ outcome: "loaded", rows: [item] });
    }
  });
  it("rejects a result outside the requested scope and duplicate results", async () => {
    const row = {
      resultId: token,
      status: "unavailable",
      estimate: null,
      estimatedAt: null,
    };
    await expect(
      repository({
        outcome: "loaded",
        rows: [{ ...row, resultId: id }],
      }).port.loadCandidateCompensations(command),
    ).rejects.toThrow("Unavailable");
    await expect(
      repository({
        outcome: "loaded",
        rows: [row, row],
      }).port.loadCandidateCompensations(command),
    ).rejects.toThrow("Unavailable");
  });
  it("rejects estimated status with unavailable or malformed payloads", async () => {
    for (const value of [null, {}, { ...estimate, currency: "$" }]) {
      const row = {
        resultId: token,
        status: "estimated",
        estimate: value,
        estimatedAt: timestamp,
      };
      await expect(
        repository({
          outcome: "loaded",
          rows: [row],
        }).port.loadCandidateCompensations(command),
      ).rejects.toThrow("Unavailable");
    }
  });
  it("returns scoped read refusals", async () => {
    for (const outcome of ["actor_forbidden", "not_found", "invalid_request"]) {
      expect(
        await repository({ outcome }).port.loadCandidateCompensations(command),
      ).toEqual({ outcome });
    }
  });
  it("rejects an excessive read without querying", async () => {
    const { port, execute } = repository(null);
    expect(
      await port.loadCandidateCompensations({
        ...command,
        resultIds: Array.from({ length: 101 }, () => token),
      }),
    ).toEqual({ outcome: "invalid_request" });
    expect(execute).not.toHaveBeenCalled();
  });
});
