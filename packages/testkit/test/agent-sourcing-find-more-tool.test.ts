import { describe, expect, it, vi } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type RuntimeGate,
} from "@provena/agent-tools";
import {
  emptySourcingBrief,
  toolResultDataSchemas,
  type SourcingBrief,
  type SourcingCompensationPolicy,
} from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  agentToolFakeFindMoreRun,
  agentToolFakeIds as ids,
  defaultAgentToolFakeBriefs,
  defaultAgentToolFakeRuns,
  testUuid,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
  type AgentToolFakeWorkspace,
} from "../src/index.js";

const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_find_more",
)!;

const answered = <A>(answer: A) => ({
  answer,
  citations: [],
  skipReason: null,
  source: "member" as const,
  status: "answered" as const,
});
const anyCompanies = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any" as const,
};

function readyBrief(): { briefJson: SourcingBrief; source: "member" } {
  const empty = emptySourcingBrief(testUuid(9412));
  return {
    briefJson: {
      ...empty,
      items: {
        ...empty.items,
        excluded_companies: answered(anyCompanies),
        location: answered({
          any: true,
          countryCodes: [],
          places: [],
          relocationOk: null,
          workMode: "any" as const,
        }),
        seniority: answered({
          any: true,
          leadsTeam: null,
          levels: [],
          maxYears: null,
          minYears: null,
        }),
        target_companies: answered(anyCompanies),
      },
    },
    source: "member",
  };
}

const pack = agentToolFakeFindMoreRun;
const latestRun = (
  overrides: Partial<NonNullable<AgentToolFakeWorkspace["latestRun"]>> = {},
) => ({
  findMoreReason: "none" as const,
  runId: pack.runId,
  runNumber: pack.runNumber,
  source: "exa_search" as const,
  status: "completed" as const,
  ...overrides,
});

const request = { packId: null, roleId: ids.roleA1 };

function findMore(
  options: AgentToolFakeOptions = {},
  input: unknown = request,
  scenario: AgentToolFakeProposalScenario = "created",
  gates: readonly RuntimeGate[] = runtimeGates,
  compensationPolicy?: SourcingCompensationPolicy,
) {
  const ports = new FakeAgentToolPorts({
    runs: [...defaultAgentToolFakeRuns, pack],
    sourcingBriefVersions: [readyBrief()],
    ...options,
    workspace: { latestRun: latestRun(), ...options.workspace },
  });
  const proposals = new FakeToolProposals(scenario);
  const context = agentToolContext({ ports, proposals, scope: focus });
  if (compensationPolicy !== undefined) {
    vi.spyOn(ports, "loadSourcingCompensationPolicy").mockResolvedValue({
      outcome: "loaded",
      policy: compensationPolicy,
    });
  }
  return {
    outcome: tool.execute(context, input, { openGates: gates }),
    ports,
    proposals,
  };
}

