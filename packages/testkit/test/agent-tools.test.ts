import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  type JsonValue,
  type RuntimeGate,
  type ToolContext,
  type ToolRun,
} from "@provena/agent-tools";
import { emptySourcingBrief, toolResultDataSchemas } from "@provena/contracts";
import { findPersonalDataMatches } from "@provena/domain";

import {
  FakeAgentToolPorts,
  FakeJobDescriptionResolver,
  FakeToolProposals,
  agentSourcingFakeIds,
  agentToolContext,
  agentToolFakeIds as ids,
  defaultAgentToolFakeRuns,
  syntheticPersonalData,
  syntheticPersonalDataValues,
  testUuid,
  type AgentToolFakeCandidate,
  type AgentToolFakeJobDescriptionPage,
  type AgentToolFakeOptions,
  type AgentToolFakeRole,
  type AgentToolFakeProposalScenario,
  type AgentToolFakeRun,
} from "../src/index.js";

function call(
  name: string,
  context: ToolContext,
  input: unknown,
  openGates: readonly RuntimeGate[] = runtimeGates,
): Promise<ToolRun> {
  const tool = agentToolCatalogue.find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`Unknown tool ${name}.`);
  return tool.execute(context, input, { openGates });
}

function setup(
  options: AgentToolFakeOptions = {},
  scope: ToolContext["scope"] = { companyId: null, roleId: null },
) {
  const ports = new FakeAgentToolPorts(options);
  return { context: agentToolContext({ ports, scope }), ports };
}

const none = Object.freeze({});
const search = Object.freeze({ limit: 10, query: "" });
const forCompany = (companyId: string) => ({ companyId });
const forRole = (roleId: string) => ({ roleId });
const rolesIn = (companyId: string | null, status: string | null = null) => ({
  companyId,
  status,
});

describe("agent read tools over the fake ports", () => {
  it("whoami names the Member and the focus", async () => {
    const { context } = setup({}, { companyId: ids.companyA, roleId: null });

    const outcome = await call("whoami", context, none);

    expect(outcome.result).toEqual({
      data: {
        displayName: "Synthetic Owner",
        focus: { companyId: ids.companyA, roleId: null },
        memberId: ids.memberId,
      },
      replayed: false,
      status: "ok",
    });
    expect(outcome.model).toEqual(
      outcome.result.status === "ok" ? outcome.result.data : null,
    );
  });

  it("companies_search filters, orders and limits Companies", async () => {
    const { context } = setup();

    const all = await call("companies_search", context, search);
    const one = await call("companies_search", context, {
      limit: 1,
      query: "",
    });
    const filtered = await call("companies_search", context, {
      limit: 5,
      query: "contoso",
    });

    expect(all.model).toEqual({
      companies: [
        {
          companyId: ids.companyB,
          name: "Contoso Synthetic",
          slug: "contoso-synthetic",
        },
        {
          companyId: ids.companyA,
          name: "Northwind Synthetic",
          slug: "northwind-synthetic",
        },
      ],
    });
    expect(one.model).toMatchObject({
      companies: [{ name: "Contoso Synthetic" }],
    });
    expect(filtered.model).toMatchObject({
      companies: [{ companyId: ids.companyB }],
    });
    expect(all.result).toMatchObject({
      data: { companies: [{ logoVersion: "3", primaryDomain: null }, {}] },
    });
  });

  it("companies_get counts Roles, paused ones as active", async () => {
    const { context } = setup();

    const a = await call("companies_get", context, forCompany(ids.companyA));
    const b = await call("companies_get", context, forCompany(ids.companyB));

    expect(a.model).toEqual({
      companyId: ids.companyA,
      name: "Northwind Synthetic",
      primaryDomain: "northwind.example.test",
      roleCounts: { active: 1, archived: 0, draft: 1 },
      slug: "northwind-synthetic",
    });
    expect(b.model).toMatchObject({ roleCounts: { active: 1, draft: 0 } });
  });

  it("roles_list reads the dashboard when no Company is named or focused", async () => {
    const { context, ports } = setup();

    const active = await call("roles_list", context, rolesIn(null));
    const draft = await call("roles_list", context, rolesIn(null, "draft"));

    expect(ports.calls).toEqual(["loadRoleDashboard", "loadRoleDashboard"]);
    expect(active.model).toEqual({
      company: null,
      counts: { active: 2, archived: 0, draft: 1 },
      roles: [
        {
          company: "Northwind Synthetic",
          roleId: ids.roleA1,
          status: "active",
          title: "Staff Engineer",
        },
        {
          company: "Contoso Synthetic",
          roleId: ids.roleB1,
          status: "paused",
          title: "Data Scientist",
        },
      ],
      total: 2,
      truncated: false,
    });
    expect(draft.model).toMatchObject({
      roles: [{ roleId: ids.roleA2 }],
      total: 1,
    });
    expect(active.result).toMatchObject({
      data: {
        roles: [
          {
            assignee: {
              displayName: "Synthetic Owner",
              memberId: ids.memberId,
            },
            health: { approvalSignal: "behind_target", weeklyTarget: 5 },
          },
          { assignee: null },
        ],
        status: "active",
      },
    });
  });

  it("roles_list uses the focused Company and filters by status", async () => {
    const { context, ports } = setup(
      {},
      { companyId: ids.companyA, roleId: null },
    );

    const active = await call("roles_list", context, rolesIn(null));
    const draft = await call(
      "roles_list",
      context,
      rolesIn(ids.companyA, "draft"),
    );

    expect(ports.calls).toEqual([
      "loadCompanyIdentityById",
      "loadCompanyRoles",
      "loadCompanyIdentityById",
      "loadCompanyRoles",
    ]);
    expect(active.model).toMatchObject({
      company: { companyId: ids.companyA, name: "Northwind Synthetic" },
      counts: { active: 1, archived: 0, draft: 1 },
      roles: [{ roleId: ids.roleA1 }],
      total: 1,
    });
    expect(draft.model).toMatchObject({ roles: [{ roleId: ids.roleA2 }] });
    expect(active.result).toMatchObject({
      data: { roles: [{ assignee: null, health: null }] },
    });
  });

  it("roles_list names a Company without a focus and caps the model rows", async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({
      assignee: null,
      companyId: ids.companyA,
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      roleId: `00000000-0000-4000-8000-0000000094${String(index).padStart(2, "0")}`,
      setup: {
        hiringManagerEmail: null,
        hiringManagerName: null,
        jobDescription: null,
        schedulingUrl: null,
        slackChannelConfigured: false,
        weeklyApprovalTarget: 3,
      },
      status: "active" as const,
      title: "T".repeat(200),
    }));
    const { context } = setup({ roles: many });

    const outcome = await call("roles_list", context, rolesIn(ids.companyA));

    expect(outcome.model).toMatchObject({ total: 20, truncated: true });
    expect((outcome.model as { roles: JsonValue[] }).roles).toHaveLength(15);
    expect(JSON.stringify(outcome.model).length).toBeLessThan(4096);
  });

  it("keeps the worst-case model output under the byte limit", async () => {
    const companies = Array.from({ length: 10 }, (_, index) => ({
      companyId: `00000000-0000-4000-8000-0000000095${String(index).padStart(2, "0")}`,
      logoVersion: null,
      name: "N".repeat(300),
      primaryDomain: "d".repeat(250),
      slug: "s".repeat(200),
    }));
    const { context } = setup({ companies });

    const outcome = await call("companies_search", context, search);
    const detail = await call(
      "companies_get",
      context,
      forCompany(companies[0]?.companyId ?? ""),
    );

    expect(outcome.result.status).toBe("ok");
    expect(JSON.stringify(outcome.model).length).toBeLessThan(4096);
    expect(detail.result.status).toBe("ok");
    expect(JSON.stringify(detail.model).length).toBeLessThan(4096);
  });

  it("roles_get reports setup without contact details", async () => {
    const { context } = setup();

    const outcome = await call("roles_get", context, forRole(ids.roleA1));

    expect(outcome.model).toEqual({
      company: { companyId: ids.companyA, name: "Northwind Synthetic" },
      roleId: ids.roleA1,
      setup: {
        hiringManagerConfigured: true,
        jobDescription: {
          sourceKind: "url",
          versionId: expect.any(String) as string,
        },
        schedulingConfigured: true,
        slackChannelConfigured: true,
        weeklyApprovalTarget: 5,
      },
      status: "active",
      title: "Staff Engineer",
    });
    const bare = await call("roles_get", context, forRole(ids.roleA2));
    expect(bare.model).toMatchObject({
      setup: {
        hiringManagerConfigured: false,
        jobDescription: null,
        schedulingConfigured: false,
      },
    });
  });

  it("roles_get refuses a Role outside the focused Company and drops its data", async () => {
    const { context } = setup({}, { companyId: ids.companyA, roleId: null });

    const outside = await call("roles_get", context, forRole(ids.roleB1));
    const inside = await call("roles_get", context, forRole(ids.roleA1));

    expect(outside.result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_company_focus",
      status: "refused",
    });
    expect(JSON.stringify(outside)).not.toContain("Data Scientist");
    expect(inside.result.status).toBe("ok");
  });
});

const inRole = { companyId: ids.companyA, roleId: ids.roleA1 };
const inCompany = { companyId: ids.companyA, roleId: null };
const pastedDraft = {
  jobDescription: {
    kind: "pasted_text",
    text: "Build and run our payments platform.",
  },
  title: "Payments Engineer",
};
const briefOf = (part: string | null) => ({ part, roleId: ids.roleA1 });
const packOf = (packId: string) => ({ packId });
const candidateOf = (candidateId: string) => ({
  candidateId,
  packId: agentSourcingFakeIds.packCompleted,
});
const firstCandidate = defaultAgentToolFakeRuns[0]?.candidates[0];
const nearMissCandidate = defaultAgentToolFakeRuns[0]?.candidates[2];

/** A brief change that answers location "any", as the model sends it: every other field null. */
const anyLocationChange = Object.freeze({
  answer: {
    any: true,
    companies: null,
    countryCodes: null,
    currency: null,
    degreeLevels: null,
    description: null,
    fields: null,
    leadsTeam: null,
    levels: null,
    max: null,
    maxYears: null,
    min: null,
    minYears: null,
    mustHaves: null,
    note: null,
    places: null,
    quantifier: null,
    relocationOk: null,
    schools: null,
    workMode: null,
  },
  educationRequiredBy: null,
  item: "location",
  origin: "member",
  roleBrainOrdinal: null,
  status: "answered",
});

