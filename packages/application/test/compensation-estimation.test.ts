import { describe, expect, it, vi } from "vitest";

import type {
  CandidateCompensation,
  SourcingProfileV5,
} from "@provena/contracts";

import {
  readCandidateCompensation,
  runCompensationEstimate,
  type CompensationClaim,
  type CompensationJobPort,
  type CompensationModelPort,
} from "../src/compensation-estimation.ts";

const estimateId = "00000000-0000-4000-8000-000000000001";
const claimToken = "00000000-0000-4000-8000-000000000002";
const currentJob = {
  employerName: "Example Software",
  title: "Senior Software Engineer",
  startDate: { precision: "month", value: "2024-02" },
  endDate: null,
  location: "Toronto, Canada",
  providerCompanyId: "provider-company-id",
} as const;

function profile(changes: Partial<SourcingProfileV5> = {}): SourcingProfileV5 {
  return {
    schemaVersion: 5,
    currentCompanyName: currentJob.employerName,
    currentTitle: currentJob.title,
    currentEmployment: [currentJob],
    pastEmployment: [],
    firstName: "Avery",
    fullName: "Avery Quill",
    exaPersonId: "provider-person-id",
    linkedinUrl: "https://www.linkedin.com/in/avery-quill",
    location: "Toronto, Canada",
    observedAt: "2026-11-30T00:00:00Z",
    schools: [],
    profileText:
      "## Experience\nBuilt testing agents adopted by five engineering teams. Owned the distributed execution service and its continuous delivery process.",
    ...changes,
  };
}

function estimate(): CandidateCompensation {
  return {
    schemaVersion: 1,
    currency: "CAD",
    currentRole: {
      employer: currentJob.employerName,
      title: currentJob.title,
    },
    base: {
      status: "estimated",
      confidence: 5,
      confidenceReason: "role_and_market_clear",
      range: { min: 150_000, max: 180_000 },
    },
    bonus: {
      status: "estimated",
      confidence: 5,
      confidenceReason: "role_and_market_clear",
      range: { min: 10_000, max: 20_000 },
    },
    equity: {
      status: "estimated",
      confidence: 5,
      confidenceReason: "role_and_market_clear",
      range: { min: 30_000, max: 50_000 },
    },
    total: {
      status: "estimated",
      confidence: 5,
      confidenceReason: "role_and_market_clear",
      range: { min: 190_000, max: 250_000 },
    },
  };
}

function harness(snapshot: unknown = profile()) {
  const claim: CompensationClaim = {
    asOfUtc: "2026-11-30",
    outcome: "claimed",
    claimToken,
    snapshot,
    model: "fixture-model",
    promptTemplate: "Estimate the supplied professional profile.",
    reasoningEffort: "medium",
    jsonSchema: { type: "object" },
  };
  const claimCompensation = vi
    .fn<CompensationJobPort["claimCompensation"]>()
    .mockResolvedValue(claim);
  const settleCompensation = vi
    .fn<CompensationJobPort["settleCompensation"]>()
    .mockResolvedValue("settled");
  const estimatePay = vi
    .fn<CompensationModelPort["estimate"]>()
    .mockResolvedValue({
      outcome: "estimated",
      estimate: estimate(),
      usage: null,
    });
  const store: CompensationJobPort = {
    claimCompensation,
    settleCompensation,
    deadLetterCompensation: vi.fn().mockResolvedValue({ outcome: "settled" }),
  };
  const model: CompensationModelPort = { estimate: estimatePay };
  return {
    store,
    model,
    claimCompensation,
    settleCompensation,
    estimatePay,
    claim,
  };
}

