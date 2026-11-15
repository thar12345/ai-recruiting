import { describe, expect, it, vi } from "vitest";

import type { SourcingChecklistEvidence } from "../src/sourcing-run.ts";
import type { SourcingCardProfilesPort } from "../src/sourcing-card-profiles.ts";
import type {
  AgentPackSuppressionOutcome,
  AgentSourcingFeedback,
  AgentSourcingPackRow,
  AgentSourcingPacksOutcome,
  AgentSourcingResultsOutcome,
  SourcingPacksPort,
} from "../src/sourcing-packs.ts";
import {
  candidateInitials,
  listSourcingPacks,
  loadAgentPackSuppression,
  loadAgentSourcingFeedback,
  loadAgentSourcingThread,
  loadSourcingCandidate,
  loadSourcingPack,
  loadSourcingPackFrame,
  sourcingCardsBandQuery,
  sourcingRequirementVerdict,
  sourcingRequirementVerdicts,
} from "../src/sourcing-packs.ts";
import type {
  LoadSourcingRunResultsPagePortResult,
  SourcingRunPort,
  SourcingRunResultRow,
} from "../src/sourcing-run.ts";

const ids = Object.freeze({
  actorAuthUserId: "00000000-0000-4000-8000-000000000001",
  actorMemberId: "00000000-0000-4000-8000-000000000002",
  packId: "00000000-0000-4000-8000-0000000000d1",
  roleId: "00000000-0000-4000-8000-0000000000a2",
  threadId: "00000000-0000-4000-8000-000000000091",
  versionId: "00000000-0000-4000-8000-0000000000a1",
});
const actor = {
  actorAuthUserId: ids.actorAuthUserId,
  actorMemberId: ids.actorMemberId,
};
const resultId = (index: number) =>
  `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`;
const personId = (index: number) =>
  `00000000-0000-4000-8000-0000000003${String(index).padStart(2, "0")}`;

const detail = {
  ageBasis: null,
  companyHeadcount: null,
  companyRoundOn: null,
  companyStage: null,
  definitionId: null,
  employer: null,
  estimatedAge: null,
  graduationYear: null,
  growthMeasured: null,
  growthPctPerYear: null,
  inferredGender: null,
  months: null,
  promotions: null,
  stageMeasured: null,
  truncated: null,
  years: null,
};

type Status = "pass" | "near" | "fail" | "unverified" | "pending_judgement";
type Judgement = {
  explanation: string;
  verdict: "met" | "partly" | "not" | "not_enough_evidence";
} | null;

function evidence(
  requirements: readonly (readonly [string, Status, Judgement?])[],
): SourcingChecklistEvidence {
  return {
    closeness: 1,
    evaluatorVersion: 2,
    judgement: { state: "none" },
    profileSchemaVersion: 2,
    provider: "exa",
    requirements: requirements.map(([id, status, judgement]) => ({
      closeness: null,
      evidence: detail,
      id,
      judgement: judgement ?? null,
      status,
    })),
    schemaVersion: 7,
  };
}

function row(
  index: number,
  band: "match" | "near_miss",
  checklistEvidence: SourcingChecklistEvidence | null,
  fullName = "Synthetic Person",
): SourcingRunResultRow {
  return {
    alsoIn: null,
    band,
    candidacyId: null,
    checklistEvidence,
    currentCompanyName: null,
    currentTitle: null,
    displayedScore: null,
    eligibility: "eligible",
    evaluatedScore: null,
    evaluationKind: "checklist",
    fullName,
    fullyScored: true,
    headline: null,
    linkedinUrl: null,
    matchRank: index,
    matchScore: null,
    notFullyScored: false,
    providerRank: index,
    rankingReason: null,
    resultId: resultId(index),
    scoringState: null,
    signalScores: {} as SourcingRunResultRow["signalScores"],
    tier: null,
  };
}

const requirements = [
  { id: "held-the-role", label: "Held the role", protected: false },
  { id: "early-career", label: "Early career", protected: true },
  { id: "payments", label: "Payments depth", protected: false },
] as const;