describe("agent read tool results against the contract schemas", () => {
  const noFocus = { companyId: null, roleId: null } as const;
  const okCalls: readonly (readonly [string, unknown, ToolContext["scope"]])[] =
    [
      ["whoami", none, noFocus],
      ["companies_search", search, noFocus],
      ["companies_get", forCompany(ids.companyA), noFocus],
      [
        "company_lookup",
        { numResults: 5, query: "payments infrastructure startups" },
        noFocus,
      ],
      ["roles_list", rolesIn(null), noFocus],
      ["roles_list", rolesIn(ids.companyA), noFocus],
      ["roles_list", rolesIn(ids.companyA, "draft"), noFocus],
      ["roles_get", forRole(ids.roleA1), noFocus],
      ["roles_get", forRole(ids.roleA2), noFocus],
      ["roles_get_brief", briefOf(null), noFocus],
      ["roles_get_brief", briefOf("role_brain"), inRole],
      ["roles_get_brief", briefOf("job_description"), inRole],
      ["roles_get_brief", { part: null, roleId: ids.roleA2 }, noFocus],
      ["sourcing_list_packs", none, inRole],
      ["sourcing_get_pack", packOf(agentSourcingFakeIds.packCompleted), inRole],
      [
        "sourcing_explain_run",
        packOf(agentSourcingFakeIds.packCompleted),
        inRole,
      ],
      ["sourcing_get_brief", forRole(ids.roleA1), inRole],
      [
        "candidate_get_profile",
        candidateOf(firstCandidate?.resultId ?? ""),
        inRole,
      ],
      ["roles_list_open", none, inCompany],
      ["roles_create_draft", pastedDraft, inCompany],
      ["focus_set", { companyId: ids.companyA, roleId: ids.roleA1 }, noFocus],
      ["focus_set", { companyId: null, roleId: null }, noFocus],
      ["conversation_rename", { title: "Northwind staff engineer" }, noFocus],
      [
        "sourcing_update_brief",
        {
          changes: [anyLocationChange],
          expectedVersion: 0,
          roleId: ids.roleA1,
        },
        inRole,
      ],
      [
        "sourcing_ask_question",
        {
          itemKey: "location",
          roleId: ids.roleA1,
          suggestions: null,
          whyAsking: "Where the person lives decides who can be found.",
        },
        inRole,
      ],
      ["sourcing_run_search", { roleId: ids.roleA1, threadId: null }, inRole],
    ];

  it.each(okCalls)(
    "parses the %s data it returns",
    async (name, input, scope) => {
      const tool = agentToolCatalogue.find(
        (candidate) => candidate.name === name,
      );
      const { context } = setup({}, scope);

      const outcome = await call(name, context, input);

      expect(outcome.result.status).toBe(
        name === "sourcing_run_search" ? "proposed" : "ok",
      );
      expect(tool).toBeDefined();
      if (
        tool === undefined ||
        (outcome.result.status !== "ok" && outcome.result.status !== "proposed")
      )
        return;
      expect(
        toolResultDataSchemas[tool.resultKind].safeParse(outcome.result.data)
          .success,
      ).toBe(true);
    },
  );

  it("covers every tool in the catalogue", () => {
    expect(new Set(okCalls.map(([name]) => name))).toEqual(
      new Set(agentToolCatalogue.map((tool) => tool.name)),
    );
  });
});

describe("agent read tool refusals", () => {
  const inputs: readonly (readonly [string, unknown])[] = [
    ["whoami", none],
    ["companies_search", search],
    ["companies_get", forCompany(ids.companyA)],
    ["roles_list", rolesIn(null)],
    ["roles_list", rolesIn(ids.companyA)],
    ["roles_get", forRole(ids.roleA1)],
  ];

  it.each(agentToolCatalogue.map((tool) => [tool.name]))(
    "%s refuses invalid input before any port is called",
    async (name) => {
      const { context, ports } = setup();

      for (const bad of [
        "text",
        { unexpected: true },
        { companyId: "x", limit: 99, query: 1, roleId: "x", status: "other" },
      ]) {
        const outcome = await call(name as string, context, bad);
        expect(outcome.result).toEqual({
          code: "invalid_input",
          reason: "invalid_input",
          status: "refused",
        });
      }
      expect(ports.calls).toEqual([]);
    },
  );

  it("refuses another Company than the focus before any port is called", async () => {
    const { context, ports } = setup(
      {},
      { companyId: ids.companyA, roleId: null },
    );

    for (const [name, input] of [
      ["companies_get", forCompany(ids.companyB)],
      ["roles_list", rolesIn(ids.companyB)],
    ] as const) {
      const outcome = await call(name, context, input);
      expect(outcome.result).toEqual({
        code: "scope_mismatch",
        reason: "company_outside_focus",
        status: "refused",
      });
    }
    expect(ports.calls).toEqual([]);
  });

  it("refuses another Role than the focus before any port is called", async () => {
    const { context, ports } = setup(
      {},
      { companyId: null, roleId: ids.roleA1 },
    );

    const outcome = await call("roles_get", context, forRole(ids.roleB1));

    expect(outcome.result).toMatchObject({
      code: "scope_mismatch",
      reason: "role_outside_focus",
    });
    expect(ports.calls).toEqual([]);
  });

  it("refuses a revoked actor in every tool", async () => {
    const methods = {
      loadActingMember: "actor_forbidden",
      loadCompanyIdentityById: "actor_forbidden",
      loadRoleDashboard: "actor_forbidden",
      loadRoleIdentity: "actor_forbidden",
      searchActiveRoleCompanies: "actor_forbidden",
    } as const;
    const { context } = setup({ scenarios: methods });

    for (const [name, input] of inputs) {
      const outcome = await call(name, context, input);
      expect(outcome.result, name).toMatchObject({
        code: "actor_forbidden",
        status: "refused",
      });
    }
  });

  it("keeps the command's own token as the reason", async () => {
    const reasons = await Promise.all(
      (
        [
          ["whoami", none, "loadActingMember", "member_access_denied"],
          [
            "companies_search",
            search,
            "searchActiveRoleCompanies",
            "roles_dashboard_forbidden",
          ],
          [
            "companies_get",
            forCompany(ids.companyA),
            "loadCompanyIdentityById",
            "company_forbidden",
          ],
          [
            "roles_get",
            forRole(ids.roleA1),
            "loadRoleIdentity",
            "roles_dashboard_forbidden",
          ],
        ] as const
      ).map(async ([name, input, method, reason]) => {
        const { context } = setup({
          scenarios: { [method]: "actor_forbidden" },
        });
        const outcome = await call(name, context, input);
        return [outcome.result, reason] as const;
      }),
    );

    for (const [result, reason] of reasons) {
      expect(result).toMatchObject({ reason });
    }
  });

  it("maps not_found from each read", async () => {
    const cases = [
      [
        "companies_get",
        forCompany(ids.companyA),
        "loadCompanyIdentityById",
        "company_not_found",
      ],
      [
        "companies_get",
        forCompany(ids.companyA),
        "loadCompanyRoles",
        "company_not_found",
      ],
      [
        "roles_list",
        rolesIn(ids.companyA),
        "loadCompanyIdentityById",
        "company_not_found",
      ],
      [
        "roles_list",
        rolesIn(ids.companyA),
        "loadCompanyRoles",
        "company_not_found",
      ],
      ["roles_get", forRole(ids.roleA1), "loadRoleIdentity", "role_not_found"],
    ] as const;

    for (const [name, input, method, reason] of cases) {
      const { context } = setup({ scenarios: { [method]: "not_found" } });
      const outcome = await call(name, context, input);
      expect(outcome.result, `${name} ${method}`).toEqual({
        code: "not_found",
        reason,
        status: "refused",
      });
    }
  });

  it("maps a company-path forbidden from the Role read to actor_forbidden", async () => {
    for (const method of [
      "loadCompanyIdentityById",
      "loadCompanyRoles",
    ] as const) {
      const { context } = setup({ scenarios: { [method]: "actor_forbidden" } });

      const outcome = await call("roles_list", context, rolesIn(ids.companyA));

      expect(outcome.result).toEqual({
        code: "actor_forbidden",
        reason: "company_forbidden",
        status: "refused",
      });
    }
  });

  it("maps an invalid dashboard query to invalid_input", async () => {
    const { context } = setup();

    const outcome = await call(
      "roles_list",
      { ...context, now: () => new Date(Number.NaN) },
      rolesIn(null),
    );

    expect(outcome.result).toEqual({
      code: "invalid_input",
      reason: "roles_dashboard_invalid_query",
      status: "refused",
    });
  });

  it("turns a port that throws into tool_failed without its message", async () => {
    for (const [name, input] of inputs) {
      const { context } = setup({
        scenarios: {
          loadActingMember: "throws",
          loadCompanyIdentityById: "throws",
          loadRoleDashboard: "throws",
          loadRoleIdentity: "throws",
          searchActiveRoleCompanies: "throws",
        },
        thrownMessage: `failed for ${syntheticPersonalData.emailAddress}`,
      });

      const outcome = await call(name, context, input);

      expect(outcome.result, name).toEqual({
        reason: "tool_failed",
        retryable: false,
        status: "unavailable",
      });
      expect(outcome.diagnostic).toEqual({ errorClass: "Error" });
      expect(JSON.stringify(outcome)).not.toContain(
        syntheticPersonalData.emailAddress,
      );
    }
  });
});

