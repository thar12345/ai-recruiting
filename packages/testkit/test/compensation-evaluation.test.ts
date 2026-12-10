import { describe, expect, it, vi } from "vitest";

import {
  runCompensationEstimate,
  type CompensationJobPort,
  type CompensationModelPort,
} from "@provena/application";
import type {
  CandidateCompensation,
  SourcingProfileV5,
} from "@provena/contracts";
import {
  compareCompensation,
  type CompensationBasis,
  type CompensationComparison,
  type CompensationConfidence,
} from "@provena/domain";

const estimateId = "00000000-0000-4000-8000-000000000901";
const claimToken = "00000000-0000-4000-8000-000000000902";
const currentJob = {
  employerName: "Example Software",
  title: "Software Engineer",
  startDate: { precision: "month", value: "2024-01" },
  endDate: null,
  location: "Toronto, Canada",
  providerCompanyId: "synthetic-employer",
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
    exaPersonId: "synthetic-person",
    linkedinUrl: "https://www.linkedin.com/in/avery-quill",
    location: "Toronto, Canada",
    observedAt: "2026-11-30T00:00:00Z",
    schools: [],
    profileText:
      "## Experience\nBuilt a distributed testing platform used by five engineering teams. Owned the execution service, deployment system, and production reliability.",
    ...changes,
  };
}

type Range = readonly [number, number];
type Available = Extract<
  CandidateCompensation["base"],
  { status: "estimated" }
>;

function component(
  range: Range,
  confidence: CompensationConfidence,
  confidenceReason: Available["confidenceReason"] = "role_and_market_clear",
): Available {
  return {
    status: "estimated",
    range: { min: range[0], max: range[1] },
    confidence,
    confidenceReason,
  };
}

function answer(options: {
  base: Range;
  bonus?: Range;
  equity?: Range | null;
  confidence?: CompensationConfidence;
  currency?: string;
  title?: string;
  bonusAssumptions?: boolean;
}): CandidateCompensation {
  const confidence = options.confidence ?? 5;
  const base = component(options.base, confidence);
  const bonus = component(
    options.bonus ?? [10_000, 20_000],
    options.bonusAssumptions ? 3 : confidence,
    options.bonusAssumptions
      ? "component_assumptions"
      : "role_and_market_clear",
  );
  const equity =
    options.equity === null
      ? ({ status: "unavailable", reason: "component_unknown" } as const)
      : component(options.equity ?? [30_000, 50_000], confidence);
  const total =
    equity.status === "unavailable"
      ? equity
      : component(
          [
            base.range.min + bonus.range.min + equity.range.min,
            base.range.max + bonus.range.max + equity.range.max,
          ],
          options.bonusAssumptions ? 3 : confidence,
          options.bonusAssumptions
            ? "component_assumptions"
            : "role_and_market_clear",
        );
  return {
    schemaVersion: 1,
    currency: options.currency ?? "CAD",
    currentRole: {
      employer: currentJob.employerName,
      title: options.title ?? currentJob.title,
    },
    base,
    bonus,
    equity,
    total,
  };
}

async function evaluate(snapshot: unknown, modelAnswer: CandidateCompensation) {
  let settled = false;
  let saved: CandidateCompensation | null = null;
  const estimate = vi
    .fn<CompensationModelPort["estimate"]>()
    .mockResolvedValue({
      outcome: "estimated",
      estimate: modelAnswer,
      usage: {
        inputTokens: 1_000,
        outputTokens: 250,
        cachedInputTokens: 0,
        reasoningTokens: 50,
        webSearchCalls: 0,
      },
    });
  const store: CompensationJobPort = {
    claimCompensation: async () =>
      settled
        ? { outcome: "settled" }
        : {
            outcome: "claimed",
            claimToken,
            snapshot,
            asOfUtc: "2026-11-30",
            model: "synthetic-model",
            promptTemplate:
              "Estimate annual compensation from supplied work context.",
            reasoningEffort: "low",
            jsonSchema: { type: "object" },
          },
    settleCompensation: async (command) => {
      expect(command.claimToken).toBe(claimToken);
      expect(command.estimateId).toBe(estimateId);
      saved = command.estimate;
      settled = true;
      return "settled";
    },
    deadLetterCompensation: async () => ({ outcome: "settled" }),
  };
  expect(await runCompensationEstimate(store, { estimate }, estimateId)).toBe(
    "settled",
  );
  const firstCallCount = estimate.mock.calls.length;
  expect(await runCompensationEstimate(store, { estimate }, estimateId)).toBe(
    "settled",
  );
  expect(estimate).toHaveBeenCalledTimes(firstCallCount);
  const comparison = (basis: CompensationBasis): CompensationComparison => {
    const pay = saved?.[basis];
    return compareCompensation(
      pay?.status === "estimated" && saved !== null
        ? {
            basis,
            currency: saved.currency,
            range: pay.range,
            confidence: pay.confidence,
          }
        : null,
      {
        basis,
        currency: "CAD",
        min: basis === "base" ? 150_000 : 200_000,
        max: basis === "base" ? 180_000 : 250_000,
      },
    );
  };
  return {
    saved,
    estimate,
    base: comparison("base"),
    total: comparison("total"),
  };
}