describe("runCompensationEstimate", () => {
  it("admits before the paid call, bounds confidence, and returns only an outcome", async () => {
    const h = harness();
    const outcome = await runCompensationEstimate(h.store, h.model, estimateId);
    expect(outcome).toBe("settled");
    expect(h.claimCompensation).toHaveBeenCalledWith(estimateId);
    expect(h.claimCompensation.mock.invocationCallOrder[0]).toBeLessThan(
      h.estimatePay.mock.invocationCallOrder[0] ?? 0,
    );
    expect(h.estimatePay.mock.invocationCallOrder[0]).toBeLessThan(
      h.settleCompensation.mock.invocationCallOrder[0] ?? 0,
    );
    expect(h.settleCompensation).toHaveBeenCalledWith({
      estimateId,
      claimToken,
      estimate: {
        ...estimate(),
        base: { ...estimate().base, confidence: 4 },
        bonus: { ...estimate().bonus, confidence: 4 },
        equity: { ...estimate().equity, confidence: 4 },
        total: { ...estimate().total, confidence: 4 },
      },
      usage: null,
      failureCode: null,
    });
    const request = h.estimatePay.mock.calls[0]?.[0];
    expect(request?.model).toBe(h.claim.model);
    expect(request?.promptTemplate).toBe(h.claim.promptTemplate);
    expect(request?.jsonSchema).toEqual(h.claim.jsonSchema);
    const sent = JSON.stringify(request);
    expect(sent).not.toContain("Avery");
    expect(sent).not.toContain("provider-person-id");
    expect(sent).not.toContain("linkedin");
    expect(sent).not.toContain("roleBudget");
    expect(outcome).not.toContain(currentJob.employerName);
  });

  it.each([
    null,
    { redacted: true },
    profile({ currentEmployment: [] }),
    profile({ currentEmployment: [{ ...currentJob, title: null }] }),
  ])(
    "settles an unusable profile without calling the model",
    async (snapshot) => {
      const h = harness(snapshot);
      expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
        "settled",
      );
      expect(h.estimatePay).not.toHaveBeenCalled();
      expect(h.settleCompensation).toHaveBeenCalledWith({
        estimateId,
        claimToken,
        estimate: null,
        usage: {
          inputTokens: 0,
          outputTokens: 0,
          cachedInputTokens: 0,
          reasoningTokens: 0,
          webSearchCalls: 0,
        },
        failureCode: "profile_unavailable",
      });
    },
  );

  it.each(["settled", "unavailable"] as const)(
    "returns a %s claim without a paid call or settlement",
    async (outcome) => {
      const h = harness();
      h.claimCompensation.mockResolvedValue({ outcome });
      expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
        outcome,
      );
      expect(h.estimatePay).not.toHaveBeenCalled();
      expect(h.settleCompensation).not.toHaveBeenCalled();
    },
  );

  it("rejects a profile whose UTF-8 size exceeds the paid-attempt budget", async () => {
    const h = harness(
      profile({
        pastEmployment: Array.from({ length: 20 }, () => ({
          ...currentJob,
          title: "工".repeat(300),
          employerName: "社".repeat(300),
          endDate: { precision: "month", value: "2023-01" },
        })),
        profileText: "Built testing agents. ".repeat(180),
      }),
    );
    expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
      "settled",
    );
    expect(h.estimatePay).not.toHaveBeenCalled();
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "profile_unavailable",
        usage: expect.objectContaining({ inputTokens: 0, outputTokens: 0 }),
      }),
    );
  });

  it("returns the busy lease without dispatching a second call", async () => {
    const h = harness();
    const busy = { outcome: "busy", retryAt: "2026-11-30T00:02:00Z" } as const;
    h.claimCompensation.mockResolvedValue(busy);
    expect(await runCompensationEstimate(h.store, h.model, estimateId)).toEqual(
      busy,
    );
    expect(h.estimatePay).not.toHaveBeenCalled();
    expect(h.settleCompensation).not.toHaveBeenCalled();
  });

  it("returns a stale settlement so a superseded worker cannot claim success", async () => {
    const h = harness();
    h.settleCompensation.mockResolvedValue("stale");
    expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
      "stale",
    );
  });

  it.each([
    { employer: "Invented Employer", title: currentJob.title },
    { employer: currentJob.employerName, title: "Chief Executive Officer" },
  ])("rejects an invented current role", async (currentRole) => {
    const h = harness();
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: { ...estimate(), currentRole },
      usage: null,
    });
    expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
      "settled",
    );
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: null,
        failureCode: "output_invalid",
      }),
    );
  });

  it.each([
    [profile({ profileText: "Built testing agents." }), 2],
    [profile({ currentEmployment: [{ ...currentJob, startDate: null }] }), 2],
    [
      profile({
        location: null,
        currentEmployment: [{ ...currentJob, location: null }],
      }),
      1,
    ],
  ] as const)(
    "reduces confidence for incomplete professional context",
    async (snapshot, confidence) => {
      const h = harness(snapshot);
      await runCompensationEstimate(h.store, h.model, estimateId);
      const result = h.settleCompensation.mock.calls[0]?.[0].estimate;
      expect(result?.base).toMatchObject({ status: "estimated", confidence });
      expect(result?.total).toMatchObject({ status: "estimated", confidence });
    },
  );

  it.each(["provider_unavailable", "output_invalid"] as const)(
    "settles %s as an unavailable estimate",
    async (code) => {
      const h = harness();
      h.estimatePay.mockResolvedValue({ outcome: "failed", code });
      expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
        "settled",
      );
      expect(h.settleCompensation).toHaveBeenCalledWith({
        estimateId,
        claimToken,
        estimate: null,
        usage: null,
        failureCode: code,
      });
    },
  );

  it("preserves an explicit model abstention without reporting invalid output", async () => {
    const h = harness();
    h.estimatePay.mockResolvedValue({ outcome: "unavailable", usage: null });
    expect(await runCompensationEstimate(h.store, h.model, estimateId)).toBe(
      "settled",
    );
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: null,
        failureCode: null,
      }),
    );
  });

  it("preserves paid usage when the model abstains", async () => {
    const h = harness();
    const usage = {
      inputTokens: 1_000,
      cachedInputTokens: 100,
      outputTokens: 200,
      reasoningTokens: 50,
      webSearchCalls: 0,
    };
    h.estimatePay.mockResolvedValue({ outcome: "unavailable", usage });
    await runCompensationEstimate(h.store, h.model, estimateId);
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({ estimate: null, usage, failureCode: null }),
    );
  });

  it("preserves paid usage when a received response is invalid", async () => {
    const h = harness();
    const usage = {
      inputTokens: 1_000,
      cachedInputTokens: 0,
      outputTokens: 200,
      reasoningTokens: 0,
      webSearchCalls: 0,
    };
    h.estimatePay.mockResolvedValue({
      outcome: "failed",
      code: "output_invalid",
      usage,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: null,
        usage,
        failureCode: "output_invalid",
      }),
    );
  });

  it("keeps a total with uncertain equity below the hiding confidence threshold", async () => {
    const h = harness();
    const raw = estimate();
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: {
        ...raw,
        equity: { ...raw.equity, confidenceReason: "component_assumptions" },
      },
      usage: null,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    const result = h.settleCompensation.mock.calls[0]?.[0].estimate;
    expect(result?.base).toMatchObject({ status: "estimated", confidence: 4 });
    expect(result?.equity).toMatchObject({
      status: "estimated",
      confidence: 3,
    });
    expect(result?.total).toMatchObject({
      status: "estimated",
      confidence: 3,
      confidenceReason: "component_assumptions",
    });
  });

  it("preserves a lower confidence suggested by the model", async () => {
    const h = harness();
    const low = estimate();
    for (const component of [low.base, low.bonus, low.equity, low.total]) {
      if (component.status === "estimated") component.confidence = 2;
    }
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: low,
      usage: null,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    const settled = h.settleCompensation.mock.calls[0]?.[0].estimate;
    expect(settled?.base).toMatchObject({ confidence: 2 });
    expect(settled?.total).toMatchObject({ confidence: 2 });
  });

  it("keeps the primary of concurrent current jobs below the hiding confidence", async () => {
    const h = harness(
      profile({
        currentEmployment: [
          currentJob,
          { ...currentJob, employerName: "Example Studio", title: "Advisor" },
        ],
      }),
    );
    await runCompensationEstimate(h.store, h.model, estimateId);
    const settled = h.settleCompensation.mock.calls[0]?.[0];
    expect(settled?.failureCode).toBeNull();
    expect(settled?.estimate?.currentRole).toEqual({
      employer: currentJob.employerName,
      title: currentJob.title,
    });
    expect(settled?.estimate?.base).toMatchObject({
      confidence: 3,
      confidenceReason: "role_scope_unclear",
    });
  });

  it("names the unclear role scope for concurrent jobs even when the model was already unsure", async () => {
    const h = harness(
      profile({
        currentEmployment: [
          currentJob,
          { ...currentJob, employerName: "Example Studio", title: "Advisor" },
        ],
      }),
    );
    const unsure = estimate();
    for (const component of [unsure.base, unsure.total])
      if (component.status === "estimated") component.confidence = 2;
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: unsure,
      usage: null,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    const settled = h.settleCompensation.mock.calls[0]?.[0];
    expect(settled?.estimate?.base).toMatchObject({
      confidence: 2,
      confidenceReason: "role_scope_unclear",
    });
  });

  it("refuses a job that is not one of the concurrent current jobs", async () => {
    const h = harness(
      profile({
        currentEmployment: [
          currentJob,
          { ...currentJob, employerName: "Example Studio", title: "Advisor" },
        ],
      }),
    );
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: {
        ...estimate(),
        currentRole: { employer: "Former Employer", title: currentJob.title },
      },
      usage: null,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: null,
        failureCode: "output_invalid",
      }),
    );
  });

  it("validates malformed output before settlement", async () => {
    const h = harness();
    h.estimatePay.mockResolvedValue({
      outcome: "estimated",
      estimate: { ...estimate(), total: estimate().base },
      usage: null,
    });
    await runCompensationEstimate(h.store, h.model, estimateId);
    expect(h.settleCompensation).toHaveBeenCalledWith(
      expect.objectContaining({
        estimate: null,
        failureCode: "output_invalid",
      }),
    );
  });
});

describe("readCandidateCompensation", () => {
  it("shares the boundary used by database reads", () => {
    expect(readCandidateCompensation(estimate())).toEqual(estimate());
    expect(
      readCandidateCompensation({ ...estimate(), candidateName: "Unexpected" }),
    ).toBeNull();
    expect(readCandidateCompensation({ schemaVersion: 99 })).toBeNull();
    expect(readCandidateCompensation(null)).toBeNull();
  });
});