describe("agent read tools and personal data", () => {
  const seeded: AgentToolFakeOptions = {
    roles: [
      {
        assignee: {
          displayName: "Synthetic Owner",
          email: syntheticPersonalData.emailAddress,
          memberId: ids.memberId,
        },
        companyId: ids.companyA,
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        roleId: ids.roleA1,
        setup: {
          hiringManagerEmail: syntheticPersonalData.emailAddress,
          hiringManagerName: syntheticPersonalData.phoneNumber,
          jobDescription: {
            sourceKind: "url",
            sourceUrl: syntheticPersonalData.credential,
            versionId: "00000000-0000-4000-8000-000000009401",
          },
          schedulingUrl: syntheticPersonalData.linkedInUrl,
          slackChannelConfigured: true,
          weeklyApprovalTarget: 5,
        },
        status: "active",
        title: "Staff Engineer",
      },
    ],
    thrownMessage: syntheticPersonalData.messageBody,
  };

  it("carries no seeded personal data in any run or model output", async () => {
    const reads: readonly (readonly [string, unknown])[] = [
      ["whoami", none],
      ["companies_search", search],
      ["companies_get", forCompany(ids.companyA)],
      ["roles_list", rolesIn(null)],
      ["roles_list", rolesIn(ids.companyA)],
      ["roles_get", forRole(ids.roleA1)],
    ];

    for (const [name, input] of reads) {
      const { context } = setup(seeded);
      const outcome = await call(name, context, input);
      expect(outcome.result.status, name).toBe("ok");

      const serialized = JSON.stringify(outcome);
      for (const value of syntheticPersonalDataValues) {
        expect(serialized, name).not.toContain(value);
      }
      expect(
        findPersonalDataMatches(JSON.stringify(outcome.model)),
        name,
      ).toEqual([]);
    }
  });

  it("carries none of it in a failed run either", async () => {
    for (const method of [
      "loadActingMember",
      "loadCompanyIdentityById",
      "loadRoleDashboard",
      "loadRoleIdentity",
      "searchActiveRoleCompanies",
    ] as const) {
      const { context } = setup({
        ...seeded,
        scenarios: { [method]: "throws" },
      });

      const outcomes = await Promise.all([
        call("whoami", context, none),
        call("companies_search", context, search),
        call("companies_get", context, forCompany(ids.companyA)),
        call("roles_list", context, rolesIn(null)),
        call("roles_get", context, forRole(ids.roleA1)),
      ]);

      for (const value of syntheticPersonalDataValues) {
        expect(JSON.stringify(outcomes)).not.toContain(value);
      }
    }
  });
});
describe("agent conversation tools over the fake ports", () => {
  const focusOn = (companyId: string | null, roleId: string | null) => ({
    companyId,
    roleId,
  });
  const wanted = focusOn(ids.companyA, ids.roleA1);

  it("focus_set moves the focus to a Company and Role and names both", async () => {
    const { context, ports } = setup();

    const outcome = await call("focus_set", context, wanted);

    expect(outcome.result).toEqual({
      data: {
        companyId: ids.companyA,
        companyName: "Northwind Synthetic",
        roleId: ids.roleA1,
        roleTitle: "Staff Engineer",
      },
      replayed: false,
      status: "ok",
    });
    expect(outcome.focus).toEqual(wanted);
    expect(outcome.model).toEqual(
      outcome.result.status === "ok" ? outcome.result.data : null,
    );
    expect(ports.focusWrites).toEqual([{ ...wanted, source: "agent" }]);
    expect(ports.conversation).toMatchObject({ ...wanted, lockVersion: 5 });
    expect(ports.calls).toEqual([
      "loadAgentConversationHead",
      "loadCompanyIdentityById",
      "loadRoleIdentity",
      "setAgentConversationFocus",
    ]);
  });

  it("focus_set moves the focus to a Company alone", async () => {
    const { context, ports } = setup();

    const outcome = await call(
      "focus_set",
      context,
      focusOn(ids.companyB, null),
    );

    expect(outcome.result).toMatchObject({
      data: {
        companyId: ids.companyB,
        companyName: "Contoso Synthetic",
        roleId: null,
        roleTitle: null,
      },
      status: "ok",
    });
    expect(outcome.focus).toEqual(focusOn(ids.companyB, null));
    expect(ports.calls).not.toContain("loadRoleIdentity");
  });

  it("focus_set clears the focus and records no source", async () => {
    const { context, ports } = setup({ conversation: { ...wanted } });

    const outcome = await call("focus_set", context, focusOn(null, null));

    expect(outcome.result).toMatchObject({
      data: {
        companyId: null,
        companyName: null,
        roleId: null,
        roleTitle: null,
      },
      status: "ok",
    });
    expect(outcome.focus).toEqual(focusOn(null, null));
    expect(ports.focusWrites).toEqual([
      { companyId: null, roleId: null, source: null },
    ]);
    expect(ports.calls).toEqual([
      "loadAgentConversationHead",
      "setAgentConversationFocus",
    ]);
  });

  it("focus_set leaves an unchanged focus alone and says so", async () => {
    const { context, ports } = setup({ conversation: { ...wanted } });

    const outcome = await call("focus_set", context, wanted);

    expect(outcome.result).toMatchObject({ replayed: true, status: "ok" });
    expect(ports.focusWrites).toEqual([]);
    expect(ports.conversation.lockVersion).toBe(4);
  });

  it("focus_set is the scope exception: it can move to another Company", async () => {
    const { context } = setup({}, { companyId: ids.companyA, roleId: null });

    const outcome = await call(
      "focus_set",
      context,
      focusOn(ids.companyB, null),
    );

    expect(outcome.result.status).toBe("ok");
    expect(outcome.focus).toEqual(focusOn(ids.companyB, null));
  });

  it("focus_set refuses a Role without a Company before any port is called", async () => {
    const { context, ports } = setup();

    const outcome = await call("focus_set", context, focusOn(null, ids.roleA1));

    expect(outcome.result).toEqual({
      code: "invalid_input",
      reason: "invalid_input",
      status: "refused",
    });
    expect(outcome.focus).toBeNull();
    expect(ports.calls).toEqual([]);
  });

  it("focus_set refuses a Role that is not in the Company and changes nothing", async () => {
    const { context, ports } = setup();

    const outcome = await call(
      "focus_set",
      context,
      focusOn(ids.companyA, ids.roleB1),
    );

    expect(outcome.result).toEqual({
      code: "not_found",
      reason: "focus_not_found",
      status: "refused",
    });
    expect(outcome.focus).toBeNull();
    expect(ports.focusWrites).toEqual([]);
    expect(ports.conversation.lockVersion).toBe(4);
  });

  it.each([
    ["an unknown Company", focusOn(testUuid(9999), null), "company_not_found"],
    [
      "an unknown Role",
      focusOn(ids.companyA, testUuid(9998)),
      "role_not_found",
    ],
  ])("focus_set refuses %s before writing", async (_name, input, reason) => {
    const { context, ports } = setup();

    const outcome = await call("focus_set", context, input);

    expect(outcome.result).toEqual({
      code: "not_found",
      reason,
      status: "refused",
    });
    expect(ports.calls).not.toContain("setAgentConversationFocus");
    expect(outcome.focus).toBeNull();
  });

  it("focus_set reports a conversation that changed since it was read", async () => {
    const { context, ports } = setup({
      scenarios: { setAgentConversationFocus: "conflict" },
    });

    const outcome = await call("focus_set", context, wanted);

    expect(outcome.result).toEqual({
      reason: "lock_conflict",
      resource: {
        currentLockVersion: "5",
        expectedLockVersion: "4",
        resourceId: ids.conversationId,
        resourceType: "agent_conversation",
      },
      status: "conflict",
    });
    expect(outcome.focus).toBeNull();
    expect(ports.focusWrites).toEqual([]);
  });

  it.each([
    ["not_found", { code: "not_found", reason: "not_found" }],
    ["actor_forbidden", { code: "actor_forbidden", reason: "actor_forbidden" }],
    ["invalid_request", { code: "invalid_input", reason: "invalid_request" }],
  ] as const)(
    "focus_set and conversation_rename map a %s head to a refusal and write nothing",
    async (scenario, expected) => {
      for (const [name, input] of [
        ["focus_set", wanted],
        ["conversation_rename", { title: "Any title" }],
      ] as const) {
        const { context, ports } = setup({
          scenarios: { loadAgentConversationHead: scenario },
        });

        const outcome = await call(name, context, input);

        expect(outcome.result, name).toEqual({
          ...expected,
          status: "refused",
        });
        expect(ports.calls, name).toEqual(["loadAgentConversationHead"]);
      }
    },
  );

  it.each([
    ["actor_forbidden", "actor_forbidden", "actor_forbidden"],
    ["not_found", "not_found", "not_found"],
    ["invalid_request", "invalid_input", "invalid_request"],
  ] as const)(
    "focus_set maps a %s write to a refusal",
    async (scenario, code, reason) => {
      const { context } = setup({
        scenarios: { setAgentConversationFocus: scenario },
      });

      const outcome = await call("focus_set", context, wanted);

      expect(outcome.result).toEqual({ code, reason, status: "refused" });
      expect(outcome.focus).toBeNull();
    },
  );

  it("conversation_rename names a chat that has no title, as the agent", async () => {
    const { context, ports } = setup();

    const outcome = await call("conversation_rename", context, {
      title: "Northwind staff engineer",
    });

    expect(outcome.result).toEqual({
      data: { applied: true, title: "Northwind staff engineer" },
      replayed: false,
      status: "ok",
    });
    expect(outcome.model).toEqual({
      applied: true,
      title: "Northwind staff engineer",
    });
    expect(ports.renames).toEqual([
      { source: "agent", title: "Northwind staff engineer" },
    ]);
    expect(outcome.focus).toBeNull();
  });

  it("conversation_rename answers an identical title without a second write", async () => {
    const { context, ports } = setup({
      conversation: { title: "Same title", titleSource: "agent" },
    });

    const outcome = await call("conversation_rename", context, {
      title: "Same title",
    });

    expect(outcome.result).toMatchObject({
      data: { applied: true, title: "Same title" },
      replayed: true,
      status: "ok",
    });
    expect(ports.renames).toEqual([]);
  });

  it("conversation_rename never replaces a title the Member chose", async () => {
    const { context, ports } = setup({
      conversation: { title: "My own title", titleSource: "member" },
    });

    const outcome = await call("conversation_rename", context, {
      title: "Agent idea",
    });

    expect(outcome.result).toEqual({
      data: { applied: false, title: "My own title" },
      replayed: false,
      status: "ok",
    });
    expect(ports.renames).toEqual([]);
    expect(ports.conversation.title).toBe("My own title");
  });

  it("conversation_rename refuses a blank title before the write", async () => {
    const { context, ports } = setup();

    const outcome = await call("conversation_rename", context, {
      title: "   ",
    });

    expect(outcome.result).toEqual({
      code: "invalid_input",
      reason: "invalid_request",
      status: "refused",
    });
    expect(ports.calls).toEqual(["loadAgentConversationHead"]);
  });

  it("conversation_rename reports a conversation that changed since it was read", async () => {
    const { context, ports } = setup({
      scenarios: { renameAgentConversation: "conflict" },
    });

    const outcome = await call("conversation_rename", context, {
      title: "A title",
    });

    expect(outcome.result).toMatchObject({
      reason: "lock_conflict",
      resource: {
        currentLockVersion: "5",
        expectedLockVersion: "4",
        resourceType: "agent_conversation",
      },
      status: "conflict",
    });
    expect(ports.renames).toEqual([]);
  });

  it.each([
    ["actor_forbidden", "actor_forbidden", "actor_forbidden"],
    ["not_found", "not_found", "not_found"],
  ] as const)(
    "conversation_rename maps a %s write to a refusal",
    async (scenario, code, reason) => {
      const { context } = setup({
        scenarios: { renameAgentConversation: scenario },
      });

      const outcome = await call("conversation_rename", context, {
        title: "A title",
      });

      expect(outcome.result).toEqual({ code, reason, status: "refused" });
    },
  );

  it("cuts a long Company, Role and title to the model's bound and keeps the full text for the page", async () => {
    const longName = `${"Northwind ".repeat(12)}Synthetic`;
    const { context } = setup({
      companies: [
        {
          companyId: ids.companyA,
          logoVersion: null,
          name: longName,
          primaryDomain: null,
          slug: "northwind-synthetic",
        },
      ],
    });

    const focus = await call("focus_set", context, focusOn(ids.companyA, null));
    const rename = await call("conversation_rename", context, {
      title: "T".repeat(120),
    });

    expect(focus.result).toMatchObject({ data: { companyName: longName } });
    expect(focus.model).toMatchObject({
      companyName: expect.stringMatching(/…$/u),
    });
    expect(JSON.stringify(focus.model).length).toBeLessThan(400);
    expect(rename.model).toMatchObject({ title: expect.stringMatching(/…$/u) });
  });

  it("turns a port that throws into tool_failed without its message", async () => {
    for (const [name, input, method] of [
      ["focus_set", wanted, "setAgentConversationFocus"],
      ["focus_set", wanted, "loadAgentConversationHead"],
      ["focus_set", wanted, "loadCompanyIdentityById"],
      ["conversation_rename", { title: "A title" }, "renameAgentConversation"],
      [
        "conversation_rename",
        { title: "A title" },
        "loadAgentConversationHead",
      ],
    ] as const) {
      const { context } = setup({
        scenarios: { [method]: "throws" },
        thrownMessage: syntheticPersonalData.messageBody,
      });

      const outcome = await call(name, context, input);

      expect(outcome.result, `${name} ${method}`).toEqual({
        reason: "tool_failed",
        retryable: false,
        status: "unavailable",
      });
      expect(outcome.focus).toBeNull();
      expect(JSON.stringify(outcome)).not.toContain(
        syntheticPersonalData.messageBody,
      );
    }
  });
});