function packRow(
  overrides: Partial<AgentSourcingPackRow> = {},
): AgentSourcingPackRow {
  return {
    createdAt: new Date("2026-11-01T10:00:00.000Z"),
    matchCount: 2,
    nearMissCount: 1,
    readable: true,
    requirements,
    runId: ids.packId,
    runNumber: 3,
    source: "crust_search",
    status: "completed",
    strategyId: ids.threadId,
    strategyVersionId: ids.versionId,
    threadNumber: 2,
    ...overrides,
  };
}

function page(
  rows: readonly SourcingRunResultRow[],
  totalCount = rows.length,
): LoadSourcingRunResultsPagePortResult {
  return {
    companyOptions: [],
    outcome: "loaded",
    pagination: {
      hasNext: false,
      hasPrevious: false,
      page: 1,
      pageSize: 50,
      rangeEnd: rows.length,
      rangeStart: rows.length === 0 ? 0 : 1,
      totalCount,
      totalPages: 1,
    },
    rows,
    run: {} as never,
  };
}

function ports(
  options: Readonly<{
    matches?: readonly SourcingRunResultRow[];
    nearMisses?: readonly SourcingRunResultRow[];
    pack?: AgentSourcingPacksOutcome;
    pagesOutcome?: LoadSourcingRunResultsPagePortResult;
    results?: AgentSourcingResultsOutcome;
  }> = {},
) {
  const matches = options.matches ?? [
    row(1, "match", evidence([["held-the-role", "pass"]]), "Ada Lovelace"),
    row(2, "match", null, "Grace Brewster Murray Hopper"),
  ];
  const nearMisses = options.nearMisses ?? [
    row(
      3,
      "near_miss",
      evidence([
        ["held-the-role", "near"],
        ["early-career", "fail"],
        [
          "payments",
          "pass",
          { explanation: "Built the ledger.", verdict: "partly" },
        ],
      ]),
      "Linus",
    ),
  ];
  const loadAgentSourcingPacks = vi.fn((): Promise<AgentSourcingPacksOutcome> =>
    Promise.resolve(
      options.pack ?? {
        outcome: "loaded",
        packs: [packRow()],
        totalCount: 1,
      },
    ),
  );
  const loadAgentSourcingResults = vi.fn(
    (command: {
      resultIds: readonly string[];
    }): Promise<AgentSourcingResultsOutcome> =>
      Promise.resolve(
        options.results ?? {
          outcome: "loaded",
          rows: command.resultIds.map((id) => ({
            band:
              id === resultId(3) ? ("near_miss" as const) : ("match" as const),
            checklistEvidence: null,
            personId: personId(Number(id.slice(-2))),
            resultId: id,
          })),
        },
      ),
  );
  const loadSourcingRunResultsPage = vi.fn(
    (command: {
      band?: string;
    }): Promise<LoadSourcingRunResultsPagePortResult> =>
      Promise.resolve(
        options.pagesOutcome ??
          (command.band === "match"
            ? page(matches, matches.length + 3)
            : page(nearMisses)),
      ),
  );
  const port: SourcingPacksPort &
    Pick<SourcingRunPort, "loadSourcingRunResultsPage"> = {
    loadAgentSourcingPacks,
    loadAgentSourcingResults,
    loadSourcingRunResultsPage:
      loadSourcingRunResultsPage as SourcingRunPort["loadSourcingRunResultsPage"],
  };
  return {
    loadAgentSourcingPacks,
    loadAgentSourcingResults,
    loadSourcingRunResultsPage,
    port,
  };
}

describe("sourcingRequirementVerdict", () => {
  it.each([
    ["pass", null, "met"],
    ["unverified", null, "not_confirmed"],
    ["pending_judgement", null, "not_confirmed"],
    ["near", null, "short"],
    ["fail", null, "short"],
  ] as const)("maps the %s status to %s", (status, judgement, verdict) => {
    expect(sourcingRequirementVerdict(status, judgement)).toBe(verdict);
  });

  it.each([
    ["met", "met"],
    ["not_enough_evidence", "not_confirmed"],
    ["partly", "short"],
    ["not", "short"],
  ] as const)(
    "maps the judge's %s to %s whatever the status says",
    (judgement, verdict) => {
      for (const status of [
        "pass",
        "near",
        "fail",
        "unverified",
        "pending_judgement",
      ] as const) {
        expect(sourcingRequirementVerdict(status, judgement)).toBe(verdict);
      }
    },
  );

  it("only ever answers one of the three words", () => {
    expect(sourcingRequirementVerdicts).toEqual([
      "met",
      "not_confirmed",
      "short",
    ]);
  });
});

