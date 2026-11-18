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
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "roles_propose_activation",
)!;

/** The synthetic draft Role the fake serves: Design Lead at Northwind Synthetic. */
const draftFocus = { companyId: ids.companyA, roleId: ids.roleA2 };
const request = { roleId: ids.roleA2, timeZone: null };

function propose(
  options: AgentToolFakeOptions = {},
  input: unknown = request,
  scenario: AgentToolFakeProposalScenario = "created",
  scope = draftFocus,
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

describe("roles_propose_activation", () => {
  it("is strict-mode compatible and a hard-to-undo tool of a Role with no gate", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "role_activation_proposal",
      scope: "role",
      tier: "hard_to_undo",
      version: 1,
    });
  });

  it("proposes the activation with the Role's own zone and exactly the content the card shows", async () => {
    const { outcome, ports, proposals } = propose();
    const run = await outcome;

    expect(ports.calls).toEqual(["loadRoleIdentity", "loadRoleActivation"]);
    expect(run.result).toEqual({
      data: {
        companyName: "Northwind Synthetic",
        expiresAt: "2026-11-13T12:30:00.000Z",
        proposalId: testUuid(9601),
        roleId: ids.roleA2,
        roleTitle: "Design Lead",
        timeZone: "America/Toronto",
        timeZoneSource: "role",
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    if (run.result.status !== "proposed") throw new Error("not proposed");
    expect(
      toolResultDataSchemas.role_activation_proposal.safeParse(run.result.data)
        .success,
    ).toBe(true);

    expect(proposals.created).toHaveLength(1);
    const proposal = proposals.created[0]!;
    expect(proposal.tier).toBe("hard_to_undo");
    expect(proposal.payload).toEqual({
      expectedRoleBrainVersionId: testUuid(9403),
      expectedRoleLockVersion: "6",
      reviewedTimeZone: "America/Toronto",
      roleId: ids.roleA2,
    });
    expect(proposal.bindings).toEqual([
      { lockVersion: "6", resourceId: ids.roleA2, resourceType: "role" },
      { resourceId: testUuid(9403), resourceType: "role_brain_version" },
    ]);
    const { expiresAt, proposalId, ...shown } =
      toolResultDataSchemas.role_activation_proposal.parse(run.result.data);
    expect([expiresAt, proposalId]).toEqual([
      "2026-11-13T12:30:00.000Z",
      testUuid(9601),
    ]);
    expect(proposal.display).toEqual(shown);
  });

  it("writes nothing but the proposal: the Role is not activated by the tool", async () => {
    const { outcome, ports } = propose();
    await outcome;

    expect(ports.calls).not.toContain("setAgentConversationFocus");
    expect(ports.calls.every((call) => call.startsWith("load"))).toBe(true);
  });

  it("uses the zone the Member named, stored when the Role has none", async () => {
    const { outcome, proposals } = propose(
      { activation: { readiness: "time_zone_missing", timeZone: null } },
      { ...request, timeZone: "Europe/London" },
    );
    const run = await outcome;

    expect(run.result).toMatchObject({
      data: { timeZone: "Europe/London", timeZoneSource: "member" },
      status: "proposed",
    });
    expect(proposals.created[0]!.payload).toMatchObject({
      reviewedTimeZone: "Europe/London",
    });
  });

  it("lets the Member's zone replace the Role's own and says whose it is", async () => {
    const { outcome } = propose({}, { ...request, timeZone: "Asia/Tokyo" });

    expect((await outcome).result).toMatchObject({
      data: { timeZone: "Asia/Tokyo", timeZoneSource: "member" },
      status: "proposed",
    });
  });

  it("calls a named zone equal to the Role's the Role's own", async () => {
    const { outcome } = propose(
      {},
      { ...request, timeZone: "America/Toronto" },
    );

    expect((await outcome).result).toMatchObject({
      data: { timeZone: "America/Toronto", timeZoneSource: "role" },
    });
  });

  it("refuses a zone that is not an IANA name and writes no proposal", async () => {
    for (const timeZone of ["Mars/Olympus_Mons", "EST5EDT garbage", " "]) {
      const { outcome, proposals } = propose({}, { ...request, timeZone });

      expect((await outcome).result).toEqual({
        code: "invalid_input",
        reason: "time_zone_invalid",
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    }
  });

  it.each([
    [
      "a Role that is not a draft",
      { roleId: ids.roleA1 },
      { companyId: ids.companyA, roleId: ids.roleA1 },
      {},
      "role_not_draft",
    ],
    [
      "a paused Role",
      { roleId: ids.roleB1 },
      { companyId: ids.companyB, roleId: ids.roleB1 },
      {},
      "role_not_draft",
    ],
    [
      "a Role whose Role Brain is not approved",
      {},
      draftFocus,
      { activation: { readiness: "role_brain_not_approved" as const } },
      "role_brain_not_approved",
    ],
    [
      "a Role with no Role Brain",
      {},
      draftFocus,
      { activation: { roleBrainVersionId: null } },
      "role_brain_not_approved",
    ],
    [
      "a Role of an inactive Company",
      {},
      draftFocus,
      { activation: { readiness: "company_inactive" as const } },
      "company_inactive",
    ],
    [
      "a Role with no time zone and none named",
      {},
      draftFocus,
      { activation: { timeZone: null } },
      "time_zone_missing",
    ],
    [
      "a Role whose stored zone the database does not know",
      {},
      draftFocus,
      { activation: { readiness: "time_zone_missing" as const } },
      "time_zone_missing",
    ],
  ])(
    "refuses %s with its reason and writes no proposal",
    async (_name, inputOverrides, scope, options, reason) => {
      const { outcome, proposals } = propose(
        options,
        { ...request, ...inputOverrides },
        "created",
        scope,
      );

      expect((await outcome).result).toEqual({
        code: "state_conflict",
        reason,
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    },
  );

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports, proposals } = propose(
      {},
      { ...request, roleId: ids.roleB1 },
    );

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
      { roleId: ids.roleA2 },
      { ...request, extra: true },
      { ...request, timeZone: "" },
      { ...request, timeZone: "x".repeat(65) },
      { ...request, roleId: "not-an-id" },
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

  it("answers a repeated call with the same card", async () => {
    expect(
      (await propose({}, request, "replayed").outcome).result,
    ).toMatchObject({ proposalId: testUuid(9601), status: "proposed" });
  });
});
