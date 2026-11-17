import { describe, expect, it, vi } from "vitest";

import type {
  LoadSourcingRunHiddenVerdictsOutcome,
  SourcingHiddenVerdict,
  SourcingHiddenVerdictRow,
} from "../src/sourcing-hidden-verdicts.ts";
import { loadSourcingHiddenVerdictSummary } from "../src/sourcing-hidden-verdicts.ts";
import type {
  AgentSourcingPackRow,
  AgentSourcingPacksOutcome,
} from "../src/sourcing-packs.ts";

const actor = {
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
};
const query = {
  ...actor,
  roleId: "00000000-0000-4000-8000-0000000000a2",
  runId: "00000000-0000-4000-8000-0000000000d1",
};
const resultId = (index: number) =>
  `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`;

const pack: AgentSourcingPackRow = {
  createdAt: new Date("2026-11-13T12:00:00.000Z"),
  matchCount: 1,
  nearMissCount: 1,
  readable: true,
  requirements: [
    { id: "payments", label: "Worked on payments", protected: false },
    { id: "age", label: "Under thirty", protected: true },
    { id: "lead", label: "Has led a team", protected: false },
  ],
  runId: query.runId,
  runNumber: 3,
  source: "exa_search",
  status: "completed",
  strategyId: "00000000-0000-4000-8000-000000000091",
  strategyVersionId: "00000000-0000-4000-8000-0000000000a1",
  threadNumber: 1,
};

function packs(
  override: Partial<AgentSourcingPackRow> | AgentSourcingPacksOutcome = {},
): AgentSourcingPacksOutcome {
  return "outcome" in override
    ? override
    : {
        outcome: "loaded",
        packs: [{ ...pack, ...override }],
        totalCount: 1,
      };
}

function row(
  index: number,
  verdicts: Readonly<Record<string, SourcingHiddenVerdict>>,
): SourcingHiddenVerdictRow {
  return {
    personId: `00000000-0000-4000-8000-0000000003${String(index).padStart(2, "0")}`,
    requirements: Object.entries(verdicts).map(([id, verdict]) => ({
      explanation: "Synthetic explanation.",
      id,
      label: id,
      status: verdict === "met" ? "pass" : "fail",
      verdict,
    })),
    resultId: resultId(index),
  };
}

function ports(
  pages: readonly LoadSourcingRunHiddenVerdictsOutcome[],
  packOutcome: AgentSourcingPacksOutcome = packs(),
) {
  const read = vi.fn();
  for (const page of pages) read.mockResolvedValueOnce(page);
  return {
    loadAgentSourcingPacks: vi.fn().mockResolvedValue(packOutcome),
    loadAgentSourcingResults: vi.fn(),
    loadSourcingRunHiddenVerdicts: read,
  };
}

