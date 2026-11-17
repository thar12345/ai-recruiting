import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolContext,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  agentToolFakeIds as ids,
  agentSourcingFakeIds,
  fakeCandidacyId,
  fakeSnapshotId,
  testUuid,
  type AgentToolFakeCandidate,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
  type AgentToolFakeRun,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_propose_decisions",
)!;
const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
const packId = agentSourcingFakeIds.packCompleted;
const roleId = ids.roleA1;

const requirements = [
  { id: "held-the-role", label: "Held the role", protected: false },
  { id: "early-career", label: "Early career builder", protected: true },
  { id: "payments", label: "Payments depth", protected: false },
] as const;

const employers = [
  "Goldman Sachs Group, Inc.",
  "Barclays PLC",
  "Stripe",
  "JPMorgan Chase & Co.",
];

/** A person of the synthetic run; `short` names the requirement positions failed. */
function person(
  seed: number,
  overrides: Partial<AgentToolFakeCandidate> = {},
  short: readonly number[] = [],
): AgentToolFakeCandidate {
  return {
    band: "near_miss",
    currentCompanyName: employers[seed % employers.length] ?? null,
    currentTitle: "Vice President",
    fullName: `Person ${String(seed)}`,
    headline: null,
    linkedinUrl: null,
    location: "London",
    personId: testUuid(8600 + seed),
    positions: [],
    resultId: testUuid(8700 + seed),
    statuses: requirements.map((_, position) =>
      short.includes(position) ? ("fail" as const) : ("pass" as const),
    ),
    ...overrides,
  };
}

function runOf(
  candidates: readonly AgentToolFakeCandidate[],
  overrides: Partial<AgentToolFakeRun> = {},
): AgentToolFakeRun {
  return {
    candidates,
    createdAt: new Date("2026-11-10T09:00:00.000Z"),
    requirements,
    roleId,
    runId: packId,
    runNumber: 2,
    source: "exa_search",
    status: "completed",
    threadId: agentSourcingFakeIds.threadA,
    threadNumber: 1,
    versionId: agentSourcingFakeIds.versionA,
    ...overrides,
  };
}

// Seeds 0..7 near misses (bank employers on 0, 1 and 3 mod 4; Stripe on 2 mod
// 4), the first four short on "Held the role" (visible index 0) and every
// third short on "Payments depth" (visible index 1).
const nearMisses = Array.from({ length: 8 }, (_, seed) =>
  person(
    seed,
    {},
    [seed < 4 ? 0 : -1, seed % 3 === 0 ? 2 : -1].filter(
      (position) => position >= 0,
    ),
  ),
);
const matches = [
  person(20, { band: "match" }),
  person(21, { band: "match", currentCompanyName: "Goldman Sachs" }),
];
const world = runOf([...nearMisses, ...matches]);

const rejectBanks = {
  band: "near_miss",
  candidateIds: null,
  decision: "reject",
  employers: ["Goldman Sachs", "Barclays", "JPMorgan Chase"],
  packId,
  reasonCodes: ["wrong_industry"],
  shortOn: null,
} as const;

function propose(
  input: unknown = rejectBanks,
  options: AgentToolFakeOptions = {},
  scenario: AgentToolFakeProposalScenario = "created",
  scope: ToolContext["scope"] = focus,
  toolCallId: string = ids.toolCallId,
) {
  const ports = new FakeAgentToolPorts({ runs: [world], ...options });
  const proposals = new FakeToolProposals(scenario);
  const context = agentToolContext({
    agent: {
      conversationId: ids.conversationId,
      toolCallId,
      turnId: ids.turnId,
    },
    ports,
    proposals,
    scope,
  });
  return {
    outcome: tool.execute(context, input, { openGates: runtimeGates }),
    ports,
    proposals,
  };
}

async function proposed(
  input: unknown = rejectBanks,
  options: AgentToolFakeOptions = {},
) {
  const run = propose(input, options);
  const outcome = await run.outcome;
  if (outcome.result.status !== "proposed") {
    throw new Error(`not proposed: ${JSON.stringify(outcome.result)}`);
  }
  return {
    ...run,
    data: toolResultDataSchemas.candidate_decision_proposal.parse(
      outcome.result.data,
    ),
    run: outcome,
  };
}