describe("sourcingCardsBandQuery", () => {
  it("turns every other filter off and asks for the first page of the size", () => {
    expect(sourcingCardsBandQuery("near_miss", 1, 50)).toEqual({
      band: "near_miss",
      company: null,
      page: 1,
      pageSize: 50,
      review: "all",
      score: "all",
      tier: "all",
    });
    expect(Object.isFrozen(sourcingCardsBandQuery("match", 2, 25))).toBe(true);
  });

  it("adds the decision filter the pack panel reads a tab with, and leaves every other off", () => {
    expect(sourcingCardsBandQuery("match", 1, 50, "undecided")).toEqual({
      band: "match",
      company: null,
      page: 1,
      pageSize: 50,
      review: "undecided",
      score: "all",
      tier: "all",
    });
    expect(sourcingCardsBandQuery("all", 2, 50, "approved")).toMatchObject({
      band: "all",
      page: 2,
      review: "approved",
    });
  });
});

describe("candidateInitials", () => {
  it.each([
    ["Ada Lovelace", "AL"],
    ["Grace Brewster Murray Hopper", "GH"],
    ["linus", "L"],
    ["  maría  josé  ", "MJ"],
    ["Émile Zola", "ÉZ"],
    ["", "?"],
    ["   ", "?"],
  ])("draws %s as %s", (name, initials) => {
    expect(candidateInitials(name)).toBe(initials);
  });
});

describe("listSourcingPacks", () => {
  it("reads the Role's packs with the limit and names the thread", async () => {
    const { loadAgentSourcingPacks, port } = ports();

    const result = await listSourcingPacks(port, {
      ...actor,
      limit: 10,
      roleId: ids.roleId,
    });

    expect(loadAgentSourcingPacks).toHaveBeenCalledWith({
      ...actor,
      limit: 10,
      roleId: ids.roleId,
      runId: null,
    });
    expect(result).toEqual({
      ok: true,
      packs: [
        {
          createdAt: new Date("2026-11-01T10:00:00.000Z"),
          matches: 2,
          nearMisses: 1,
          packId: ids.packId,
          readable: true,
          runNumber: 3,
          source: "crust_search",
          status: "completed",
          threadId: ids.threadId,
          threadNumber: 2,
        },
      ],
      total: 1,
    });
  });

  it.each([
    ["actor_forbidden", "sourcing_pack_forbidden"],
    ["role_not_found", "sourcing_pack_not_found"],
    ["run_not_found", "sourcing_pack_not_found"],
    ["invalid_request", "sourcing_pack_unavailable"],
  ] as const)("maps a %s answer to %s", async (outcome, code) => {
    const { port } = ports({ pack: { outcome } });

    const result = await listSourcingPacks(port, {
      ...actor,
      limit: 5,
      roleId: ids.roleId,
    });

    expect(result).toMatchObject({ error: { code }, ok: false });
  });
});

