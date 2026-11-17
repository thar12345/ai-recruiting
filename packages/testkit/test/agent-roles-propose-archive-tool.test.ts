import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
  type AgentToolFakeRole,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "roles_propose_archive",
)!;

const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
const request = { roleId: ids.roleA1 };

function propose(
  options: AgentToolFakeOptions = {},
  input: unknown = request,
  scenario: AgentToolFakeProposalScenario = "created",
  scope = focus,
) {
  const ports = new FakeAgentToolPorts(options);
  const proposals = new FakeToolProposals(scenario);
  const context = agentToolContext({ ports, proposals, scope });
  return {
    outcome: tool.execute(context, input, { openGates: runtimeGates }),
    ports,
    proposals,
  };
}

const archivedRole = (roleId: string): AgentToolFakeRole => ({
  assignee: null,
  companyId: ids.companyA,
  createdAt: new Date("2026-11-01T00:00:00.000Z"),
  roleId,
  setup: {
    hiringManagerEmail: null,
    hiringManagerName: null,
    jobDescription: null,
    schedulingUrl: null,
    slackChannelConfigured: false,
    weeklyApprovalTarget: 3,
  },
  status: "archived",
  title: "Retired Role",
});

describe("roles_propose_archive", () => {
  it("is strict-mode compatible and a hard-to-undo tool of a Role with no gate", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "role_archive_proposal",
      scope: "role",
      tier: "hard_to_undo",
      version: 1,
    });
  });

  it("proposes archiving with exactly the content the card shows and writes nothing else", async () => {
    const { outcome, ports, proposals } = propose();
    const run = await outcome;

    expect(ports.calls).toEqual(["loadRoleIdentity", "loadRoleActivation"]);
    expect(run.result).toEqual({
      data: {
        companyName: "Northwind Synthetic",
        expiresAt: "2026-11-13T12:30:00.000Z",
        proposalId: testUuid(9601),
        roleId: ids.roleA1,
        roleStatus: "active",
        roleTitle: "Staff Engineer",
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    if (run.result.status !== "proposed") throw new Error("not proposed");
    expect(
      toolResultDataSchemas.role_archive_proposal.safeParse(run.result.data)
        .success,
    ).toBe(true);

    expect(proposals.created).toHaveLength(1);
    const proposal = proposals.created[0]!;
    expect(proposal.tier).toBe("hard_to_undo");
    expect(proposal.payload).toEqual({ roleId: ids.roleA1 });
    expect(proposal.bindings).toEqual([
      { lockVersion: "6", resourceId: ids.roleA1, resourceType: "role" },
    ]);
    const { expiresAt, proposalId, ...shown } =
      toolResultDataSchemas.role_archive_proposal.parse(run.result.data);
    expect([expiresAt, proposalId]).toEqual([
      "2026-11-13T12:30:00.000Z",
      testUuid(9601),
    ]);
    expect(proposal.display).toEqual(shown);
    expect(ports.calls.every((call) => call.startsWith("load"))).toBe(true);
  });

  it.each([
    ["a draft", ids.roleA2, ids.companyA, "draft"],
    ["a paused", ids.roleB1, ids.companyB, "paused"],
  ] as const)(
    "proposes archiving %s Role and says its status",
    async (_name, roleId, companyId, roleStatus) => {
      const { outcome } = propose({}, { roleId }, "created", {
        companyId,
        roleId,
      });

      expect((await outcome).result).toMatchObject({
        data: { roleStatus },
        status: "proposed",
      });
    },
  );

  it("refuses a Role that is already archived and writes no proposal", async () => {
    const archived = archivedRole(ids.roleA2);
    const { outcome, proposals } = propose(
      { roles: [archived] },
      { roleId: ids.roleA2 },
      "created",
      { companyId: ids.companyA, roleId: ids.roleA2 },
    );

    expect((await outcome).result).toEqual({
      code: "state_conflict",
      reason: "role_already_archived",
      status: "refused",
    });
    expect(proposals.created).toEqual([]);
  });

  it("refuses a Role of an inactive Company and writes no proposal", async () => {
    const { outcome, proposals } = propose({
      activation: { readiness: "company_inactive" },
    });

    expect((await outcome).result).toEqual({
      code: "state_conflict",
      reason: "company_inactive",
      status: "refused",
    });
    expect(proposals.created).toEqual([]);
  });

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports, proposals } = propose({}, { roleId: ids.roleB1 });

    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
    expect(proposals.created).toEqual([]);
  });

  it("refuses an input with a missing or extra key", async () => {
    for (const input of [
      {},
      { ...request, extra: true },
      { roleId: "not-an-id" },
    ]) {
      const { outcome, ports } = propose({}, input);

      expect((await outcome).result).toMatchObject({
        code: "invalid_input",
        status: "refused",
      });
      expect(ports.calls).toEqual([]);
    }
  });

  it("maps a read that refuses to a refusal and writes no proposal", async () => {
    for (const [scenarios, code] of [
      [{ loadRoleIdentity: "actor_forbidden" as const }, "actor_forbidden"],
      [{ loadRoleIdentity: "not_found" as const }, "not_found"],
      [{ loadRoleActivation: "actor_forbidden" as const }, "actor_forbidden"],
      [{ loadRoleActivation: "role_not_found" as const }, "not_found"],
    ] as const) {
      const { outcome, proposals } = propose({ scenarios });

      expect((await outcome).result).toMatchObject({ code, status: "refused" });
      expect(proposals.created).toEqual([]);
    }
  });

  it("maps a proposal the database refuses to a refusal or an unavailable answer", async () => {
    for (const [scenario, expected] of [
      ["actor_forbidden", { code: "actor_forbidden", status: "refused" }],
      [
        "idempotency_conflict",
        { code: "idempotency_conflict", status: "refused" },
      ],
      ["invalid_request", { code: "invalid_input", status: "refused" }],
      ["not_found", { code: "not_found", status: "refused" }],
      ["stale", { retryable: false, status: "unavailable" }],
    ] as const) {
      const { outcome } = propose({}, request, scenario);

      expect((await outcome).result).toMatchObject(expected);
    }
  });

  it("hands the model its proposal id and nothing else", async () => {
    const run = await propose().outcome;

    expect(run.model).toEqual({
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(run.subjectPersonIds).toEqual([]);
  });
});