describe("sourcing_run_search over the fake ports", () => {
  const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
  const request = { roleId: ids.roleA1, threadId: null };

  function propose(
    options: AgentToolFakeOptions = {},
    scenario: AgentToolFakeProposalScenario = "created",
    input: unknown = request,
    gates: readonly RuntimeGate[] = runtimeGates,
    scope: ToolContext["scope"] = focus,
  ) {
    const ports = new FakeAgentToolPorts(options);
    const proposals = new FakeToolProposals(scenario);
    const context = agentToolContext({ ports, proposals, scope });
    return {
      outcome: call("sourcing_run_search", context, input, gates),
      ports,
      proposals,
    };
  }

  it("proposes the saved, approved search with the exact content the card shows", async () => {
    const { outcome, proposals } = propose();

    const run = await outcome;

    expect(run.result).toEqual({
      data: {
        companyName: "Northwind Synthetic",
        costCapMicroUsd: 2_500_000,
        expiresAt: "2026-11-13T12:30:00.000Z",
        proposalId: testUuid(9601),
        requestedMatchCount: 50,
        roleId: ids.roleA1,
        roleTitle: "Staff Engineer",
        thread: { number: 2, title: "Synthetic search" },
        versionNumber: 4,
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(run.model).toEqual({
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(proposals.created).toEqual([
      {
        bindings: [
          { resourceId: ids.roleA1, resourceType: "role" },
          {
            lockVersion: "3",
            resourceId: ids.strategyVersionId,
            resourceType: "strategy_version",
          },
        ],
        display: {
          companyName: "Northwind Synthetic",
          costCapMicroUsd: 2_500_000,
          requestedMatchCount: 50,
          roleId: ids.roleA1,
          roleTitle: "Staff Engineer",
          thread: { number: 2, title: "Synthetic search" },
          versionNumber: 4,
        },
        payload: {
          batchSize: 100,
          costCapMicroUsd: 2_500_000,
          expectedLockVersion: "3",
          requestedMatchCount: 50,
          roleId: ids.roleA1,
          source: "exa_search",
          strategyId: ids.strategyId,
          versionId: ids.strategyVersionId,
        },
        tier: "spend",
      },
    ]);
    expect(run.subjectPersonIds).toEqual([]);
  });

  it("names a thread of its own when asked", async () => {
    const { outcome, proposals } = propose({}, "created", {
      roleId: ids.roleA1,
      threadId: ids.strategyId,
    });
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created).toHaveLength(1);
  });

  describe("with a search brief started in the chat", () => {
    const empty = emptySourcingBrief(null);
    const answeredAny = {
      answer: {
        any: true,
        companies: [],
        description: null,
        quantifier: "any" as const,
      },
      source: "member" as const,
      status: "answered" as const,
    };
    const briefWith = (locationAnswered: boolean) => ({
      sourcingBriefVersions: [
        {
          briefJson: {
            ...empty,
            items: {
              ...empty.items,
              excluded_companies: answeredAny,
              location: locationAnswered
                ? {
                    answer: {
                      any: true,
                      countryCodes: [],
                      places: [],
                      relocationOk: null,
                      workMode: "any" as const,
                    },
                    source: "member" as const,
                    status: "answered" as const,
                  }
                : empty.items.location,
              seniority: {
                answer: {
                  any: true,
                  leadsTeam: null,
                  levels: [],
                  maxYears: null,
                  minYears: null,
                },
                source: "member" as const,
                status: "answered" as const,
              },
              target_companies: answeredAny,
            },
          },
          source: "member" as const,
        },
      ],
    });

    it("refuses brief_not_ready while a required item is open, and proposes nothing", async () => {
      const { outcome, proposals } = propose(briefWith(false));
      const run = await outcome;
      expect(run.result).toEqual({
        code: "state_conflict",
        reason: "brief_not_ready",
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    });

    it("proposes once every required item is answered", async () => {
      const { outcome, proposals } = propose(briefWith(true));
      expect((await outcome).result.status).toBe("proposed");
      expect(proposals.created).toHaveLength(1);
    });
  });

  it("is refused with gate_closed, and proposes nothing, while the exa_search gate is closed", async () => {
    const { outcome, ports, proposals } = propose({}, "created", request, []);
    expect((await outcome).result).toEqual({
      code: "gate_closed",
      reason: "exa_search",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
    expect(proposals.created).toEqual([]);
  });

  it.each([
    [
      "a Role that is not active",
      { roleId: ids.roleA2, threadId: null },
      {},
      "role_not_active",
    ],
    [
      "a version that is not approved",
      request,
      { workspace: { approved: false } },
      "search_not_approved",
    ],
    [
      "a version without the Exa plan",
      request,
      { workspace: { planned: false } },
      "plan_missing",
    ],
    [
      "a search already running",
      request,
      { workspace: { activeRun: true } },
      "run_active",
    ],
    [
      "an archived thread",
      request,
      { workspace: { archived: true } },
      "thread_archived",
    ],
    [
      "a Role Brain that is not approved",
      request,
      { workspace: { roleBrainApproved: false } },
      "role_brain_not_approved",
    ],
  ] as const)(
    "refuses %s as a state conflict, and proposes nothing",
    async (_name, input, options, reason) => {
      const { outcome, proposals } = propose(
        options as AgentToolFakeOptions,
        "created",
        input,
        runtimeGates,
        { companyId: ids.companyA, roleId: input.roleId },
      );
      const run = await outcome;
      expect(run.result).toEqual({
        code: "state_conflict",
        reason,
        status: "refused",
      });
      expect(run.model).toEqual({
        code: "state_conflict",
        reason,
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    },
  );

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports, proposals } = propose({}, "created", {
      roleId: ids.roleA2,
      threadId: null,
    });
    // roleA2 is not the focused Role.
    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
    expect(proposals.created).toEqual([]);
  });

  it("refuses a missing Role, a missing thread and a forbidden actor", async () => {
    const missingRole = propose({ roles: [] });
    expect((await missingRole.outcome).result).toMatchObject({
      code: "not_found",
      status: "refused",
    });
    const missingThread = propose({}, "created", {
      roleId: ids.roleA1,
      threadId: testUuid(9999),
    });
    expect((await missingThread.outcome).result).toMatchObject({
      code: "not_found",
      status: "refused",
    });
    const forbidden = propose({
      scenarios: { loadSourcingWorkspace: "actor_forbidden" },
    });
    expect((await forbidden.outcome).result).toMatchObject({
      code: "actor_forbidden",
      status: "refused",
    });
    for (const fixture of [missingRole, missingThread, forbidden]) {
      expect(fixture.proposals.created).toEqual([]);
    }
  });

  it.each([
    ["actor_forbidden", { code: "actor_forbidden", status: "refused" }],
    [
      "idempotency_conflict",
      { code: "idempotency_conflict", status: "refused" },
    ],
    ["invalid_request", { code: "invalid_input", status: "refused" }],
    ["not_found", { code: "not_found", status: "refused" }],
    ["stale", { retryable: false, status: "unavailable" }],
  ] as const)(
    "turns a %s answer of the proposal port into a closed result",
    async (scenario, expected) => {
      const { outcome } = propose({}, scenario);
      expect((await outcome).result).toMatchObject({
        ...expected,
        reason: scenario,
      });
    },
  );

  it("answers a repeated proposal for the same call with the same card", async () => {
    const { outcome } = propose({}, "replayed");
    expect((await outcome).result).toMatchObject({
      proposalId: testUuid(9601),
      status: "proposed",
    });
  });

  it("turns a thrown error into tool_failed without its message", async () => {
    const thrown = propose({}, "throws");
    expect((await thrown.outcome).result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    const portThrown = propose({
      scenarios: { loadSourcingWorkspace: "throws" },
      thrownMessage: syntheticPersonalData.messageBody,
    });
    const run = await portThrown.outcome;
    expect(JSON.stringify(run)).not.toContain(
      syntheticPersonalData.messageBody,
    );
  });
});

const utf8Bytes = (value: unknown) =>
  new TextEncoder().encode(JSON.stringify(value)).length;
const completedPack = agentSourcingFakeIds.packCompleted;
const defaultRun = defaultAgentToolFakeRuns[0] as AgentToolFakeRun;
const candidateIds = defaultRun.candidates.map(
  (candidate) => candidate.resultId,
);
const personIds = defaultRun.candidates.map((candidate) => candidate.personId);

describe("roles_get_brief", () => {
  it("summarizes the three sources for a Role before any focus is set", async () => {
    const { context, ports } = setup();

    const outcome = await call("roles_get_brief", context, briefOf(null));

    expect(ports.calls).toEqual(["loadAgentRoleBrief"]);
    expect(outcome.result.status).toBe("ok");
    expect(outcome.model).toEqual({
      company: { companyId: ids.companyA, name: "Northwind Synthetic" },
      companyBrain: {
        itemCount: 2,
        items: [
          {
            section: "what_they_do",
            text: "Builds payments tools for finance teams.",
          },
          { section: "selling_point", text: "Series B with strong growth." },
        ],
        truncated: false,
        versionNumber: 1,
      },
      jobDescription: {
        characterCount: 59,
        sourceKind: "pasted_text",
        text: "Lead the payments platform. Own reliability and the ledger.",
        truncated: false,
      },
      part: null,
      roleBrain: {
        itemCount: 2,
        items: [
          { section: "must_have", text: "Led a payments or ledger team." },
          { section: "anti_pattern", text: "Agency recruiters only." },
        ],
        state: "approved",
        truncated: false,
        versionNumber: 1,
      },
      roleId: ids.roleA1,
      status: "active",
      title: "Staff Engineer",
    });
  });

  it("gives one source the room when a part is named and counts the others", async () => {
    const { context } = setup();

    const outcome = await call(
      "roles_get_brief",
      context,
      briefOf("job_description"),
    );

    expect(outcome.model).toMatchObject({
      companyBrain: { itemCount: 2, items: [], truncated: true },
      jobDescription: {
        text: expect.stringContaining("payments platform") as string,
      },
      part: "job_description",
      roleBrain: { itemCount: 2, items: [], truncated: true },
    });
  });

  it("reads a Role with no Brain and no job description", async () => {
    const { context } = setup();

    const outcome = await call("roles_get_brief", context, {
      part: null,
      roleId: ids.roleA2,
    });

    expect(outcome.model).toMatchObject({
      companyBrain: {
        itemCount: 0,
        items: [],
        truncated: false,
        versionNumber: null,
      },
      jobDescription: null,
      roleBrain: { itemCount: 0, state: "absent" },
    });
  });

  it("refuses a Role outside the focus before any port is called", async () => {
    const company = setup({}, { companyId: ids.companyA, roleId: null });
    const role = setup({}, { companyId: null, roleId: ids.roleA1 });

    const outsideCompany = await call("roles_get_brief", company.context, {
      part: null,
      roleId: ids.roleB1,
    });
    const outsideRole = await call("roles_get_brief", role.context, {
      part: null,
      roleId: ids.roleB1,
    });

    expect(outsideCompany.result).toMatchObject({
      code: "scope_mismatch",
      reason: "role_outside_company_focus",
    });
    expect(outsideRole.result).toMatchObject({
      code: "scope_mismatch",
      reason: "role_outside_focus",
    });
    expect(role.ports.calls).toEqual([]);
  });

  it.each([
    ["actor_forbidden", "actor_forbidden", "role_brief_forbidden"],
    ["not_found", "not_found", "role_brief_role_not_found"],
  ] as const)("maps a %s answer", async (scenario, code, reason) => {
    const { context } = setup({ scenarios: { loadAgentRoleBrief: scenario } });

    const outcome = await call("roles_get_brief", context, briefOf(null));

    expect(outcome.result).toEqual({ code, reason, status: "refused" });
    expect(outcome.subjectPersonIds).toEqual([]);
  });
});

describe("sourcing_list_packs", () => {
  it("lists the focused Role's packs newest first as ids and counts", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call("sourcing_list_packs", context, none);

    expect(outcome.model).toEqual({
      packs: [
        {
          createdAt: "2026-11-12T09:00:00.000Z",
          matches: 0,
          nearMisses: 0,
          packId: agentSourcingFakeIds.packRunning,
          readable: false,
          runNumber: 3,
          status: "running",
        },
        {
          createdAt: "2026-11-10T09:00:00.000Z",
          matches: 2,
          nearMisses: 1,
          packId: completedPack,
          readable: true,
          runNumber: 2,
          status: "completed",
        },
      ],
      total: 2,
      truncated: false,
    });
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("shows ten packs to the model and says there are more", async () => {
    const runs = Array.from({ length: 15 }, (_, index) => ({
      ...defaultRun,
      candidates: [],
      runId: testUuid(9800 + index),
      runNumber: index + 1,
    }));
    const { context } = setup({ runs }, inRole);

    const outcome = await call("sourcing_list_packs", context, none);

    expect(outcome.model).toMatchObject({ total: 15, truncated: true });
    expect((outcome.model as { packs: JsonValue[] }).packs).toHaveLength(10);
    expect(outcome.result).toMatchObject({ data: { total: 15 } });
  });

  it("needs a Role in focus and reads nothing without one", async () => {
    const { context, ports } = setup();

    const outcome = await call("sourcing_list_packs", context, none);

    expect(outcome.result).toEqual({
      code: "scope_mismatch",
      reason: "role_focus_required",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });
});

describe("roles_get_brief across the cut", () => {
  const filler = (length: number) =>
    `${"w ".repeat(Math.floor(length / 2))}${length % 2 === 1 ? " " : ""}`;
  const briefWith = (options: {
    jobDescriptionText?: string | null;
    roleBrainItems?: readonly { section: string; text: string }[];
  }): AgentToolFakeOptions => ({
    briefs: [
      {
        companyBrainItems: [],
        jobDescriptionText: options.jobDescriptionText ?? null,
        roleBrainItems: options.roleBrainItems ?? [],
        roleBrainState: "approved",
        roleId: ids.roleA1,
      },
    ],
  });
  const tail = " and so on".repeat(40);
  const straddlingEmail = "pat.quillfeather@mailhost.test";
  const straddling = [
    ["an email address", straddlingEmail, "quillfeather"],
    ["a phone number", syntheticPersonalData.phoneNumber, "555"],
  ] as const;

  it.each(straddling)(
    "masks %s that straddles the 600-character cut of a Brain item",
    async (_name, value, fragment) => {
      for (let start = 570; start <= 600; start += 3) {
        const { context } = setup(
          briefWith({
            roleBrainItems: [
              {
                section: "must_have",
                text: `${filler(start)}${value} ${tail}`,
              },
            ],
          }),
        );

        const outcome = await call(
          "roles_get_brief",
          context,
          briefOf("role_brain"),
        );

        const seen = JSON.stringify([outcome.model, outcome.result]);
        expect(seen, String(start)).not.toContain(fragment);
        expect(seen, String(start)).not.toContain("@");
        if (start <= 585) {
          expect(seen, String(start)).toContain("[redacted]");
        }
        expect(findPersonalDataMatches(seen), String(start)).toEqual([]);
      }
    },
  );

  it.each(straddling)(
    "masks %s that straddles the 8,000-character cut of the job description",
    async (_name, value, fragment) => {
      for (let start = 7970; start <= 8000; start += 5) {
        const { context } = setup(
          briefWith({
            jobDescriptionText: `${filler(start)}${value} ${tail}`,
          }),
        );

        const outcome = await call(
          "roles_get_brief",
          context,
          briefOf("job_description"),
        );

        expect(outcome.result.status, String(start)).toBe("ok");
        const stored = JSON.stringify(outcome.result);
        expect(stored, String(start)).not.toContain(fragment);
        expect(stored, String(start)).not.toContain("@");
        expect(findPersonalDataMatches(stored), String(start)).toEqual([]);
      }
    },
  );

  it("drops a fragment of an address the door's own cut left at the end", async () => {
    const { context } = setup(
      briefWith({
        roleBrainItems: [
          {
            section: "must_have",
            // Masking shrinks the first 837 characters to a few hundred, so
            // what the door's cut leaves of the last address would show.
            text: `${"alexander.longname@example.org ".repeat(27)}${straddlingEmail}`,
          },
        ],
      }),
    );

    const outcome = await call(
      "roles_get_brief",
      context,
      briefOf("role_brain"),
    );

    const seen = JSON.stringify([outcome.model, outcome.result]);
    expect(seen).not.toContain("quillfeather");
    expect(seen).not.toContain("@");
  });

  it("says a text was cut when masking shortened what the door read below the cut", async () => {
    const emails = "alexander.longname@example.org ".repeat(29);
    const { context } = setup(
      briefWith({
        roleBrainItems: [{ section: "must_have", text: emails }],
      }),
    );

    const outcome = await call(
      "roles_get_brief",
      context,
      briefOf("role_brain"),
    );

    expect(outcome.model).toMatchObject({
      roleBrain: { itemCount: 1, truncated: true },
    });
    expect(JSON.stringify(outcome.model)).not.toContain("@");
  });

  it("does not say a text was cut when masking left all of it inside the cut", async () => {
    const emails = `${"alexander.longname@example.org ".repeat(3)}${filler(520)}`;
    const { context } = setup(
      briefWith({
        roleBrainItems: [{ section: "must_have", text: emails }],
      }),
    );

    const outcome = await call(
      "roles_get_brief",
      context,
      briefOf("role_brain"),
    );

    expect(outcome.model).toMatchObject({
      roleBrain: { itemCount: 1, truncated: false },
    });
  });

  it("reads Brain items and a job description made of astral characters", async () => {
    const rocket = "\u{1F680}";
    const { context } = setup(
      briefWith({
        jobDescriptionText: rocket.repeat(9000),
        roleBrainItems: [{ section: "must_have", text: rocket.repeat(900) }],
      }),
    );

    const brain = await call("roles_get_brief", context, briefOf("role_brain"));
    const job = await call(
      "roles_get_brief",
      context,
      briefOf("job_description"),
    );

    expect(brain.result.status).toBe("ok");
    expect(brain.model).toMatchObject({
      roleBrain: { itemCount: 1, truncated: true },
    });
    expect(job.result.status).toBe("ok");
    expect(job.model).toMatchObject({
      jobDescription: { characterCount: 9000, truncated: true },
    });
  });
});

describe("sourcing_get_pack", () => {
  it("gives the model counts, requirement indexes and candidate ids only", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.model).toEqual({
      countedCandidates: 3,
      countsAreSample: false,
      matchCandidates: [
        { candidateId: candidateIds[0], short: [] },
        { candidateId: candidateIds[1], short: [] },
      ],
      matches: 2,
      nearMissCandidates: [{ candidateId: candidateIds[2], short: [0, 1] }],
      nearMisses: 1,
      packId: completedPack,
      protectedRequirementCount: 1,
      requirements: [
        {
          index: 0,
          label: "Held the role for two years",
          met: 2,
          notConfirmed: 0,
          short: 1,
        },
        {
          index: 1,
          label: "Payments depth",
          met: 1,
          notConfirmed: 1,
          short: 1,
        },
      ],
      status: "completed",
      truncated: false,
    });
  });

  it("returns the verdicts the pack card draws, with initials and person ids, to the host", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.result).toMatchObject({
      data: {
        matchCandidates: [
          { initials: "AL", verdicts: ["met", "met", "met"] },
          {
            initials: "GH",
            verdicts: ["met", "not_confirmed", "not_confirmed"],
          },
        ],
        nearMissCandidates: [
          { initials: "LT", verdicts: ["short", "short", "short"] },
        ],
        requirements: [
          { id: "held-the-role", protected: false },
          { id: "early-career", protected: true },
          { id: "payments", protected: false },
        ],
        runNumber: 2,
        threadId: agentSourcingFakeIds.threadA,
      },
      status: "ok",
    });
  });

  it("names exactly the people of the rows it returned", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.subjectPersonIds).toEqual(personIds);
  });

  it("says its requirement counts cover only the candidates it read when the pack holds more", async () => {
    const template = defaultRun.candidates[0] as AgentToolFakeCandidate;
    const many = (band: "match" | "near_miss", count: number, offset: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...template,
        band,
        personId: testUuid(40_000 + offset + index),
        resultId: testUuid(50_000 + offset + index),
        statuses: ["pass", "pass", index % 2 === 0 ? "near" : "pass"] as const,
      }));
    const { context } = setup(
      {
        runs: [
          {
            ...defaultRun,
            candidates: [...many("match", 60, 0), ...many("near_miss", 5, 100)],
          },
        ],
      },
      inRole,
    );

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.model).toMatchObject({
      countedCandidates: 55,
      countsAreSample: true,
      matches: 60,
      nearMisses: 5,
    });
    const requirementCounts = (
      outcome.model as {
        requirements: { met: number; notConfirmed: number; short: number }[];
      }
    ).requirements.map((entry) => entry.met + entry.notConfirmed + entry.short);
    expect(requirementCounts).toEqual([55, 55]);
  });

  it("refuses a pack that is still being found as not ready", async () => {
    const { context, ports } = setup({}, inRole);

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(agentSourcingFakeIds.packRunning),
    );

    expect(outcome.result).toEqual({
      code: "state_conflict",
      reason: "sourcing_pack_not_ready",
      status: "refused",
    });
    expect(outcome.subjectPersonIds).toEqual([]);
    expect(ports.calls).toEqual(["loadAgentSourcingPacks"]);
  });

  it("refuses a pack of another Role as not found", async () => {
    const { context } = setup(
      {},
      { companyId: ids.companyB, roleId: ids.roleB1 },
    );

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.result).toEqual({
      code: "not_found",
      reason: "sourcing_pack_not_found",
      status: "refused",
    });
  });

  it("needs a Role in focus", async () => {
    const { context, ports } = setup();

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.result).toMatchObject({ reason: "role_focus_required" });
    expect(ports.calls).toEqual([]);
  });
});