describe("loadSourcingPack", () => {
  it("reads the same two band pages the Sourcing tab reads and the pack's people", async () => {
    const {
      loadAgentSourcingPacks,
      loadAgentSourcingResults,
      loadSourcingRunResultsPage,
      port,
    } = ports();

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(loadAgentSourcingPacks).toHaveBeenCalledWith({
      ...actor,
      limit: 1,
      roleId: ids.roleId,
      runId: ids.packId,
    });
    expect(
      loadSourcingRunResultsPage.mock.calls.map(([command]) => command),
    ).toEqual(
      (["match", "near_miss"] as const).map((band) => ({
        ...actor,
        ...sourcingCardsBandQuery(band, 1, 50),
        roleId: ids.roleId,
        runId: ids.packId,
        strategyId: ids.threadId,
      })),
    );
    expect(loadAgentSourcingResults).toHaveBeenCalledTimes(1);
    expect(loadAgentSourcingResults).toHaveBeenCalledWith({
      ...actor,
      resultIds: [resultId(1), resultId(2), resultId(3)],
      roleId: ids.roleId,
      runId: ids.packId,
    });
    expect(result).toMatchObject({
      ok: true,
      pack: {
        matches: 5,
        nearMisses: 1,
        packId: ids.packId,
        requirements,
        threadId: ids.threadId,
      },
    });
  });

  it("gives each candidate its id, person, initials, band and a verdict per requirement in order", async () => {
    const { port } = ports();

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(result.ok && result.pack.matchCandidates).toEqual([
      {
        band: "match",
        candidateId: resultId(1),
        initials: "AL",
        personId: personId(1),
        verdicts: ["met", "not_confirmed", "not_confirmed"],
      },
      {
        band: "match",
        candidateId: resultId(2),
        initials: "GH",
        personId: personId(2),
        verdicts: ["not_confirmed", "not_confirmed", "not_confirmed"],
      },
    ]);
    expect(result.ok && result.pack.nearMissCandidates).toEqual([
      {
        band: "near_miss",
        candidateId: resultId(3),
        initials: "L",
        personId: personId(3),
        verdicts: ["short", "short", "short"],
      },
    ]);
  });

  it("carries no evidence value and no name", async () => {
    const { port } = ports();

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("Lovelace");
    expect(serialized).not.toContain("Built the ledger.");
    expect(serialized).not.toContain("explanation");
  });

  it("reads no person when the pack has no candidates", async () => {
    const { loadAgentSourcingResults, port } = ports({
      matches: [],
      nearMisses: [],
    });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(loadAgentSourcingResults).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      ok: true,
      pack: { matchCandidates: [], nearMissCandidates: [] },
    });
  });

  it("drops a candidate whose person the door did not return", async () => {
    const { port } = ports({
      results: {
        outcome: "loaded",
        rows: [
          {
            band: "match",
            checklistEvidence: null,
            personId: personId(1),
            resultId: resultId(1).toUpperCase(),
          },
        ],
      },
    });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(
      result.ok && result.pack.matchCandidates.map((c) => c.candidateId),
    ).toEqual([resultId(1)]);
    expect(result.ok && result.pack.nearMissCandidates).toEqual([]);
  });

  it.each(["queued", "running", "failed"] as const)(
    "refuses a %s pack as not ready before reading a candidate",
    async (status) => {
      const { loadSourcingRunResultsPage, port } = ports({
        pack: {
          outcome: "loaded",
          packs: [packRow({ readable: false, status })],
          totalCount: 1,
        },
      });

      const result = await loadSourcingPack(port, {
        ...actor,
        packId: ids.packId,
        roleId: ids.roleId,
      });

      expect(result).toMatchObject({
        error: { code: "sourcing_pack_not_ready" },
        ok: false,
      });
      expect(loadSourcingRunResultsPage).not.toHaveBeenCalled();
    },
  );

  it("refuses a pack the door answered without its requirements", async () => {
    const { port } = ports({
      pack: {
        outcome: "loaded",
        packs: [packRow({ requirements: null })],
        totalCount: 1,
      },
    });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(result).toMatchObject({
      error: { code: "sourcing_pack_unavailable" },
      ok: false,
    });
  });

  it.each([
    ["actor_forbidden", "sourcing_pack_forbidden"],
    ["run_not_found", "sourcing_pack_not_found"],
  ] as const)("maps %s from the pack door to %s", async (outcome, code) => {
    const { port } = ports({ pack: { outcome } });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(result).toMatchObject({ error: { code }, ok: false });
  });

  it.each([
    ["sourcing_pack_forbidden", "actor_forbidden"],
    ["sourcing_pack_not_found", "run_not_found"],
  ] as const)("maps a results page refusal to %s", async (code, outcome) => {
    const { port } = ports({ pagesOutcome: { outcome } });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(result).toMatchObject({ error: { code }, ok: false });
  });

  it("maps a refusal from the person door", async () => {
    const { port } = ports({ results: { outcome: "actor_forbidden" } });

    const result = await loadSourcingPack(port, {
      ...actor,
      packId: ids.packId,
      roleId: ids.roleId,
    });

    expect(result).toMatchObject({
      error: { code: "sourcing_pack_forbidden" },
      ok: false,
    });
  });
});