describe("loadSourcingHiddenVerdictSummary", () => {
  it("counts each verdict per visible requirement and never names a protected one", async () => {
    const fake = ports([
      {
        hasNext: false,
        hiddenCount: 3,
        outcome: "loaded",
        rows: [
          row(1, { age: "not", payments: "not" }),
          row(2, { age: "not", lead: "partly", payments: "not" }),
          row(3, { lead: "not_enough_evidence", payments: "partly" }),
        ],
      },
    ]);

    const result = await loadSourcingHiddenVerdictSummary(fake, query);

    expect(result).toEqual({
      ok: true,
      summary: {
        countedPeople: 3,
        countsAreSample: false,
        hiddenCount: 3,
        packId: query.runId,
        protectedRequirementCount: 1,
        requirements: [
          {
            id: "payments",
            label: "Worked on payments",
            met: 0,
            notEnoughEvidence: 0,
            notMet: 2,
            partly: 1,
          },
          {
            id: "lead",
            label: "Has led a team",
            met: 0,
            notEnoughEvidence: 1,
            notMet: 0,
            partly: 1,
          },
        ],
        runNumber: 3,
      },
    });
    expect(JSON.stringify(result)).not.toContain("Under thirty");
    expect(JSON.stringify(result)).not.toContain("Synthetic explanation");
    expect(JSON.stringify(result)).not.toContain("personId");
  });

  it("pages through the Hidden people by the last result id", async () => {
    const fake = ports([
      {
        hasNext: true,
        hiddenCount: 2,
        outcome: "loaded",
        rows: [row(1, { payments: "not" })],
      },
      {
        hasNext: false,
        hiddenCount: 2,
        outcome: "loaded",
        rows: [row(2, { payments: "met" })],
      },
    ]);

    const result = await loadSourcingHiddenVerdictSummary(fake, query);

    expect(fake.loadSourcingRunHiddenVerdicts.mock.calls).toEqual([
      [expect.objectContaining({ afterResultId: null, limit: 100 })],
      [expect.objectContaining({ afterResultId: resultId(1), limit: 100 })],
    ]);
    expect(result).toMatchObject({
      ok: true,
      summary: { countedPeople: 2, countsAreSample: false },
    });
  });

  it("says its counts are a sample when the pages run out first", async () => {
    const fake = ports(
      Array.from({ length: 20 }, (_, page) => ({
        hasNext: true,
        hiddenCount: 2_500,
        outcome: "loaded" as const,
        rows: [row(page + 1, { payments: "not" })],
      })),
    );

    const result = await loadSourcingHiddenVerdictSummary(fake, query);

    expect(fake.loadSourcingRunHiddenVerdicts).toHaveBeenCalledTimes(20);
    expect(result).toMatchObject({
      ok: true,
      summary: { countedPeople: 20, countsAreSample: true, hiddenCount: 2_500 },
    });
  });

  it("reports zero Hidden people with verdicts as zero counts", async () => {
    const fake = ports([
      { hasNext: false, hiddenCount: 0, outcome: "loaded", rows: [] },
    ]);
    const result = await loadSourcingHiddenVerdictSummary(fake, query);
    expect(result).toMatchObject({
      ok: true,
      summary: { countedPeople: 0, countsAreSample: false, hiddenCount: 0 },
    });
  });

  it.each([
    [{ outcome: "actor_forbidden" as const }, "forbidden"],
    [{ outcome: "role_not_found" as const }, "not_found"],
    [{ outcome: "run_not_found" as const }, "not_found"],
    [{ outcome: "invalid_request" as const }, "unavailable"],
  ])(
    "maps a pack refusal %j to %s without reading verdicts",
    async (outcome, kind) => {
      const fake = ports([], packs(outcome));
      const result = await loadSourcingHiddenVerdictSummary(fake, query);
      expect(result).toMatchObject({ error: { kind }, ok: false });
      expect(fake.loadSourcingRunHiddenVerdicts).not.toHaveBeenCalled();
    },
  );

  it("refuses a run whose pack is not readable yet", async () => {
    const fake = ports([], packs({ readable: false }));
    const result = await loadSourcingHiddenVerdictSummary(fake, query);
    expect(result).toMatchObject({ error: { kind: "conflict" }, ok: false });
    expect(fake.loadSourcingRunHiddenVerdicts).not.toHaveBeenCalled();
  });

  it("refuses a pack that carries no requirements", async () => {
    const fake = ports([], packs({ requirements: null }));
    const result = await loadSourcingHiddenVerdictSummary(fake, query);
    expect(result).toMatchObject({ error: { kind: "unavailable" }, ok: false });
  });

  it.each([
    ["actor_forbidden" as const, "forbidden"],
    ["run_not_found" as const, "not_found"],
  ])("maps a verdict read %s to %s", async (outcome, kind) => {
    const fake = ports([{ outcome }]);
    const result = await loadSourcingHiddenVerdictSummary(fake, query);
    expect(result).toMatchObject({ error: { kind }, ok: false });
  });
});