describe("candidate_get_profile", () => {
  it("gives the model a band, verdicts by index and two numbers", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "candidate_get_profile",
      context,
      candidateOf(nearMissCandidate?.resultId ?? ""),
    );

    expect(outcome.model).toEqual({
      band: "near_miss",
      candidateId: nearMissCandidate?.resultId,
      monthsInCurrentRole: 19,
      packId: completedPack,
      requirements: [
        { index: 0, verdict: "short" },
        { index: 1, verdict: "short" },
      ],
      yearsOfExperience: 11,
    });
    expect(outcome.subjectPersonIds).toEqual([nearMissCandidate?.personId]);
  });

  it("returns the profile the card draws to the host without the protected facts", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "candidate_get_profile",
      context,
      candidateOf(nearMissCandidate?.resultId ?? ""),
    );

    expect(outcome.result).toMatchObject({
      data: {
        fullName: "Linus Torvalds",
        requirements: [
          { explanation: null, id: "held-the-role", verdict: "short" },
          { id: "early-career", protected: true, verdict: "short" },
          {
            explanation: "Built the ledger.",
            id: "payments",
            verdict: "short",
          },
        ],
      },
    });
    const serialized = JSON.stringify(outcome.result);
    for (const key of [
      "estimatedAge",
      "inferredGender",
      "ageBasis",
      "graduationYear",
    ]) {
      expect(serialized).not.toContain(key);
    }
  });

  it("refuses a candidate that is not in the pack", async () => {
    const { context } = setup({}, inRole);

    const outcome = await call(
      "candidate_get_profile",
      context,
      candidateOf(testUuid(9999)),
    );

    expect(outcome.result).toEqual({
      code: "not_found",
      reason: "sourcing_pack_not_found",
      status: "refused",
    });
    expect(outcome.subjectPersonIds).toEqual([]);
  });

  it("refuses a pack that is not ready and needs a Role in focus", async () => {
    const running = await call(
      "candidate_get_profile",
      setup({}, inRole).context,
      {
        candidateId: candidateIds[0],
        packId: agentSourcingFakeIds.packRunning,
      },
    );
    const unfocused = setup();
    const noRole = await call(
      "candidate_get_profile",
      unfocused.context,
      candidateOf(candidateIds[0] ?? ""),
    );

    expect(running.result).toMatchObject({ reason: "sourcing_pack_not_ready" });
    expect(noRole.result).toMatchObject({ reason: "role_focus_required" });
    expect(unfocused.ports.calls).toEqual([]);
  });
});

