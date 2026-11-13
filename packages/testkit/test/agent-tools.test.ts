import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  type JsonValue,
  type ToolContext,
  type ToolRun,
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
} from "../src/index.js";

function call(
  name: string,
  context: ToolContext,
  input: unknown,
): Promise<ToolRun> {
  const tool = agentToolCatalogue.find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`Unknown tool ${name}.`);
  return tool.execute(context, input, { openGates: [] });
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

describe("agent read tool results against the contract schemas", () => {
  const okCalls: readonly (readonly [string, unknown])[] = [
    ["whoami", none],
    ["companies_search", search],
    ["companies_get", forCompany(ids.companyA)],
    ["roles_list", rolesIn(null)],
    ["roles_list", rolesIn(ids.companyA)],
    ["roles_list", rolesIn(ids.companyA, "draft")],
    ["roles_get", forRole(ids.roleA1)],
    ["roles_get", forRole(ids.roleA2)],
  ];

  it.each(okCalls)("parses the %s data it returns", async (name, input) => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === name,
    );
    const { context } = setup();

    const outcome = await call(name, context, input);

    expect(outcome.result.status).toBe("ok");
    expect(tool).toBeDefined();
    if (tool === undefined || outcome.result.status !== "ok") return;
    expect(
      toolResultDataSchemas[tool.resultKind].safeParse(outcome.result.data)
        .success,
    ).toBe(true);
  });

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