type Profile = Extract<
  Awaited<ReturnType<SourcingCardProfilesPort["loadSourcingCardProfiles"]>>,
  { outcome: "loaded" }
>["rows"][number]["profile"];

function loadedProfile(
  overrides: Partial<
    NonNullable<Extract<Profile, { status: "loaded" }>>["profile"]
  > = {},
): Profile {
  return {
    profile: {
      collectionEvidence: {
        currentEmployment: {
          invalidWithinLimitCount: null,
          omittedByLimitCount: null,
          receivedCount: null,
        },
        pastEmployment: {
          invalidWithinLimitCount: null,
          omittedByLimitCount: null,
          receivedCount: null,
        },
        schools: {
          invalidWithinLimitCount: null,
          omittedByLimitCount: null,
          receivedCount: null,
        },
      },
      currentCompanyName: "Northwind",
      currentEmployment: [
        {
          employerDomain: null,
          employerName: "Northwind",
          endDate: null,
          startDate: { precision: "month", value: "2025-03" },
          title: "Staff Engineer",
        },
      ],
      currentTitle: "Staff Engineer",
      fullName: "Ada Lovelace",
      headline: "Builds ledgers",
      linkedinUrl: null,
      location: "London",
      pastEmployment: [
        {
          employerDomain: null,
          employerName: "Earlier",
          endDate: { precision: "year", value: "2024" },
          startDate: { precision: "year", value: "2014" },
          title: "Engineer",
        },
      ],
      photoUrl: null,
      richerDetailsSaved: false,
      schools: [],
      ...overrides,
    },
    schemaVersion: 2,
    status: "loaded",
  };
}

function candidatePorts(profile: Profile | null = loadedProfile()) {
  const base = ports();
  const loadSourcingCardProfiles = vi.fn(
    (command: { resultIds: readonly string[] }) =>
      Promise.resolve({
        outcome: "loaded" as const,
        rows:
          profile === null
            ? []
            : command.resultIds.map((id) => ({
                location: null,
                photoUrl: null,
                profile,
                resultId: id,
              })),
      }),
  );
  base.loadAgentSourcingResults.mockImplementation((command) =>
    Promise.resolve({
      outcome: "loaded" as const,
      rows: command.resultIds.map((id) => ({
        band: "near_miss" as const,
        checklistEvidence: evidence([
          ["held-the-role", "pass"],
          ["early-career", "unverified"],
          [
            "payments",
            "near",
            { explanation: "Built the ledger.", verdict: "partly" },
          ],
        ]),
        personId: personId(3),
        resultId: id,
      })),
    }),
  );
  return {
    ...base,
    loadSourcingCardProfiles,
    port: { ...base.port, loadSourcingCardProfiles },
  };
}