describe("the sourcing tools' refusals", () => {
  const sourcingCalls: readonly (readonly [string, unknown])[] = [
    ["sourcing_list_packs", none],
    ["sourcing_get_pack", packOf(completedPack)],
    ["candidate_get_profile", candidateOf(candidateIds[0] ?? "")],
  ];

  it("refuses a revoked actor in every sourcing tool", async () => {
    const { context } = setup(
      {
        scenarios: {
          loadAgentSourcingPacks: "actor_forbidden",
          loadAgentSourcingResults: "actor_forbidden",
          loadSourcingCardProfiles: "actor_forbidden",
          loadSourcingRunResultsPage: "actor_forbidden",
        },
      },
      inRole,
    );

    for (const [name, input] of sourcingCalls) {
      const outcome = await call(name, context, input);
      expect(outcome.result, name).toEqual({
        code: "actor_forbidden",
        reason: "sourcing_pack_forbidden",
        status: "refused",
      });
      expect(outcome.subjectPersonIds, name).toEqual([]);
    }
  });

  it("maps a missing run from each read to not_found", async () => {
    for (const method of [
      "loadAgentSourcingResults",
      "loadSourcingCardProfiles",
      "loadSourcingRunResultsPage",
    ] as const) {
      const { context } = setup(
        { scenarios: { [method]: "not_found" } },
        inRole,
      );

      const outcome = await call(
        method === "loadSourcingCardProfiles"
          ? "candidate_get_profile"
          : "sourcing_get_pack",
        context,
        method === "loadSourcingCardProfiles"
          ? candidateOf(candidateIds[0] ?? "")
          : packOf(completedPack),
      );

      expect(outcome.result, method).toMatchObject({
        code: "not_found",
        status: "refused",
      });
    }
  });

  it("turns a port that throws into tool_failed without its message", async () => {
    for (const method of [
      "loadAgentSourcingPacks",
      "loadAgentSourcingResults",
      "loadSourcingCardProfiles",
      "loadSourcingRunResultsPage",
    ] as const) {
      const { context } = setup(
        {
          scenarios: { [method]: "throws" },
          thrownMessage: `failed for ${syntheticPersonalData.emailAddress}`,
        },
        inRole,
      );

      for (const [name, input] of sourcingCalls) {
        const outcome = await call(name, context, input);
        if (outcome.result.status === "ok") continue;
        expect(outcome.result, `${name} ${method}`).toEqual({
          reason: "tool_failed",
          retryable: false,
          status: "unavailable",
        });
        expect(JSON.stringify(outcome)).not.toContain(
          syntheticPersonalData.emailAddress,
        );
      }
    }
  });

  it("refuses an input that is not a UUID before any port is called", async () => {
    const { context, ports } = setup({}, inRole);

    for (const [name, input] of [
      ["sourcing_get_pack", { packId: "pack" }],
      ["candidate_get_profile", { candidateId: "x", packId: completedPack }],
      ["candidate_get_profile", { candidateId: candidateIds[0], packId: "x" }],
      ["roles_get_brief", { part: "transcript", roleId: ids.roleA1 }],
      ["roles_get_brief", { roleId: ids.roleA1 }],
    ] as const) {
      const outcome = await call(name, context, input);
      expect(outcome.result, name).toMatchObject({ code: "invalid_input" });
    }
    expect(ports.calls).toEqual([]);
  });
});

const personalDataOf = syntheticPersonalData;

function seededCandidate(
  base: AgentToolFakeCandidate,
  overrides: Partial<AgentToolFakeCandidate> = {},
): AgentToolFakeCandidate {
  return {
    ...base,
    currentCompanyName: personalDataOf.emailAddress,
    currentTitle: personalDataOf.phoneNumber,
    headline: personalDataOf.messageBody,
    judged: {
      payments: { explanation: personalDataOf.credential, verdict: "partly" },
    },
    linkedinUrl: personalDataOf.linkedInUrl,
    location: personalDataOf.linkedInUrl,
    positions: [
      {
        current: true,
        employerName: personalDataOf.emailAddress,
        endDate: null,
        startDate: { precision: "month", value: "2025-03" },
        title: personalDataOf.messageBody,
      },
    ],
    ...overrides,
  };
}

describe("the sourcing tools and personal data", () => {
  const seeded: AgentToolFakeOptions = {
    briefs: [
      {
        companyBrainItems: [
          {
            section: "what_they_do",
            text: `Contact ${personalDataOf.emailAddress} or ${personalDataOf.phoneNumber}`,
          },
        ],
        jobDescriptionText: `Apply at ${personalDataOf.linkedInUrl} with ${personalDataOf.credential}.`,
        roleBrainItems: [
          {
            section: "must_have",
            text: `Reach ${personalDataOf.emailAddress}`,
          },
          { section: "nice_to_have", text: personalDataOf.phoneNumber },
        ],
        roleBrainState: "approved",
        roleId: ids.roleA1,
      },
    ],
    runs: [
      {
        ...defaultRun,
        candidates: defaultRun.candidates.map((candidate) =>
          seededCandidate(candidate),
        ),
        requirements: defaultRun.requirements.map((requirement) =>
          requirement.protected
            ? requirement
            : {
                ...requirement,
                label: `${requirement.label} ${personalDataOf.emailAddress}`,
              },
        ),
      },
    ],
    thrownMessage: personalDataOf.messageBody,
  };
  const calls: readonly (readonly [string, unknown])[] = [
    ["roles_get_brief", briefOf(null)],
    ["roles_get_brief", briefOf("role_brain")],
    ["roles_get_brief", briefOf("company_brain")],
    ["roles_get_brief", briefOf("job_description")],
    ["sourcing_list_packs", none],
    ["sourcing_get_pack", packOf(completedPack)],
    ["candidate_get_profile", candidateOf(candidateIds[0] ?? "")],
    ["candidate_get_profile", candidateOf(candidateIds[2] ?? "")],
  ];

  it.each(calls)(
    "keeps every seeded value out of what the model reads from %s",
    async (name, input) => {
      const { context } = setup(seeded, inRole);

      const outcome = await call(name, context, input);

      expect(outcome.result.status, name).toBe("ok");
      const model = JSON.stringify(outcome.model);
      for (const value of syntheticPersonalDataValues) {
        expect(model, name).not.toContain(value);
      }
      expect(findPersonalDataMatches(model), name).toEqual([]);
      expect(outcome.diagnostic).toBeNull();
    },
  );

  it("masks the Brain and job description text before it is stored too", async () => {
    const { context } = setup(seeded, inRole);

    const outcome = await call("roles_get_brief", context, briefOf(null));

    const stored = JSON.stringify(outcome.result);
    for (const value of syntheticPersonalDataValues) {
      expect(stored).not.toContain(value);
    }
    expect(stored).toContain("[redacted]");
  });

  it("never shows a model a name, initials, a link or a protected requirement", async () => {
    const { context } = setup({}, inRole);

    const models = await Promise.all(
      [
        call("sourcing_get_pack", context, packOf(completedPack)),
        call(
          "candidate_get_profile",
          context,
          candidateOf(candidateIds[0] ?? ""),
        ),
        call(
          "candidate_get_profile",
          context,
          candidateOf(candidateIds[2] ?? ""),
        ),
      ].map(async (pending) => JSON.stringify((await pending).model)),
    );

    for (const model of models) {
      for (const word of [
        "Ada",
        "Lovelace",
        "Grace",
        "Hopper",
        "Linus",
        "Torvalds",
      ]) {
        expect(model).not.toContain(word);
      }
      for (const initials of ["AL", "GH", "LT"]) {
        expect(model).not.toContain(`"${initials}"`);
      }
      expect(model).not.toContain("initials");
      expect(model).not.toContain("personId");
      expect(model).not.toContain("Early career builder");
      expect(model).not.toContain("early-career");
      expect(model).not.toContain("Built the ledger.");
    }
  });

  it("tags the pack and profile tools as candidate data and the others as none", () => {
    const personalData = Object.fromEntries(
      agentToolCatalogue.map((tool) => [tool.name, tool.personalData]),
    );

    expect(personalData).toMatchObject({
      candidate_get_profile: "candidate",
      roles_get_brief: "none",
      sourcing_get_pack: "candidate",
      sourcing_list_packs: "none",
    });
  });

  it("names nobody from the brief and the list, and the right people from the others", async () => {
    const { context } = setup({}, inRole);

    const subjects = Object.fromEntries(
      await Promise.all(
        calls.map(async ([name, input]) => [
          `${name} ${JSON.stringify(input).slice(0, 40)}`,
          (await call(name, context, input)).subjectPersonIds,
        ]),
      ),
    ) as Record<string, readonly string[]>;

    for (const [key, ids_] of Object.entries(subjects)) {
      if (key.startsWith("sourcing_get_pack")) {
        expect(ids_).toEqual(personIds);
      } else if (key.startsWith("candidate_get_profile")) {
        expect(ids_).toHaveLength(1);
        expect(personIds).toContain(ids_[0]);
      } else {
        expect(ids_, key).toEqual([]);
      }
    }
  });

  it("carries none of it in a failed run either", async () => {
    for (const method of [
      "loadAgentRoleBrief",
      "loadAgentSourcingPacks",
      "loadAgentSourcingResults",
      "loadSourcingCardProfiles",
      "loadSourcingRunResultsPage",
    ] as const) {
      const { context } = setup(
        { ...seeded, scenarios: { [method]: "throws" } },
        inRole,
      );

      const outcomes = (
        await Promise.all(
          calls.map(([name, input]) => call(name, context, input)),
        )
      ).filter((outcome) => outcome.result.status !== "ok");

      expect(outcomes.length).toBeGreaterThan(0);
      for (const value of syntheticPersonalDataValues) {
        expect(JSON.stringify(outcomes)).not.toContain(value);
      }
    }
  });
});

