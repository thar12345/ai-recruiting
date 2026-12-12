import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  selectOfferedTools,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolFocus,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";
import { findPersonalDataMatches } from "@provena/domain";

import {
  FakeAgentToolPorts,
  agentToolContext,
  agentToolFakeIds as ids,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  type AgentToolFakeOptions,
  type AgentToolFakeRole,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "roles_request_transcript",
)!;

const inRoleA1 = { companyId: ids.companyA, roleId: ids.roleA1 };
const inRoleA2 = { companyId: ids.companyA, roleId: ids.roleA2 };

function request(
  options: AgentToolFakeOptions = {},
  input: unknown = { roleId: ids.roleA1 },
  scope: ToolFocus = inRoleA1,
) {
  const ports = new FakeAgentToolPorts(options);
  const context = agentToolContext({ ports, scope });
  return {
    outcome: tool.execute(context, input, { openGates: runtimeGates }),
    ports,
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

describe("roles_request_transcript", () => {
  it("is a strict-mode, gate-free read tool of a Role that names no person", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "role_transcript_request",
      scope: "role",
      tier: "read",
      version: 1,
    });
    expect(tool.description.length).toBeLessThan(300);
  });

  it("takes no text: the input is the Role id and nothing else", () => {
    const schema = toModelJsonSchema(tool);
    expect(schema).toMatchObject({
      additionalProperties: false,
      properties: { roleId: expect.anything() },
      required: ["roleId"],
    });
    expect(Object.keys(schema.properties as object)).toEqual(["roleId"]);
  });

  it("is offered only with a Role in focus", () => {
    const names = (focus: ToolFocus) =>
      selectOfferedTools({
        catalogue: agentToolCatalogue,
        focus,
        gates: [],
      }).map((candidate) => candidate.name);

    expect(names({ companyId: null, roleId: null })).not.toContain(tool.name);
    expect(names({ companyId: ids.companyA, roleId: null })).not.toContain(
      tool.name,
    );
    expect(names({ companyId: null, roleId: ids.roleA1 })).toContain(tool.name);
    expect(names(inRoleA1)).toContain(tool.name);
  });

  it("shows a card to refine a Role that has a Role Brain, writes nothing and names no transcript", async () => {
    const { outcome, ports } = request();
    const run = await outcome;

    expect(run.result).toEqual({
      data: {
        company: {
          companyId: ids.companyA,
          name: "Northwind Synthetic",
          slug: "northwind-synthetic",
        },
        mode: "refine",
        roleBrainState: "approved",
        roleId: ids.roleA1,
        title: "Staff Engineer",
      },
      replayed: false,
      status: "ok",
    });
    if (run.result.status !== "ok") throw new Error("not ok");
    expect(
      toolResultDataSchemas.role_transcript_request.safeParse(run.result.data)
        .success,
    ).toBe(true);
    expect(run.model).toEqual({
      company: { companyId: ids.companyA, name: "Northwind Synthetic" },
      mode: "refine",
      roleBrainState: "approved",
      roleId: ids.roleA1,
      status: "awaiting_member_submission",
      title: "Staff Engineer",
    });
    expect(ports.calls).toEqual(["loadRoleIdentity", "loadAgentRoleBrief"]);
    expect(run.subjectPersonIds).toEqual([]);
  });

  it("shows a card to extract a first Role Brain for a Role that has none", async () => {
    const run = await request({}, { roleId: ids.roleA2 }, inRoleA2).outcome;

    expect(run.result).toMatchObject({
      data: { mode: "extract", roleBrainState: "absent", title: "Design Lead" },
      status: "ok",
    });
  });

  it.each(["not_approved", "changed_since_approval"] as const)(
    "refines, never replaces, a Role Brain that is %s",
    async (roleBrainState) => {
      const run = await request({
        briefs: [
          {
            companyBrainItems: [],
            jobDescriptionText: null,
            roleBrainItems: [{ section: "must_have", text: "Led a team." }],
            roleBrainState,
            roleId: ids.roleA1,
          },
        ],
      }).outcome;

      expect(run.result).toMatchObject({
        data: { mode: "refine", roleBrainState },
        status: "ok",
      });
    },
  );

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports } = request({}, { roleId: ids.roleB1 });

    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it("refuses with no Role in focus before any port is called", async () => {
    const { outcome, ports } = request(
      {},
      { roleId: ids.roleA1 },
      {
        companyId: null,
        roleId: null,
      },
    );

    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_focus_required",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it("refuses an archived Role and reads no brief", async () => {
    const { outcome, ports } = request(
      { roles: [archivedRole(ids.roleA2)] },
      { roleId: ids.roleA2 },
      inRoleA2,
    );

    expect((await outcome).result).toEqual({
      code: "state_conflict",
      reason: "role_archived",
      status: "refused",
    });
    expect(ports.calls).toEqual(["loadRoleIdentity"]);
  });

  it("refuses a Role of an inactive Company, which the brief answers as not found", async () => {
    const { outcome } = request({
      scenarios: { loadAgentRoleBrief: "not_found" },
    });

    expect((await outcome).result).toEqual({
      code: "not_found",
      reason: "role_brief_role_not_found",
      status: "refused",
    });
  });

  it("refuses a Role of another Company than the focused one", async () => {
    const { outcome, ports } = request(
      {},
      { roleId: ids.roleA1 },
      {
        companyId: ids.companyB,
        roleId: ids.roleA1,
      },
    );

    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_company_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual(["loadRoleIdentity"]);
  });

  it.each([
    [{ loadRoleIdentity: "actor_forbidden" as const }, "actor_forbidden"],
    [{ loadRoleIdentity: "not_found" as const }, "not_found"],
    [{ loadAgentRoleBrief: "actor_forbidden" as const }, "actor_forbidden"],
    [{ loadAgentRoleBrief: "not_found" as const }, "not_found"],
  ])(
    "maps a read that refuses, %j, to a %s refusal",
    async (scenarios, code) => {
      const { outcome } = request({ scenarios });

      expect((await outcome).result).toMatchObject({ code, status: "refused" });
    },
  );

  it.each([
    {},
    { roleId: "not-an-id" },
    { roleId: ids.roleA1, transcriptText: "Manager: hello" },
    { roleId: ids.roleA1, transcript: "Manager: hello" },
  ])("refuses the input %j without calling a port", async (input) => {
    const { outcome, ports } = request({}, input);

    expect((await outcome).result).toMatchObject({
      code: "invalid_input",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it.each(["loadRoleIdentity", "loadAgentRoleBrief"] as const)(
    "reports a throwing %s as an unavailable tool",
    async (method) => {
      const { outcome } = request({ scenarios: { [method]: "throws" } });

      expect((await outcome).result.status).toBe("unavailable");
    },
  );

  it("carries no seeded personal data in the result, the model output or a failed run", async () => {
    const seeded: AgentToolFakeOptions = {
      briefs: [
        {
          companyBrainItems: [
            {
              section: "what_they_do",
              text: `Contact ${syntheticPersonalData.emailAddress}`,
            },
          ],
          jobDescriptionText: `Apply at ${syntheticPersonalData.linkedInUrl}`,
          roleBrainItems: [
            { section: "must_have", text: syntheticPersonalData.messageBody },
          ],
          roleBrainState: "approved",
          roleId: ids.roleA1,
        },
      ],
      thrownMessage: syntheticPersonalData.messageBody,
    };

    for (const options of [
      seeded,
      { ...seeded, scenarios: { loadAgentRoleBrief: "throws" as const } },
    ]) {
      const run = await request(options).outcome;
      const serialized = JSON.stringify(run);
      for (const value of syntheticPersonalDataValues) {
        expect(serialized).not.toContain(value);
      }
      expect(findPersonalDataMatches(JSON.stringify(run.model))).toEqual([]);
    }
  });
});