describe("loadSourcingCandidate", () => {
  const query = {
    ...actor,
    candidateId: resultId(3),
    now: new Date("2026-11-13T12:00:00.000Z"),
    packId: ids.packId,
    roleId: ids.roleId,
  };

  it("joins the verdicts the pack shows with the saved profile's face and career figures", async () => {
    const { loadAgentSourcingResults, loadSourcingCardProfiles, port } =
      candidatePorts();

    const result = await loadSourcingCandidate(port, query);

    expect(loadAgentSourcingResults).toHaveBeenCalledWith({
      ...actor,
      resultIds: [resultId(3)],
      roleId: ids.roleId,
      runId: ids.packId,
    });
    expect(loadSourcingCardProfiles).toHaveBeenCalledWith({
      ...actor,
      includeProfile: true,
      resultIds: [resultId(3)],
      roleId: ids.roleId,
      runId: ids.packId,
    });
    expect(result).toEqual({
      candidate: {
        band: "near_miss",
        candidateId: resultId(3),
        currentCompanyName: "Northwind",
        currentTitle: "Staff Engineer",
        fullName: "Ada Lovelace",
        headline: "Builds ledgers",
        location: "London",
        monthsInCurrentRole: 19,
        packId: ids.packId,
        personId: personId(3),
        requirements: [
          {
            explanation: null,
            id: "held-the-role",
            label: "Held the role",
            protected: false,
            verdict: "met",
          },
          {
            explanation: null,
            id: "early-career",
            label: "Early career",
            protected: true,
            verdict: "not_confirmed",
          },
          {
            explanation: "Built the ledger.",
            id: "payments",
            label: "Payments depth",
            protected: false,
            verdict: "short",
          },
        ],
        roleId: ids.roleId,
        threadId: ids.threadId,
        yearsOfExperience: 11,
      },
      ok: true,
    });
  });

  it("gives null figures when the profile holds no dates and never overstates a coarse one", async () => {
    const bare = candidatePorts(
      loadedProfile({ currentEmployment: [], pastEmployment: [] }),
    );
    const none = await loadSourcingCandidate(bare.port, query);
    expect(none).toMatchObject({
      candidate: { monthsInCurrentRole: null, yearsOfExperience: null },
      ok: true,
    });

    const coarse = candidatePorts(
      loadedProfile({
        currentEmployment: [
          {
            employerDomain: null,
            employerName: "Northwind",
            endDate: null,
            startDate: { precision: "year", value: "2026" },
            title: "Staff Engineer",
          },
        ],
        pastEmployment: [],
      }),
    );
    const year = await loadSourcingCandidate(coarse.port, query);
    expect(year).toMatchObject({
      candidate: { monthsInCurrentRole: 0, yearsOfExperience: 0 },
      ok: true,
    });
  });

  it("ignores a start date no career could have, so a bad provider date cannot fail the figures", async () => {
    const position = (value: string, precision: "day" | "year") => ({
      employerDomain: null,
      employerName: "Northwind",
      endDate: null,
      startDate: { precision, value },
      title: "Staff Engineer",
    });
    const onlyBad = candidatePorts(
      loadedProfile({
        currentEmployment: [position("0001-01-01", "day")],
        pastEmployment: [
          position("1800", "year"),
          position("2027-02-01", "day"),
        ],
      }),
    );
    const bad = await loadSourcingCandidate(onlyBad.port, query);
    expect(bad).toMatchObject({
      candidate: { monthsInCurrentRole: null, yearsOfExperience: null },
      ok: true,
    });

    const mixed = candidatePorts(
      loadedProfile({
        currentEmployment: [
          position("0001-01-01", "day"),
          position("2025-04-01", "day"),
        ],
        pastEmployment: [position("1800", "year")],
      }),
    );
    const good = await loadSourcingCandidate(mixed.port, query);
    expect(good).toMatchObject({
      candidate: { monthsInCurrentRole: 19, yearsOfExperience: 1 },
      ok: true,
    });
  });

  it("refuses a candidate the results page does not list for the pack", async () => {
    const base = candidatePorts();
    base.loadAgentSourcingResults.mockResolvedValue({
      outcome: "loaded",
      rows: [],
    });

    const result = await loadSourcingCandidate(base.port, query);

    expect(result).toMatchObject({
      error: { code: "sourcing_pack_not_found" },
      ok: false,
    });
    expect(base.loadSourcingCardProfiles).not.toHaveBeenCalled();
  });

  it("refuses an unsupported or missing profile as unavailable", async () => {
    const unsupported = candidatePorts({ status: "unsupported_profile" });
    const missing = candidatePorts(null);

    for (const candidate of [unsupported, missing]) {
      const result = await loadSourcingCandidate(candidate.port, query);
      expect(result).toMatchObject({
        error: { code: "sourcing_pack_unavailable" },
        ok: false,
      });
    }
  });

  it("refuses a pack that is not ready before reading a person", async () => {
    const base = candidatePorts();
    base.loadAgentSourcingPacks.mockResolvedValue({
      outcome: "loaded",
      packs: [packRow({ readable: false, status: "running" })],
      totalCount: 1,
    });

    const result = await loadSourcingCandidate(base.port, query);

    expect(result).toMatchObject({
      error: { code: "sourcing_pack_not_ready" },
      ok: false,
    });
    expect(base.loadAgentSourcingResults).not.toHaveBeenCalled();
  });

  it("maps a forbidden profile read and a missing run", async () => {
    const forbidden = candidatePorts();
    forbidden.loadSourcingCardProfiles.mockResolvedValue({
      outcome: "actor_forbidden",
    } as never);
    expect(await loadSourcingCandidate(forbidden.port, query)).toMatchObject({
      error: { code: "sourcing_pack_forbidden" },
    });

    const gone = candidatePorts();
    gone.loadSourcingCardProfiles.mockResolvedValue({
      outcome: "run_not_found",
    } as never);
    expect(await loadSourcingCandidate(gone.port, query)).toMatchObject({
      error: { code: "sourcing_pack_not_found" },
    });
  });
});