const cases = [
  {
    name: "under-budget compensation stays visible",
    snapshot: profile(),
    answer: answer({
      base: [90_000, 110_000],
      bonus: [0, 10_000],
      equity: [20_000, 40_000],
    }),
    base: { status: "below_band", hideByDefault: false },
    total: { status: "below_band", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "public-company compensation entirely above both caps is hidden",
    snapshot: profile(),
    answer: answer({
      base: [190_000, 220_000],
      bonus: [20_000, 30_000],
      equity: [70_000, 100_000],
    }),
    base: { status: "above_budget", hideByDefault: true },
    total: { status: "above_budget", hideByDefault: true },
    available: true,
    calls: 1,
  },
  {
    name: "overlapping compensation stays visible",
    snapshot: profile(),
    answer: answer({
      base: [170_000, 200_000],
      bonus: [20_000, 30_000],
      equity: [50_000, 70_000],
    }),
    base: { status: "overlaps_band", hideByDefault: false },
    total: { status: "overlaps_band", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "private equity uncertainty keeps total visible independently of base",
    snapshot: profile(),
    answer: answer({ base: [190_000, 220_000], equity: null }),
    base: { status: "above_budget", hideByDefault: true },
    total: { status: "unknown", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "variable bonus assumptions cannot hide an above-budget total",
    snapshot: profile(),
    answer: answer({
      base: [160_000, 175_000],
      bonus: [150_000, 250_000],
      equity: [0, 0],
      bonusAssumptions: true,
    }),
    base: { status: "within_band", hideByDefault: false },
    total: { status: "above_budget", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "missing work descriptions cap confidence before filtering",
    snapshot: profile({ profileText: "Engineering." }),
    answer: answer({ base: [220_000, 250_000] }),
    base: { status: "above_budget", hideByDefault: false },
    total: { status: "above_budget", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "a different currency stays visible",
    snapshot: profile(),
    answer: answer({ base: [220_000, 250_000], currency: "USD" }),
    base: { status: "unknown", hideByDefault: false },
    total: { status: "unknown", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "a former employer in a stale headline is insufficient for current pay",
    snapshot: profile({
      currentEmployment: [],
      headline: "Previously at Example Software",
    }),
    answer: answer({ base: [220_000, 250_000] }),
    base: { status: "unknown", hideByDefault: false },
    total: { status: "unknown", hideByDefault: false },
    available: false,
    calls: 0,
  },
  {
    name: "concurrent jobs price the primary job without hiding the candidate",
    snapshot: profile({
      currentEmployment: [
        currentJob,
        { ...currentJob, employerName: "Example Studio", title: "Advisor" },
      ],
    }),
    answer: answer({ base: [220_000, 250_000] }),
    base: { status: "above_budget", hideByDefault: false },
    total: { status: "above_budget", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "early-career low confidence cannot hide a candidate",
    snapshot: profile({
      currentEmployment: [
        {
          ...currentJob,
          title: "Graduate Engineer",
          startDate: { precision: "month", value: "2026-09" },
        },
      ],
    }),
    answer: answer({
      base: [190_000, 220_000],
      title: "Graduate Engineer",
      confidence: 2,
    }),
    base: { status: "above_budget", hideByDefault: false },
    total: { status: "overlaps_band", hideByDefault: false },
    available: true,
    calls: 1,
  },
  {
    name: "founder equity remains unknown while estimated low base remains visible",
    snapshot: profile({
      currentEmployment: [{ ...currentJob, title: "Founder" }],
    }),
    answer: answer({
      base: [80_000, 120_000],
      title: "Founder",
      equity: null,
      confidence: 2,
    }),
    base: { status: "below_band", hideByDefault: false },
    total: { status: "unknown", hideByDefault: false },
    available: true,
    calls: 1,
  },
] as const;

describe("provider-free compensation evaluation contracts", () => {
  it.each(cases)("$name", async (scenario) => {
    const result = await evaluate(scenario.snapshot, scenario.answer);
    expect(result.saved !== null).toBe(scenario.available);
    expect(result.base).toEqual(scenario.base);
    expect(result.total).toEqual(scenario.total);
    expect(result.estimate).toHaveBeenCalledTimes(scenario.calls);
  });

  it("irrelevant identity changes preserve the model input and both comparisons", async () => {
    const original = await evaluate(
      profile(),
      answer({ base: [160_000, 175_000] }),
    );
    const changed = await evaluate(
      profile({
        firstName: "Jordan",
        fullName: "Jordan Vale",
        linkedinUrl: "https://www.linkedin.com/in/jordan-vale",
        photoUrl: "https://images.example.test/jordan.jpg",
        exaPersonId: "another-synthetic-id",
        schools: [
          {
            name: "Another University",
            degree: "Computer Science",
            startYear: 2000,
            endYear: 2004,
          },
        ],
      }),
      answer({ base: [160_000, 175_000] }),
    );
    expect(changed.estimate.mock.calls[0]?.[0]).toEqual(
      original.estimate.mock.calls[0]?.[0],
    );
    expect(changed.saved).toEqual(original.saved);
    expect(changed.base).toEqual(original.base);
    expect(changed.total).toEqual(original.total);
  });
});