const refusedWith = async (
  input: unknown,
  code: string,
  reason: string,
  options: AgentToolFakeOptions = {},
) => {
  const run = propose(input, options);
  expect((await run.outcome).result).toEqual({
    code,
    reason,
    status: "refused",
  });
  expect(run.proposals.created).toEqual([]);
  return run;
};

describe("sourcing_propose_decisions", () => {
  it("is strict-mode compatible, a candidate-decision tool of a Role with no gate", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "candidate",
      resultKind: "candidate_decision_proposal",
      scope: "role",
      tier: "candidate_decision",
      version: 1,
    });
  });

  it("proposes the near misses at the named employers and nothing else, with the card's facts", async () => {
    const { data, proposals } = await proposed();

    // Seeds 0 (Goldman), 1 (Barclays) and 3 (JPMorgan) of each four; Stripe is 2.
    expect(data.items.map((item) => item.fullName)).toEqual([
      "Person 0",
      "Person 1",
      "Person 3",
      "Person 4",
      "Person 5",
      "Person 7",
    ]);
    expect(data).toMatchObject({
      companyName: "Northwind Synthetic",
      decision: "reject",
      leftOut: { alreadyDecided: 0, notReviewable: 0, suppressed: 0 },
      packId,
      reasonCodes: ["wrong_industry"],
      roleId,
      roleTitle: "Staff Engineer",
      runNumber: 2,
    });
    expect(data.items[0]).toEqual({
      band: "near_miss",
      currentCompanyName: "Goldman Sachs Group, Inc.",
      currentTitle: "Vice President",
      fullName: "Person 0",
      key: expect.stringMatching(
        /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u,
      ),
      personId: testUuid(8600),
      resultId: testUuid(8700),
      shortOn: ["Held the role", "Payments depth"],
    });
    expect(proposals.created).toHaveLength(1);
    expect(
      toolResultDataSchemas.candidate_decision_proposal.safeParse(data).success,
    ).toBe(true);
  });

  it("writes a payload the executor can run from alone, bound to this call, turn and chat", async () => {
    const { data, proposals } = await proposed();
    const proposal = proposals.created[0]!;

    expect(proposal.tier).toBe("candidate_decision");
    expect(proposal.payload).toEqual({
      conversationId: ids.conversationId,
      decision: "reject",
      itemCount: 6,
      items: data.items.map((item, index) => ({
        band: "near_miss",
        candidacyId: fakeCandidacyId(item.resultId),
        expectedLockVersion: "1",
        expectedReviewDisposition: "pending",
        key: item.key,
        ordinal: index + 1,
        profileSnapshotId: fakeSnapshotId(item.resultId),
        resultId: item.resultId,
        strategyVersionId: agentSourcingFakeIds.versionA,
      })),
      reason: { catalogVersion: 1, code: "wrong_industry", kind: "standard" },
      roleId,
      runId: packId,
      toolCallId: ids.toolCallId,
      turnId: ids.turnId,
    });
    expect(proposal.bindings).toEqual([
      { resourceId: roleId, resourceType: "role" },
      { resourceId: packId, resourceType: "sourcing_run" },
    ]);
    expect(JSON.stringify(proposal.payload).length).toBeLessThan(65_536);
  });

  it("keeps names, employers and titles out of what the proposal's display says", async () => {
    const { data, proposals } = await proposed();
    const display = proposals.created[0]!.display;

    expect(display).toEqual({
      decision: "reject",
      itemCount: 6,
      leftOut: { alreadyDecided: 0, notReviewable: 0, suppressed: 0 },
      packId,
      reasonCodes: ["wrong_industry"],
      roleId,
    });
    const text = JSON.stringify(display);
    for (const item of data.items) {
      expect(text).not.toContain(item.fullName);
      expect(text).not.toContain(item.currentCompanyName ?? "x-none");
    }
  });

  it("tells the model how many people and how many were left out, and nothing about them", async () => {
    const { data, run } = await proposed();

    expect(run.model).toEqual({
      itemCount: 6,
      leftOut: { alreadyDecided: 0, notReviewable: 0, suppressed: 0 },
      proposalId: testUuid(9601),
      status: "proposed",
      truncated: false,
    });
    const text = JSON.stringify(run.model);
    expect(new TextEncoder().encode(text).length).toBeLessThan(4096);
    for (const item of data.items) {
      expect(text).not.toContain(item.fullName);
      expect(text).not.toContain(item.resultId);
    }
    expect(text).not.toContain("Goldman");
  });

  it("names the people of the card as the call's subjects", async () => {
    const { data, run } = await proposed();

    expect(run.subjectPersonIds).toEqual(
      data.items.map((item) => item.personId),
    );
  });

  it("names the same key for the same person on every attempt of one call, and another for another call", async () => {
    const first = await proposed();
    const second = await proposed();
    expect(second.data.items.map((item) => item.key)).toEqual(
      first.data.items.map((item) => item.key),
    );
    const other = propose(rejectBanks, {}, "created", focus, testUuid(9999));
    const outcome = await other.outcome;
    if (outcome.result.status !== "proposed") throw new Error("not proposed");
    const keys = toolResultDataSchemas.candidate_decision_proposal
      .parse(outcome.result.data)
      .items.map((item) => item.key);
    expect(
      keys.some((key) => first.data.items.some((item) => item.key === key)),
    ).toBe(false);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("calls only the reads, in order, and decides nothing itself", async () => {
    const { ports } = await proposed();

    expect(ports.calls).toEqual([
      "loadRoleIdentity",
      "loadAgentSourcingPacks",
      "loadSourcingRunResultsPage",
      "loadSourcingRunReviewFacets",
      "loadAgentSourcingResults",
    ]);
    expect(Object.keys(ports)).not.toContain("approveReviewedCandidate");
    expect(Object.keys(ports)).not.toContain("rejectReviewedCandidate");
  });

  describe("selection", () => {
    it("takes both bands for any, and only the asked band otherwise", async () => {
      const both = await proposed({
        ...rejectBanks,
        band: "any",
        employers: ["Goldman Sachs"],
      });
      expect(both.data.items.map((item) => item.fullName)).toEqual([
        "Person 20",
        "Person 21",
        "Person 0",
        "Person 4",
      ]);
      const matchesOnly = await proposed({
        ...rejectBanks,
        band: "match",
        employers: ["Goldman Sachs"],
      });
      expect(matchesOnly.data.items.map((item) => item.fullName)).toEqual([
        "Person 20",
        "Person 21",
      ]);
    });

    it("selects by what a person is short on, by the index the model was told, any of them", async () => {
      // Index 0 is "Held the role"; index 1 is "Payments depth": the protected
      // requirement is skipped, so the numbers match sourcing_get_pack's.
      const first = await proposed({
        ...rejectBanks,
        employers: null,
        shortOn: [0],
      });
      expect(first.data.items.map((item) => item.fullName)).toEqual([
        "Person 0",
        "Person 1",
        "Person 2",
        "Person 3",
      ]);
      const either = await proposed({
        ...rejectBanks,
        employers: null,
        shortOn: [0, 1],
      });
      expect(either.data.items.map((item) => item.fullName)).toEqual([
        "Person 0",
        "Person 1",
        "Person 2",
        "Person 3",
        "Person 6",
      ]);
    });

    it("cannot select on a requirement that tests a protected attribute", async () => {
      // Position 1 is the protected "Early career builder": index 2 does not exist.
      await refusedWith(
        { ...rejectBanks, employers: null, shortOn: [2] },
        "state_conflict",
        "no_reviewable_candidates",
      );
    });

    it("selects named people, and holds a selection by id to the pack", async () => {
      const named = await proposed({
        ...rejectBanks,
        candidateIds: [testUuid(8702), testUuid(8705), testUuid(8101)],
        employers: null,
      });
      expect(named.data.items.map((item) => item.fullName)).toEqual([
        "Person 2",
        "Person 5",
      ]);
    });

    it("requires every filter given to hold", async () => {
      const both = await proposed({
        ...rejectBanks,
        employers: ["Goldman Sachs"],
        shortOn: [1],
      });
      expect(both.data.items.map((item) => item.fullName)).toEqual([
        "Person 0",
      ]);
    });

    it("matches an employer by its name the way the Member said it", async () => {
      const result = await proposed({
        ...rejectBanks,
        employers: ["JP Morgan", "jpmorgan", "stripe"],
      });
      expect(result.data.items.map((item) => item.fullName)).toEqual([
        "Person 2",
        "Person 3",
        "Person 6",
        "Person 7",
      ]);
    });

    it("does not select a person whose employer is only the first word of the one asked for", async () => {
      const result = await proposed(
        { ...rejectBanks, employers: ["Google DeepMind"] },
        {
          runs: [
            runOf([
              person(30, { currentCompanyName: "Google" }),
              person(31, { currentCompanyName: "Google DeepMind" }),
              person(32, { currentCompanyName: "Google DeepMind Ltd." }),
            ]),
          ],
        },
      );
      expect(result.data.items.map((item) => item.fullName)).toEqual([
        "Person 31",
        "Person 32",
      ]);
    });
  });

  describe("reasons", () => {
    it("approves with up to three catalogue tags, in the order given", async () => {
      const { data, proposals } = await proposed({
        ...rejectBanks,
        decision: "approve",
        employers: ["Stripe"],
        reasonCodes: ["strong_trajectory", "target_company_match"],
      });
      expect(data.decision).toBe("approve");
      expect(data.reasonCodes).toEqual([
        "strong_trajectory",
        "target_company_match",
      ]);
      expect(proposals.created[0]!.payload).toMatchObject({
        decision: "approve",
        reason: {
          catalogVersion: 2,
          codes: ["strong_trajectory", "target_company_match"],
          kind: "approval",
        },
      });
    });

    it.each([
      [
        "a rejection with two reasons",
        { reasonCodes: ["too_senior", "too_junior"] },
      ],
      [
        "a rejection with an approval tag",
        { reasonCodes: ["strong_trajectory"] },
      ],
      [
        "an approval with a rejection code",
        { decision: "approve", reasonCodes: ["too_senior"] },
      ],
      [
        "an approval repeating a tag",
        {
          decision: "approve",
          reasonCodes: ["strong_trajectory", "strong_trajectory"],
        },
      ],
    ])("refuses %s before reading a candidate", async (_label, override) => {
      const run = await refusedWith(
        { ...rejectBanks, ...override },
        "invalid_input",
        "reason_invalid",
      );
      expect(run.ports.calls).toEqual([]);
    });

    it.each([
      ["no reason", { reasonCodes: [] }],
      [
        "other, which needs a note",
        { decision: "approve", reasonCodes: ["other"] },
      ],
      ["a made-up code", { reasonCodes: ["too_old"] }],
      [
        "four tags",
        {
          decision: "approve",
          reasonCodes: [
            "strong_trajectory",
            "target_company_match",
            "exact_skill_match",
            "brain_must_have_met",
          ],
        },
      ],
    ])("does not even parse %s", async (_label, override) => {
      const run = propose({ ...rejectBanks, ...override });
      expect((await run.outcome).result).toMatchObject({
        code: "invalid_input",
        reason: "invalid_input",
        status: "refused",
      });
      expect(run.ports.calls).toEqual([]);
    });
  });

  describe("refusals before anything is written", () => {
    it("wants at least one way to pick people", async () => {
      const run = await refusedWith(
        { ...rejectBanks, candidateIds: null, employers: null, shortOn: null },
        "invalid_input",
        "selection_needed",
      );
      expect(run.ports.calls).toEqual([]);
    });

    it("does not parse an empty list as a way to pick people", async () => {
      for (const empty of [
        { employers: [] },
        { shortOn: [] },
        { candidateIds: [] },
      ]) {
        const run = propose({ ...rejectBanks, ...empty });
        expect((await run.outcome).result).toMatchObject({
          reason: "invalid_input",
          status: "refused",
        });
        expect(run.ports.calls).toEqual([]);
      }
    });

    it("needs a Role in focus", async () => {
      const run = propose(rejectBanks, {}, "created", {
        companyId: null,
        roleId: null,
      });
      expect((await run.outcome).result).toEqual({
        code: "scope_mismatch",
        reason: "role_focus_required",
        status: "refused",
      });
      expect(run.ports.calls).toEqual([]);
    });

    it("refuses a draft Role", async () => {
      const run = propose(rejectBanks, {}, "created", {
        companyId: ids.companyA,
        roleId: ids.roleA2,
      });
      expect((await run.outcome).result).toMatchObject({
        reason: "role_not_active",
        status: "refused",
      });
      expect(run.proposals.created).toEqual([]);
    });

    it.each([
      [
        "a pack still running",
        agentSourcingFakeIds.packRunning,
        "state_conflict",
      ],
      ["a pack that does not exist", testUuid(8888), "not_found"],
    ])("refuses %s", async (_label, id, code) => {
      const run = propose(
        { ...rejectBanks, packId: id },
        {
          runs: [
            world,
            runOf([], {
              runId: agentSourcingFakeIds.packRunning,
              runNumber: 3,
              status: "running",
            }),
          ],
        },
      );
      expect((await run.outcome).result).toMatchObject({
        code,
        status: "refused",
      });
      expect(run.proposals.created).toEqual([]);
    });

    it("refuses a pack a newer search superseded", async () => {
      await refusedWith(rejectBanks, "state_conflict", "pack_superseded", {
        runs: [{ ...world, review: { runSuperseded: true } }],
      });
    });

    it("refuses when the Role is no longer active or its Role Brain is not approved", async () => {
      await refusedWith(rejectBanks, "state_conflict", "role_not_active", {
        runs: [{ ...world, review: { roleActive: false } }],
      });
      await refusedWith(
        rejectBanks,
        "state_conflict",
        "role_brain_not_approved",
        {
          runs: [{ ...world, review: { roleBrainApproved: false } }],
        },
      );
    });

    it("refuses when nobody the selection names can be decided", async () => {
      await refusedWith(
        { ...rejectBanks, employers: ["Nonexistent Bank"] },
        "state_conflict",
        "no_reviewable_candidates",
      );
      await refusedWith(
        rejectBanks,
        "state_conflict",
        "no_reviewable_candidates",
        {
          runs: [
            runOf(
              world.candidates.map((row) => ({
                ...row,
                decided: "rejected" as const,
              })),
            ),
          ],
        },
      );
      await refusedWith(
        rejectBanks,
        "state_conflict",
        "no_reviewable_candidates",
        {
          runs: [
            runOf(
              world.candidates.map((row) => ({ ...row, suppressed: true })),
            ),
          ],
        },
      );
    });

    it("refuses a selection of more than 50 people and asks to narrow it", async () => {
      const many = Array.from({ length: 51 }, (_, seed) => person(100 + seed));
      await refusedWith(
        {
          ...rejectBanks,
          employers: ["Goldman Sachs", "Barclays", "Stripe", "JPMorgan"],
        },
        "limit_reached",
        "selection_too_large",
        { runs: [runOf(many)] },
      );
    });

    it("proposes exactly 50 people", async () => {
      const fifty = Array.from({ length: 50 }, (_, seed) => person(100 + seed));
      const { data, proposals } = await proposed(
        {
          ...rejectBanks,
          employers: ["Goldman Sachs", "Barclays", "Stripe", "JPMorgan"],
        },
        { runs: [runOf(fifty)] },
      );
      expect(data.items).toHaveLength(50);
      expect(JSON.stringify(proposals.created[0]!.payload).length).toBeLessThan(
        65_536,
      );
      expect(JSON.stringify(proposals.created[0]!.display).length).toBeLessThan(
        16_384,
      );
    });
  });

  describe("provider text longer than the card shows", () => {
    // 118 letters and an emoji whose two UTF-16 units straddle the 120 limit.
    const straddling = `${"a".repeat(118)}\u{1F600}tail`;

    it("cuts a name, an employer and a title without splitting a surrogate pair", async () => {
      const { data, proposals } = await proposed(
        {
          ...rejectBanks,
          candidateIds: [testUuid(8702)],
          employers: null,
        },
        {
          runs: [
            runOf([
              person(2, {
                currentCompanyName: straddling,
                currentTitle: straddling,
                fullName: straddling,
              }),
            ]),
          ],
        },
      );

      const [item] = data.items;
      for (const text of [
        item?.fullName,
        item?.currentCompanyName,
        item?.currentTitle,
      ]) {
        expect(text).toBe(`${"a".repeat(118)}\u2026`);
        expect(text?.isWellFormed()).toBe(true);
      }
      const written = JSON.stringify(proposals.created);
      expect(written).not.toContain("\\ud83d");
      expect(JSON.parse(written)).toBeTruthy();
    });

    it("keeps a pair that fits whole", async () => {
      const fits = `${"a".repeat(117)}\u{1F600}`;
      const { data } = await proposed(
        {
          ...rejectBanks,
          candidateIds: [testUuid(8702)],
          employers: null,
        },
        { runs: [runOf([person(2, { fullName: fits })])] },
      );
      expect(data.items[0]?.fullName).toBe(fits);
    });
  });

  describe("people who cannot be decided", () => {
    it("counts a suppressed or already decided person as left out and never offers them", async () => {
      const { data, run } = await proposed(rejectBanks, {
        runs: [
          runOf(
            world.candidates.map((row) =>
              row.fullName === "Person 0"
                ? { ...row, suppressed: true }
                : row.fullName === "Person 1"
                  ? { ...row, decided: "approved" as const }
                  : row,
            ),
          ),
        ],
      });

      expect(data.items.map((item) => item.fullName)).not.toContain("Person 0");
      expect(data.items.map((item) => item.fullName)).not.toContain("Person 1");
      expect(data.items).toHaveLength(4);
      expect(data.leftOut).toEqual({
        alreadyDecided: 0,
        notReviewable: 0,
        suppressed: 1,
      });
      expect(run.model).toMatchObject({
        itemCount: 4,
        leftOut: { suppressed: 1 },
      });
    });
  });

  describe("a band with more undecided people than the selection reads", () => {
    // 130 undecided near misses: the read reaches the first 100, so the last
    // thirty are never considered.
    const crowd = Array.from({ length: 130 }, (_, seed) => person(100 + seed));
    const resultOf = (seed: number) => testUuid(8700 + 100 + seed);

    it("says so to the card and the model when it proposed the people it read", async () => {
      const { data, run } = await proposed(
        {
          ...rejectBanks,
          candidateIds: [resultOf(0), resultOf(5), resultOf(129)],
          employers: null,
        },
        { runs: [runOf(crowd)] },
      );

      expect(data.items.map((item) => item.fullName)).toEqual([
        "Person 100",
        "Person 105",
      ]);
      expect(data.truncated).toBe(true);
      expect(run.model).toMatchObject({ itemCount: 2, truncated: true });
    });

    it("refuses with a limit, not with nobody to decide, when the people it read hold no match", async () => {
      const run = await refusedWith(
        {
          ...rejectBanks,
          candidateIds: [resultOf(129)],
          employers: null,
        },
        "limit_reached",
        "selection_exceeds_read_limit",
        { runs: [runOf(crowd)] },
      );
      expect(run.proposals.created).toEqual([]);
    });

    it("does not count people already decided against the read", async () => {
      const decided = crowd.map((row, index) =>
        index < 40 ? { ...row, decided: "rejected" as const } : row,
      );
      const { data } = await proposed(
        {
          ...rejectBanks,
          candidateIds: [resultOf(50)],
          employers: null,
        },
        { runs: [runOf(decided)] },
      );
      expect(data.truncated).toBe(false);
      await refusedWith(
        { ...rejectBanks, candidateIds: [resultOf(0)], employers: null },
        "state_conflict",
        "no_reviewable_candidates",
        { runs: [runOf(decided)] },
      );
    });

    it("reads exactly 100 people of a band without calling it truncated", async () => {
      const hundred = crowd.slice(0, 100);
      const { data } = await proposed(
        {
          ...rejectBanks,
          candidateIds: [resultOf(99)],
          employers: null,
        },
        { runs: [runOf(hundred)] },
      );
      expect(data.truncated).toBe(false);
    });
  });

  describe("the proposal door", () => {
    it.each([
      ["actor_forbidden", { code: "actor_forbidden", status: "refused" }],
      [
        "idempotency_conflict",
        { code: "idempotency_conflict", status: "refused" },
      ],
      ["invalid_request", { code: "invalid_input", status: "refused" }],
      ["not_found", { code: "not_found", status: "refused" }],
    ] as const)("maps a %s to a refusal", async (outcome, expected) => {
      const run = propose(rejectBanks, {}, outcome);
      expect((await run.outcome).result).toMatchObject(expected);
    });

    it("answers an unreachable proposal door as unavailable and not retryable", async () => {
      const run = propose(rejectBanks, {}, "stale");
      expect((await run.outcome).result).toEqual({
        reason: "stale",
        retryable: false,
        status: "unavailable",
      });
    });
  });
});