describe("loadAgentPackSuppression", () => {
  const command = {
    ...actor,
    resultIds: [resultId(1), resultId(2)],
    roleId: ids.roleId,
    runId: ids.packId,
  };

  it("passes the actor, Role, run and results to the door and returns what it answers", async () => {
    const loadAgentPackSuppression_ = vi.fn(
      async (): Promise<AgentPackSuppressionOutcome> => ({
        approvedCount: 4,
        approvedSuppressedCount: 1,
        outcome: "loaded",
        suppressedResultIds: [resultId(2)],
      }),
    );
    const result = await loadAgentPackSuppression(
      { loadAgentPackSuppression: loadAgentPackSuppression_ },
      command,
    );
    expect(loadAgentPackSuppression_).toHaveBeenCalledWith(command);
    expect(result).toEqual({
      approvedCount: 4,
      approvedSuppressedCount: 1,
      ok: true,
      suppressedResultIds: [resultId(2)],
    });
  });

  it.each([
    ["actor_forbidden", "sourcing_pack_forbidden"],
    ["role_not_found", "sourcing_pack_not_found"],
    ["run_not_found", "sourcing_pack_not_found"],
    ["invalid_request", "sourcing_pack_unavailable"],
  ] as const)("maps %s to %s", async (outcome, code) => {
    const result = await loadAgentPackSuppression(
      { loadAgentPackSuppression: async () => ({ outcome }) },
      command,
    );
    expect(result).toMatchObject({ error: { code }, ok: false });
  });
});

describe("loadSourcingPackFrame", () => {
  const query = { ...actor, packId: ids.packId, roleId: ids.roleId };

  it("reads one pack's thread, counts, status and requirements, and no candidate", async () => {
    const { loadAgentSourcingPacks, loadAgentSourcingResults, port } = ports();

    const result = await loadSourcingPackFrame(port, query);

    expect(loadAgentSourcingPacks).toHaveBeenCalledExactlyOnceWith({
      ...actor,
      limit: 1,
      roleId: ids.roleId,
      runId: ids.packId,
    });
    expect(loadAgentSourcingResults).not.toHaveBeenCalled();
    expect(result).toEqual({
      ok: true,
      pack: {
        createdAt: new Date("2026-11-01T10:00:00.000Z"),
        matches: 2,
        nearMisses: 1,
        packId: ids.packId,
        readable: true,
        requirements,
        runNumber: 3,
        source: "crust_search",
        status: "completed",
        threadId: ids.threadId,
        threadNumber: 2,
      },
    });
  });

  it("refuses a pack that cannot be read yet as not ready", async () => {
    const { port } = ports({
      pack: {
        outcome: "loaded",
        packs: [packRow({ readable: false, status: "running" })],
        totalCount: 1,
      },
    });
    await expect(loadSourcingPackFrame(port, query)).resolves.toMatchObject({
      error: { code: "sourcing_pack_not_ready" },
      ok: false,
    });
  });

  it("refuses an answer without the requirements it was asked for", async () => {
    const { port } = ports({
      pack: {
        outcome: "loaded",
        packs: [packRow({ requirements: null })],
        totalCount: 1,
      },
    });
    await expect(loadSourcingPackFrame(port, query)).resolves.toMatchObject({
      error: { code: "sourcing_pack_unavailable" },
      ok: false,
    });
  });

  it.each([
    ["actor_forbidden", "sourcing_pack_forbidden"],
    ["role_not_found", "sourcing_pack_not_found"],
    ["run_not_found", "sourcing_pack_not_found"],
    ["invalid_request", "sourcing_pack_unavailable"],
  ] as const)("maps %s to %s", async (outcome, code) => {
    const { port } = ports({ pack: { outcome } });
    await expect(loadSourcingPackFrame(port, query)).resolves.toMatchObject({
      error: { code },
      ok: false,
    });
  });
});