describe("the sourcing tools at their worst case", () => {
  const multibyte = "界".repeat(200);
  const controls = "\u0001".repeat(60);
  const requirements = Array.from({ length: 12 }, (_, index) => ({
    id: `requirement-${String(index)}`,
    label:
      index % 3 === 0
        ? multibyte
        : index % 3 === 1
          ? controls
          : "q".repeat(200),
    protected: index === 11,
  }));
  const manyCandidates = (band: "match" | "near_miss", offset: number) =>
    Array.from({ length: 50 }, (_, index) => ({
      ...(defaultRun.candidates[0] as AgentToolFakeCandidate),
      band,
      fullName: `${"界".repeat(100)} ${"界".repeat(100)}`,
      personId: testUuid(20_000 + offset + index),
      resultId: testUuid(30_000 + offset + index),
      statuses: requirements.map(() => "near" as const),
    }));
  const worstOptions: AgentToolFakeOptions = {
    briefs: [
      {
        companyBrainItems: Array.from({ length: 90 }, () => ({
          section: "what_they_do",
          text: multibyte.repeat(5),
        })),
        jobDescriptionText: multibyte.repeat(60),
        roleBrainItems: Array.from({ length: 90 }, () => ({
          section: "must_have",
          text: controls.repeat(15),
        })),
        roleBrainState: "approved",
        roleId: ids.roleA1,
      },
    ],
    runs: [
      {
        ...defaultRun,
        candidates: [
          ...manyCandidates("match", 0),
          ...manyCandidates("near_miss", 100),
        ],
        requirements,
      },
      ...Array.from({ length: 19 }, (_, index) => ({
        ...defaultRun,
        candidates: [],
        runId: testUuid(9900 + index),
        runNumber: 10 + index,
        status: "partially_completed" as const,
      })),
    ],
  };

  it.each([
    ["sourcing_get_pack", packOf(completedPack)],
    ["sourcing_list_packs", none],
    ["candidate_get_profile", candidateOf(testUuid(30_000))],
    ["roles_get_brief", briefOf(null)],
    ["roles_get_brief", briefOf("role_brain")],
    ["roles_get_brief", briefOf("company_brain")],
    ["roles_get_brief", briefOf("job_description")],
  ])("keeps %s inside the projection limit", async (name, input) => {
    const { context } = setup(worstOptions, inRole);

    const outcome = await call(name, context, input);

    expect(outcome.result.status, name).toBe("ok");
    expect(utf8Bytes(outcome.model)).toBeLessThanOrEqual(4096);
    expect(utf8Bytes(outcome.result)).toBeLessThan(128 * 1024);
  });

  it("drops candidates, not counts, when the pack does not fit and says so", async () => {
    const { context } = setup(worstOptions, inRole);

    const outcome = await call(
      "sourcing_get_pack",
      context,
      packOf(completedPack),
    );

    expect(outcome.model).toMatchObject({
      matches: 50,
      nearMisses: 50,
      protectedRequirementCount: 1,
      truncated: true,
    });
    expect(outcome.subjectPersonIds).toHaveLength(100);
  });
});