describe("sourcing_find_more", () => {
  it("is strict-mode compatible and a spend tool of a Role behind the Exa gate", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: ["exa_search"],
      personalData: "none",
      resultKind: "sourcing_find_more_proposal",
      scope: "role",
      tier: "spend",
      version: 1,
    });
  });

  it("proposes the continuation of the newest pack with the exact content the card shows", async () => {
    const { outcome, ports, proposals } = findMore();
    const run = await outcome;

    expect(ports.calls).toEqual([
      "loadAgentSourcingThread",
      "loadAgentSourcingBrief",
      "loadRoleIdentity",
      "loadAgentRoleBrief",
      "loadSourcingWorkspace",
      "loadAgentSourcingPacks",
      "loadSourcingCompensationPolicy",
    ]);
    expect(ports.searchSaves).toEqual([]);
    expect(run.result).toEqual({
      data: {
        compensationPolicy: null,
        briefVersionNumber: 1,
        companyName: "Northwind Synthetic",
        costCapMicroUsd: 2_500_000,
        expiresAt: "2026-11-13T12:30:00.000Z",
        pack: {
          matches: 2,
          nearMisses: 1,
          packId: pack.runId,
          runNumber: 4,
          threadNumber: 2,
        },
        proposalId: testUuid(9601),
        requestedMatchCount: 50,
        roleId: ids.roleA1,
        roleTitle: "Staff Engineer",
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    if (run.result.status !== "proposed") throw new Error("not proposed");
    expect(
      toolResultDataSchemas.sourcing_find_more_proposal.safeParse(
        run.result.data,
      ).success,
    ).toBe(true);

    expect(proposals.created).toHaveLength(1);
    const proposal = proposals.created[0]!;
    expect(proposal.tier).toBe("spend");
    expect(proposal.payload).toEqual({
      compensationPolicy: null,
      batchSize: 100,
      briefId: testUuid(9601),
      briefVersionNumber: 1,
      conversationId: ids.conversationId,
      costCapMicroUsd: 2_500_000,
      expectedLockVersion: "3",
      parentRunId: pack.runId,
      requestedMatchCount: 50,
      roleId: ids.roleA1,
      source: "exa_search",
      strategyId: ids.strategyId,
      versionId: ids.strategyVersionId,
    });
    expect(proposal.bindings).toEqual([
      { resourceId: ids.roleA1, resourceType: "role" },
      {
        lockVersion: "1",
        resourceId: testUuid(9601),
        resourceType: "agent_sourcing_brief",
      },
      {
        lockVersion: "3",
        resourceId: ids.strategyVersionId,
        resourceType: "strategy_version",
      },
      { resourceId: pack.runId, resourceType: "sourcing_run" },
    ]);
    const { expiresAt, proposalId, ...shown } =
      toolResultDataSchemas.sourcing_find_more_proposal.parse(run.result.data);
    expect([expiresAt, proposalId]).toEqual([
      "2026-11-13T12:30:00.000Z",
      testUuid(9601),
    ]);
    expect(proposal.display).toEqual(shown);
  });

  it("accepts the newest pack by id", async () => {
    const { outcome, proposals } = findMore(
      {},
      { ...request, packId: pack.runId },
    );
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created).toHaveLength(1);
  });

  it("shows the parent pack's confirmed compensation override on Find more", async () => {
    const compensationPolicy: SourcingCompensationPolicy = {
      budgets: [
        {
          basis: "total",
          currency: "CAD",
          min: null,
          max: 300_000,
          period: "annual",
        },
      ],
      roleBrainVersionId: testUuid(9412),
      source: "search_override",
    };
    const { outcome, ports, proposals } = findMore(
      {},
      request,
      "created",
      runtimeGates,
      compensationPolicy,
    );
    const result = (await outcome).result;
    expect(ports.loadSourcingCompensationPolicy).toHaveBeenCalledWith({
      actorAuthUserId: ids.authUserId,
      actorMemberId: ids.memberId,
      roleId: ids.roleA1,
      runId: pack.runId,
    });
    expect(result).toMatchObject({
      status: "proposed",
      data: { compensationPolicy },
    });
    expect(proposals.created[0]?.payload.compensationPolicy).toEqual(
      compensationPolicy,
    );
    expect(proposals.created[0]?.display.compensationPolicy).toEqual(
      compensationPolicy,
    );
    expect(ports.searchSaves).toEqual([]);
  });

  it("hands the model its proposal id and nothing else", async () => {
    const run = await findMore().outcome;
    expect(run.model).toEqual({
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(run.subjectPersonIds).toEqual([]);
  });

  it("answers a repeated call with the same card", async () => {
    expect(
      (await findMore({}, request, "replayed").outcome).result,
    ).toMatchObject({ proposalId: testUuid(9601), status: "proposed" });
  });

  it("is refused with gate_closed, and does nothing, while the exa_search gate is closed", async () => {
    const { outcome, ports, proposals } = findMore({}, request, "created", []);
    expect((await outcome).result).toEqual({
      code: "gate_closed",
      reason: "exa_search",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
    expect(proposals.created).toEqual([]);
  });

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports } = findMore({}, { ...request, roleId: ids.roleA2 });
    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it("refuses an input with a missing or extra key", async () => {
    for (const input of [
      { roleId: ids.roleA1 },
      { ...request, extra: true },
      { ...request, packId: "not-an-id" },
    ]) {
      const { outcome, ports } = findMore({}, input);
      expect((await outcome).result).toMatchObject({
        code: "invalid_input",
        status: "refused",
      });
      expect(ports.calls).toEqual([]);
    }
  });

  describe("refuses before a card, and writes nothing", () => {
    const refusedWith = async (
      options: AgentToolFakeOptions,
      expected: Readonly<{ code: string; reason: string }>,
      input: unknown = request,
    ) => {
      const { outcome, ports, proposals } = findMore(options, input);
      const run = await outcome;
      expect(run.result).toEqual({ ...expected, status: "refused" });
      expect(run.model).toEqual({ ...expected, status: "refused" });
      expect(ports.searchSaves).toEqual([]);
      expect(proposals.created).toEqual([]);
    };

    it.each([
      ["no_thread", "state_conflict", "no_search"],
      ["actor_forbidden", "actor_forbidden", "actor_forbidden"],
      ["not_found", "not_found", "not_found"],
      ["role_not_found", "not_found", "role_not_found"],
      ["invalid_request", "invalid_input", "invalid_request"],
    ] as const)(
      "a thread door that says %s",
      async (scenario, code, reason) => {
        await refusedWith(
          { scenarios: { loadAgentSourcingThread: scenario } },
          { code, reason: reason === "no_search" ? "no_search" : scenario },
        );
      },
    );

    it("a chat that has searched nothing", async () => {
      await refusedWith(
        { searchThread: { exists: false } },
        { code: "state_conflict", reason: "no_search" },
      );
    });

    it("a chat with no brief", async () => {
      await refusedWith(
        { sourcingBriefVersions: [] },
        { code: "state_conflict", reason: "brief_missing" },
      );
    });

    it("a brief with a question card still waiting", async () => {
      await refusedWith(
        {
          sourcingBriefVersions: [
            {
              ...readyBrief(),
              briefJson: {
                ...readyBrief().briefJson,
                items: {
                  ...readyBrief().briefJson.items,
                  location: emptySourcingBrief(null).items.location,
                },
                pendingQuestion: {
                  itemKey: "location",
                  kind: "item",
                  toolCallId: testUuid(9990),
                  turnId: testUuid(9991),
                },
              },
            },
          ],
        },
        { code: "state_conflict", reason: "brief_not_ready" },
      );
    });

    it.each(["absent", "not_approved", "changed_since_approval"] as const)(
      "a Role Brain that is %s",
      async (roleBrainState) => {
        await refusedWith(
          {
            briefs: [{ ...defaultAgentToolFakeBriefs[0]!, roleBrainState }],
          },
          { code: "state_conflict", reason: "brief_not_ready" },
        );
      },
    );

    it("a brief edited since the search was compiled", async () => {
      await refusedWith(
        { searchThread: { briefId: testUuid(9000) } },
        { code: "state_conflict", reason: "brief_changed_since_search" },
      );
    });

    it("a search version written without a brief", async () => {
      await refusedWith(
        { searchThread: { briefId: null } },
        { code: "state_conflict", reason: "brief_changed_since_search" },
      );
    });

    it("a draft Role", async () => {
      const { outcome, proposals } = (() => {
        const ports = new FakeAgentToolPorts({
          runs: [...defaultAgentToolFakeRuns, pack],
          sourcingBriefVersions: [readyBrief()],
          workspace: { latestRun: latestRun() },
        });
        const proposalPort = new FakeToolProposals("created");
        const context = agentToolContext({
          ports,
          proposals: proposalPort,
          scope: { companyId: ids.companyA, roleId: ids.roleA2 },
        });
        return {
          outcome: tool.execute(
            context,
            { ...request, roleId: ids.roleA2 },
            { openGates: runtimeGates },
          ),
          proposals: proposalPort,
        };
      })();
      expect((await outcome).result).toEqual({
        code: "state_conflict",
        reason: "role_not_active",
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    });

    it("a Role that does not exist", async () => {
      await refusedWith(
        { roles: [] },
        { code: "not_found", reason: "role_not_found" },
      );
    });

    it("a workspace that cannot be read", async () => {
      await refusedWith(
        { scenarios: { loadSourcingWorkspace: "actor_forbidden" } },
        { code: "actor_forbidden", reason: "sourcing_workspace_forbidden" },
      );
      await refusedWith(
        { scenarios: { loadSourcingWorkspace: "invalid_request" } },
        { code: "not_found", reason: "sourcing_workspace_thread_not_found" },
      );
    });

    it("a thread with no search run", async () => {
      await refusedWith(
        { workspace: { latestRun: null } },
        { code: "state_conflict", reason: "no_search" },
      );
    });

    it("a thread whose newest search is not an Exa search", async () => {
      await refusedWith(
        { workspace: { latestRun: latestRun({ source: "crust_search" }) } },
        { code: "state_conflict", reason: "no_search" },
      );
    });

    it("a Role Brain no longer approved", async () => {
      await refusedWith(
        { workspace: { roleBrainApproved: false } },
        { code: "state_conflict", reason: "role_brain_not_approved" },
      );
    });

    it("a search already running", async () => {
      await refusedWith(
        { workspace: { activeRun: true } },
        { code: "state_conflict", reason: "run_active" },
      );
    });

    it("a pack that is not the newest", async () => {
      await refusedWith(
        {},
        { code: "state_conflict", reason: "not_newest_pack" },
        { ...request, packId: testUuid(9999) },
      );
    });

    it("a pack that has not finished", async () => {
      for (const status of ["running", "failed"] as const) {
        await refusedWith(
          { workspace: { latestRun: latestRun({ status }) } },
          { code: "state_conflict", reason: "pack_not_finished" },
        );
      }
      await refusedWith(
        {
          workspace: {
            latestRun: latestRun({ findMoreReason: "not_completed" }),
          },
        },
        { code: "state_conflict", reason: "pack_not_finished" },
      );
    });

    it("a search nobody approved", async () => {
      await refusedWith(
        { workspace: { approved: false } },
        { code: "state_conflict", reason: "search_not_approved" },
      );
      await refusedWith(
        {
          workspace: {
            latestRun: latestRun({ findMoreReason: "not_approved" }),
          },
        },
        { code: "state_conflict", reason: "search_not_approved" },
      );
    });

    it("a plan with no search left", async () => {
      for (const findMoreReason of ["pool_exhausted", "no_cursor"] as const) {
        await refusedWith(
          { workspace: { latestRun: latestRun({ findMoreReason }) } },
          { code: "state_conflict", reason: "plan_exhausted" },
        );
      }
    });

    it("a plan whose cursor is past its last search, which the workspace calls unavailable with no reason", async () => {
      await refusedWith(
        {
          workspace: {
            latestRun: latestRun({
              findMoreAvailable: false,
              findMoreReason: "none",
            }),
          },
        },
        { code: "state_conflict", reason: "plan_exhausted" },
      );
    });

    it("a pack made on an earlier version of the search, which the request door always refuses", async () => {
      await refusedWith(
        {
          workspace: {
            latestRun: latestRun({
              findMoreAvailable: false,
              findMoreReason: "pool_changed_possible",
            }),
          },
        },
        { code: "state_conflict", reason: "pack_version_changed" },
      );
    });

    it("a pack that cannot be read", async () => {
      await refusedWith(
        { scenarios: { loadAgentSourcingPacks: "not_found" } },
        { code: "not_found", reason: "sourcing_pack_not_found" },
      );
    });
  });

  it("surfaces the proposal port's refusals and a lost fence", async () => {
    const stale = await findMore({}, request, "stale").outcome;
    expect(stale.result).toMatchObject({
      retryable: false,
      status: "unavailable",
    });
    const forbidden = await findMore({}, request, "actor_forbidden").outcome;
    expect(forbidden.result).toMatchObject({
      code: "actor_forbidden",
      status: "refused",
    });
  });
});