describe("loadAgentSourcingThread", () => {
  const conversationId = "00000000-0000-4000-8000-0000000000c1";
  const query = { ...actor, conversationId, roleId: ids.roleId };

  it("passes the named ids to the door and returns what it loaded", async () => {
    const loadThread = vi.fn(async () => ({
      currentVersionBriefId: null,
      currentVersionId: ids.versionId,
      outcome: "loaded" as const,
      strategyId: ids.threadId,
    }));
    const outcome = await loadAgentSourcingThread(
      { loadAgentSourcingThread: loadThread },
      { ...query, extra: "ignored" } as typeof query,
    );
    expect(loadThread).toHaveBeenCalledWith(query);
    expect(outcome).toEqual({
      currentVersionBriefId: null,
      currentVersionId: ids.versionId,
      outcome: "loaded",
      strategyId: ids.threadId,
    });
  });

  it.each([
    "actor_forbidden",
    "no_thread",
    "not_found",
    "role_not_found",
  ] as const)("returns the door's %s", async (refusal) => {
    expect(
      await loadAgentSourcingThread(
        { loadAgentSourcingThread: async () => ({ outcome: refusal }) },
        query,
      ),
    ).toEqual({ outcome: refusal });
  });

  it("refuses a malformed id without asking the door", async () => {
    const loadThread = vi.fn();
    for (const bad of [
      { ...query, conversationId: "not-an-id" },
      { ...query, roleId: "" },
      { ...query, actorMemberId: "x" },
      { ...query, actorAuthUserId: "x" },
    ]) {
      expect(
        await loadAgentSourcingThread(
          { loadAgentSourcingThread: loadThread },
          bad,
        ),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(loadThread).not.toHaveBeenCalled();
  });
});

describe("loadAgentSourcingFeedback", () => {
  const conversationId = "00000000-0000-4000-8000-0000000000c1";
  const query = { ...actor, conversationId, roleId: ids.roleId, runId: null };
  const counts = { agentBatch: 0, oneByOne: 0 };
  const feedback: AgentSourcingFeedback = {
    brainReasons: [],
    customCounts: counts,
    decided: { approved: counts, rejected: { agentBatch: 2, oneByOne: 3 } },
    packId: ids.packId,
    runCount: 1,
    standardReasons: [
      { code: "too_senior", counts: { agentBatch: 2, oneByOne: 3 } },
    ],
  };

  it("passes the ids and the run to the door and returns the counts", async () => {
    const load = vi.fn(async () => ({ feedback, outcome: "loaded" as const }));
    for (const runId of [null, ids.packId]) {
      expect(
        await loadAgentSourcingFeedback(
          { loadAgentSourcingFeedback: load },
          { ...query, runId },
        ),
      ).toEqual({ feedback, outcome: "loaded" });
      expect(load).toHaveBeenLastCalledWith({ ...query, runId });
    }
  });

  it.each([
    "actor_forbidden",
    "no_search",
    "not_found",
    "role_not_found",
    "run_not_found",
  ] as const)("returns the door's %s", async (refusal) => {
    expect(
      await loadAgentSourcingFeedback(
        { loadAgentSourcingFeedback: async () => ({ outcome: refusal }) },
        query,
      ),
    ).toEqual({ outcome: refusal });
  });

  it("refuses a malformed id or run without asking the door", async () => {
    const load = vi.fn();
    for (const bad of [
      { ...query, conversationId: "nope" },
      { ...query, runId: "nope" },
      { ...query, roleId: "nope" },
    ]) {
      expect(
        await loadAgentSourcingFeedback(
          { loadAgentSourcingFeedback: load },
          bad,
        ),
      ).toEqual({ outcome: "invalid_request" });
    }
    expect(load).not.toHaveBeenCalled();
  });
});