describe("roles_list_open", () => {
  const roleOf = (
    seed: number,
    status: AgentToolFakeRole["status"],
    companyId: string = ids.companyA,
  ): AgentToolFakeRole => ({
    assignee: null,
    companyId,
    createdAt: new Date("2026-11-01T00:00:00.000Z"),
    roleId: testUuid(8000 + seed),
    setup: {
      hiringManagerEmail: null,
      hiringManagerName: null,
      jobDescription: null,
      schedulingUrl: null,
      slackChannelConfigured: false,
      weeklyApprovalTarget: 3,
    },
    status,
    title: `Role ${String(seed)}`,
  });

  it("lists the focused Company's draft, active and paused Roles and no archived one", async () => {
    const { context, ports } = setup(
      {
        roles: [
          roleOf(1, "active"),
          roleOf(2, "draft"),
          roleOf(3, "paused"),
          roleOf(4, "archived"),
          roleOf(5, "active", ids.companyB),
        ],
      },
      inCompany,
    );

    const outcome = await call("roles_list_open", context, none);

    expect(ports.calls).toEqual([
      "loadCompanyIdentityById",
      "loadCompanyRoles",
    ]);
    expect(outcome.result).toEqual({
      data: {
        company: {
          companyId: ids.companyA,
          name: "Northwind Synthetic",
          slug: "northwind-synthetic",
        },
        roles: [
          { roleId: testUuid(8001), status: "active", title: "Role 1" },
          { roleId: testUuid(8002), status: "draft", title: "Role 2" },
          { roleId: testUuid(8003), status: "paused", title: "Role 3" },
        ],
        total: 3,
      },
      replayed: false,
      status: "ok",
    });
    expect(outcome.model).toMatchObject({
      company: { companyId: ids.companyA, name: "Northwind Synthetic" },
      total: 3,
      truncated: false,
    });
    expect(outcome.focus).toBeNull();
  });

  it("shows at most 50 Roles on screen and 15 to the model, and says so", async () => {
    const roles = Array.from({ length: 60 }, (_, index) =>
      roleOf(index + 1, "active"),
    );
    const { context } = setup({ roles }, inCompany);

    const outcome = await call("roles_list_open", context, none);

    expect(outcome.result).toMatchObject({
      data: { total: 60 },
      status: "ok",
    });
    const data =
      outcome.result.status === "ok"
        ? toolResultDataSchemas.role_choice.parse(outcome.result.data)
        : null;
    expect(data?.roles).toHaveLength(50);
    expect(outcome.model).toMatchObject({ total: 60, truncated: true });
    expect((outcome.model as { roles: unknown[] }).roles).toHaveLength(15);
    expect(JSON.stringify(outcome.model).length).toBeLessThan(4096);
  });

  it("shows an empty list when the Company has no open Role", async () => {
    const { context } = setup({ roles: [roleOf(1, "archived")] }, inCompany);

    const outcome = await call("roles_list_open", context, none);

    expect(outcome.result).toMatchObject({
      data: { roles: [], total: 0 },
      status: "ok",
    });
  });

  it("refuses with no Company in focus before any port is called", async () => {
    const { context, ports } = setup();

    const outcome = await call("roles_list_open", context, none);

    expect(outcome.result).toEqual({
      code: "scope_mismatch",
      reason: "company_focus_required",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it.each([
    [
      "loadCompanyIdentityById",
      "actor_forbidden",
      "actor_forbidden",
      "company_forbidden",
    ],
    [
      "loadCompanyRoles",
      "actor_forbidden",
      "actor_forbidden",
      "company_forbidden",
    ],
    ["loadCompanyIdentityById", "not_found", "not_found", "company_not_found"],
    ["loadCompanyRoles", "not_found", "not_found", "company_not_found"],
  ] as const)(
    "maps a %s %s read to a refusal",
    async (method, scenario, code, reason) => {
      const { context } = setup(
        { scenarios: { [method]: scenario } },
        inCompany,
      );

      const outcome = await call("roles_list_open", context, none);

      expect(outcome.result).toEqual({ code, reason, status: "refused" });
    },
  );

  it("turns a port that throws into tool_failed without its message", async () => {
    const { context } = setup(
      {
        scenarios: { loadCompanyRoles: "throws" },
        thrownMessage: syntheticPersonalData.messageBody,
      },
      inCompany,
    );

    const outcome = await call("roles_list_open", context, none);

    expect(outcome.result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
    expect(JSON.stringify(outcome)).not.toContain(
      syntheticPersonalData.messageBody,
    );
  });
});

describe("roles_create_draft", () => {
  const jobUrl = "https://jobs.example.test/payments-engineer";
  const jobText = "Own payments reliability for a growing platform.";
  const urlDraft = {
    jobDescription: { kind: "url", url: jobUrl },
    title: "Payments Engineer",
  };
  const intakeSequence = [
    "preflightDraftRole",
    "createDraftRole",
    "loadRoleIdentity",
    "loadAgentConversationHead",
    "setAgentConversationFocus",
  ];

  function draftSetup(
    options: AgentToolFakeOptions = {},
    pages: Readonly<Record<string, AgentToolFakeJobDescriptionPage>> = {
      [jobUrl]: { text: jobText },
    },
  ) {
    const ports = new FakeAgentToolPorts({
      conversation: { companyId: ids.companyA },
      ...options,
    });
    const resolver = new FakeJobDescriptionResolver(pages, ports);
    return {
      context: agentToolContext({
        jobDescriptions: resolver,
        ports,
        scope: inCompany,
      }),
      ports,
      resolver,
    };
  }

  it("creates a draft Role from pasted text and focuses it", async () => {
    const { context, ports, resolver } = draftSetup();

    const outcome = await call("roles_create_draft", context, pastedDraft);

    const roleId = ports.draftCreations[0]?.roleId ?? "";
    expect(ports.calls).toEqual(intakeSequence);
    expect(resolver.calls).toEqual([]);
    expect(ports.draftCreations).toEqual([
      {
        companyId: ids.companyA,
        idempotencyKey: ids.toolCallId,
        jobDescription: {
          kind: "pasted_text",
          text: pastedDraft.jobDescription.text,
        },
        roleId,
        title: "Payments Engineer",
        weeklyApprovalTarget: 3,
      },
    ]);
    expect(outcome.result).toEqual({
      data: {
        company: {
          companyId: ids.companyA,
          name: "Northwind Synthetic",
          slug: "northwind-synthetic",
        },
        focus: { companyId: ids.companyA, roleId },
        focusMoved: true,
        jobDescription: {
          sourceKind: "pasted_text",
          versionId: expect.any(String) as string,
        },
        roleId,
        status: "draft",
        title: "Payments Engineer",
      },
      replayed: false,
      status: "ok",
    });
    expect(ports.focusWrites).toEqual([
      { companyId: ids.companyA, roleId, source: "agent" },
    ]);
    expect(outcome.focus).toEqual({ companyId: ids.companyA, roleId });
    expect(outcome.model).toMatchObject({
      focusMoved: true,
      jobDescriptionSourceKind: "pasted_text",
      roleId,
      status: "draft",
      title: "Payments Engineer",
    });
  });

  it("reads a link between the preflight and the create, and stores what it read", async () => {
    const { context, ports, resolver } = draftSetup();

    const outcome = await call("roles_create_draft", context, urlDraft);

    expect(outcome.result.status).toBe("ok");
    expect(resolver.calls).toHaveLength(1);
    expect(resolver.calls[0]).toMatchObject({
      portCallsBefore: ["preflightDraftRole"],
      sourceUrl: jobUrl,
    });
    expect(ports.calls).toEqual(intakeSequence);
    expect(ports.draftCreations[0]?.jobDescription).toMatchObject({
      extractedText: jobText,
      kind: "url",
      sourceUrl: jobUrl,
    });
    expect(outcome.result).toMatchObject({
      data: { jobDescription: { sourceKind: "url" } },
    });
  });

  it.each([
    "invalid_url",
    "blocked_destination",
    "redirect_limit",
    "http_status",
    "too_large",
    "unsupported_mime",
    "login_required",
    "empty",
    "extraction_failed",
  ] as const)(
    "refuses a link that fails with %s and writes nothing",
    async (error) => {
      const { context, ports } = draftSetup({}, { [jobUrl]: { error } });

      const outcome = await call("roles_create_draft", context, urlDraft);

      expect(outcome.result).toEqual({
        code: "invalid_input",
        reason: error,
        status: "refused",
      });
      expect(outcome.focus).toBeNull();
      expect(ports.calls).toEqual(["preflightDraftRole"]);
      expect(ports.draftCreations).toEqual([]);
      expect(ports.focusWrites).toEqual([]);
      expect(ports.conversation.roleId).toBeNull();
    },
  );

  it("answers a link that times out as unavailable and retryable", async () => {
    const { context, ports } = draftSetup(
      {},
      { [jobUrl]: { error: "timeout" } },
    );

    const outcome = await call("roles_create_draft", context, urlDraft);

    expect(outcome.result).toEqual({
      reason: "timeout",
      retryable: true,
      status: "unavailable",
    });
    expect(outcome.model).toEqual({
      reason: "timeout",
      retryable: true,
      status: "unavailable",
    });
    expect(ports.draftCreations).toEqual([]);
    expect(ports.focusWrites).toEqual([]);
  });

  it("refuses a link whose resolver fails outright instead of guessing a Role", async () => {
    const { context, ports } = draftSetup({}, { [jobUrl]: "throws" });

    const outcome = await call("roles_create_draft", context, urlDraft);

    expect(outcome.result).toMatchObject({
      code: "invalid_input",
      reason: "extraction_failed",
      status: "refused",
    });
    expect(ports.draftCreations).toEqual([]);
  });

  it("replays one call id as the same Role, with no second Role and the focus kept", async () => {
    const { context, ports, resolver } = draftSetup();

    const first = await call("roles_create_draft", context, urlDraft);
    const second = await call("roles_create_draft", context, urlDraft);

    expect(ports.draftCreations).toHaveLength(1);
    expect(resolver.calls).toHaveLength(1);
    expect(first.result).toMatchObject({ replayed: false, status: "ok" });
    expect(second.result).toMatchObject({
      data: { focusMoved: true, roleId: ports.draftCreations[0]?.roleId },
      replayed: true,
      status: "ok",
    });
    expect(ports.focusWrites).toHaveLength(1);
  });

  it("reports the focus the Member kept when the conversation changed first", async () => {
    const { context, ports } = draftSetup({
      scenarios: { setAgentConversationFocus: "conflict" },
    });

    const outcome = await call("roles_create_draft", context, pastedDraft);

    const roleId = ports.draftCreations[0]?.roleId ?? "";
    expect(outcome.result).toMatchObject({
      data: {
        focus: { companyId: ids.companyA, roleId: null },
        focusMoved: false,
        roleId,
      },
      status: "ok",
    });
    expect(outcome.focus).toEqual({ companyId: ids.companyA, roleId: null });
    expect(ports.focusWrites).toEqual([]);
  });

  it("keeps the new Role visible when the conversation cannot be read afterwards", async () => {
    const { context, ports } = draftSetup({
      scenarios: { loadAgentConversationHead: "not_found" },
    });

    const outcome = await call("roles_create_draft", context, pastedDraft);

    expect(outcome.result).toMatchObject({
      data: { focus: inCompany, focusMoved: false },
      status: "ok",
    });
    expect(ports.draftCreations).toHaveLength(1);
    expect(ports.focusWrites).toEqual([]);
  });

  it.each([
    ["company_inactive", "state_conflict", "role_intake_company_inactive"],
    ["actor_forbidden", "actor_forbidden", "role_intake_forbidden"],
    ["not_found", "not_found", "role_intake_company_not_found"],
    [
      "idempotency_conflict",
      "idempotency_conflict",
      "role_intake_idempotency_conflict",
    ],
    ["invalid_request", "invalid_input", "role_intake_invalid_request"],
  ] as const)(
    "maps a %s preflight to a refusal and writes nothing",
    async (scenario, code, reason) => {
      const { context, ports, resolver } = draftSetup({
        scenarios: { preflightDraftRole: scenario },
      });

      const outcome = await call("roles_create_draft", context, urlDraft);

      expect(outcome.result).toEqual({ code, reason, status: "refused" });
      expect(outcome.focus).toBeNull();
      expect(ports.calls).toEqual(["preflightDraftRole"]);
      expect(resolver.calls).toEqual([]);
    },
  );

  it("maps a refusal from the create door after a link was read", async () => {
    const { context, ports } = draftSetup({
      scenarios: { createDraftRole: "company_inactive" },
    });

    const outcome = await call("roles_create_draft", context, urlDraft);

    expect(outcome.result).toEqual({
      code: "state_conflict",
      reason: "role_intake_company_inactive",
      status: "refused",
    });
    expect(ports.calls).toEqual(["preflightDraftRole", "createDraftRole"]);
    expect(ports.focusWrites).toEqual([]);
  });

  it.each([
    ["a blank title", { ...pastedDraft, title: "   " }, "invalid_input"],
    [
      "a title that is too long",
      { ...pastedDraft, title: "T".repeat(201) },
      "invalid_input",
    ],
    [
      "blank pasted text",
      { ...pastedDraft, jobDescription: { kind: "pasted_text", text: " \n " } },
      "invalid_input",
    ],
    [
      "pasted text that is too long",
      {
        ...pastedDraft,
        jobDescription: { kind: "pasted_text", text: "x".repeat(8_001) },
      },
      "invalid_input",
    ],
    [
      "pasted text that is short in characters but too large in bytes",
      {
        ...pastedDraft,
        jobDescription: { kind: "pasted_text", text: "字".repeat(7_000) },
      },
      "job_description_too_long",
    ],
    [
      "a blank link",
      { ...urlDraft, jobDescription: { kind: "url", url: "  " } },
      "invalid_input",
    ],
    [
      "a link that is not https",
      {
        ...urlDraft,
        jobDescription: { kind: "url", url: "http://jobs.example.test/a" },
      },
      "invalid_role_job_description_url",
    ],
    [
      "a link with no description kind",
      { ...urlDraft, jobDescription: { kind: "file", url: jobUrl } },
      "invalid_input",
    ],
  ] as const)(
    "refuses %s before any port is called",
    async (_label, input, reason) => {
      const { context, ports, resolver } = draftSetup();

      const outcome = await call("roles_create_draft", context, input);

      expect(outcome.result).toEqual({
        code: "invalid_input",
        reason,
        status: "refused",
      });
      expect(ports.calls).toEqual([]);
      expect(resolver.calls).toEqual([]);
    },
  );

  it("refuses with no Company in focus before any port is called", async () => {
    const ports = new FakeAgentToolPorts();
    const context = agentToolContext({ ports });

    const outcome = await call("roles_create_draft", context, pastedDraft);

    expect(outcome.result).toEqual({
      code: "scope_mismatch",
      reason: "company_focus_required",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  it("turns a port that throws into tool_failed without its message", async () => {
    for (const method of [
      "preflightDraftRole",
      "createDraftRole",
      "loadRoleIdentity",
      "loadAgentConversationHead",
      "setAgentConversationFocus",
    ] as const) {
      const { context } = draftSetup({
        scenarios: { [method]: "throws" },
        thrownMessage: syntheticPersonalData.messageBody,
      });

      const outcome = await call("roles_create_draft", context, pastedDraft);

      expect(outcome.result, method).toEqual({
        reason: "tool_failed",
        retryable: false,
        status: "unavailable",
      });
      expect(outcome.focus).toBeNull();
      expect(JSON.stringify(outcome), method).not.toContain(
        syntheticPersonalData.messageBody,
      );
    }
  });

  it("carries no job description text or personal data in the result or the model output", async () => {
    const secret = `Contact ${syntheticPersonalData.emailAddress} or ${syntheticPersonalData.phoneNumber}. ${syntheticPersonalData.messageBody}`;
    for (const [input, pages] of [
      [
        {
          jobDescription: { kind: "pasted_text", text: secret },
          title: "Payments Engineer",
        },
        {},
      ],
      [urlDraft, { [jobUrl]: { text: secret } }],
    ] as const) {
      const { context } = draftSetup({}, pages);

      const outcome = await call("roles_create_draft", context, input);

      expect(outcome.result.status).toBe("ok");
      const serialized = JSON.stringify(outcome);
      for (const value of syntheticPersonalDataValues) {
        expect(serialized).not.toContain(value);
      }
      expect(serialized).not.toContain("Contact");
      expect(findPersonalDataMatches(JSON.stringify(outcome.model))).toEqual(
        [],
      );
      expect(JSON.stringify(outcome.model).length).toBeLessThan(4096);
    }
  });

  it("cuts a long Role title and Company name for the model and keeps them whole for the card", async () => {
    const longName = `${"Northwind ".repeat(12)}Synthetic`;
    const longTitle = `${"Payments ".repeat(20)}Engineer`;
    const { context } = draftSetup({
      companies: [
        {
          companyId: ids.companyA,
          logoVersion: null,
          name: longName,
          primaryDomain: null,
          slug: "northwind-synthetic",
        },
      ],
    });

    const outcome = await call("roles_create_draft", context, {
      ...pastedDraft,
      title: longTitle,
    });

    expect(outcome.result).toMatchObject({
      data: { company: { name: longName }, title: longTitle },
    });
    expect(outcome.model).toMatchObject({
      company: { name: expect.stringMatching(/…$/u) },
      title: expect.stringMatching(/…$/u),
    });
  });
});
