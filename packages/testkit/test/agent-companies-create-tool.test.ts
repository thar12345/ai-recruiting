import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolFocus,
} from "@provena/agent-tools";
import { toolResultDataSchemas } from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  testUuid,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "companies_create",
)!;

const request = {
  name: "Warp Synthetic",
  primaryDomain: "warp-synthetic.test",
  trainingUse: "denied",
} as const;

function create(
  input: unknown = request,
  options: Readonly<{
    ports?: AgentToolFakeOptions;
    proposal?: AgentToolFakeProposalScenario;
    scope?: ToolFocus;
  }> = {},
) {
  const ports = new FakeAgentToolPorts(options.ports);
  const proposals = new FakeToolProposals(options.proposal);
  const context = agentToolContext({
    ports,
    proposals,
    ...(options.scope === undefined ? {} : { scope: options.scope }),
  });
  return {
    outcome: tool.execute(context, input, { openGates: [] }),
    ports,
    proposals,
  };
}

describe("companies_create", () => {
  it("is a strict-mode, gate-free hard-to-undo tool that names no person and needs no focus", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "company_create_proposal",
      scope: "none",
      tier: "hard_to_undo",
      version: 1,
    });
  });

  it("proposes the Company once, with the card's content equal to the payload, and writes nothing else", async () => {
    const { outcome, ports, proposals } = create();
    const run = await outcome;

    expect(run.result).toEqual({
      data: {
        expiresAt: "2026-11-13T12:30:00.000Z",
        name: "Warp Synthetic",
        primaryDomain: "warp-synthetic.test",
        proposalId: testUuid(9601),
        trainingUse: "denied",
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    if (run.result.status !== "proposed") throw new Error("not proposed");
    expect(
      toolResultDataSchemas.company_create_proposal.safeParse(run.result.data)
        .success,
    ).toBe(true);
    expect(run.model).toEqual({
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(ports.calls).toEqual(["searchActiveRoleCompanies"]);
    expect(proposals.created).toEqual([
      {
        bindings: [],
        display: {
          name: "Warp Synthetic",
          primaryDomain: "warp-synthetic.test",
          trainingUse: "denied",
        },
        payload: {
          name: "Warp Synthetic",
          primaryDomain: "warp-synthetic.test",
          trainingUse: "denied",
        },
        tier: "hard_to_undo",
      },
    ]);
  });

  it.each([
    [{ companyId: null, roleId: null }],
    [{ companyId: testUuid(9001), roleId: null }],
  ])("proposes with the focus %j", async (scope) => {
    const run = await create(request, { scope }).outcome;
    expect(run.result.status).toBe("proposed");
  });

  it.each([
    ["https://www.warp-synthetic.test/about", "warp-synthetic.test"],
    ["WWW.Warp-Synthetic.test", "warp-synthetic.test"],
    ["warp-synthetic.test", "warp-synthetic.test"],
    ["", null],
    ["   ", null],
  ])("reduces the domain %j to %j", async (primaryDomain, expected) => {
    const { outcome, proposals } = create({ ...request, primaryDomain });
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload).toMatchObject({
      primaryDomain: expected,
    });
  });

  it("proposes a Company with no domain when none is known", async () => {
    const { outcome, proposals } = create({ ...request, primaryDomain: null });
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload).toMatchObject({
      primaryDomain: null,
    });
  });

  it.each(["10.0.0.1", "localhost", "not a domain", "http://", "a@b.test"])(
    "refuses the domain %j without a proposal",
    async (primaryDomain) => {
      const { outcome, proposals } = create({ ...request, primaryDomain });
      expect((await outcome).result).toEqual({
        code: "invalid_input",
        reason: "invalid_role_company_primary_domain",
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    },
  );

  it.each([
    ["", "role_company_name_required"],
    ["   ", "role_company_name_required"],
    ["Bad\u0000Name", "invalid_role_company_name"],
  ])("refuses the name %j without a proposal", async (name, reason) => {
    const { outcome, proposals } = create({ ...request, name });
    expect((await outcome).result).toEqual({
      code: "invalid_input",
      reason,
      status: "refused",
    });
    expect(proposals.created).toEqual([]);
  });

  it.each([
    { ...request, trainingUse: "unknown" },
    { ...request, trainingUse: undefined },
    { ...request, extra: 1 },
    { name: request.name, trainingUse: request.trainingUse },
    { ...request, name: "n".repeat(201) },
  ])("refuses an input the schema does not allow: %j", async (input) => {
    const { outcome, proposals } = create(input);
    expect((await outcome).result).toMatchObject({
      code: "invalid_input",
      status: "refused",
    });
    expect(proposals.created).toEqual([]);
  });

  it.each([
    "Northwind Synthetic",
    "  northwind   SYNTHETIC ",
    "NORTHWIND SYNTHETIC",
  ])(
    "refuses a name an active Company already has, as %j, before any proposal",
    async (name) => {
      const { outcome, proposals } = create({ ...request, name });
      expect((await outcome).result).toEqual({
        code: "state_conflict",
        reason: "company_already_exists",
        status: "refused",
      });
      expect(proposals.created).toEqual([]);
    },
  );

  it("proposes a name that only contains an existing Company's name", async () => {
    const { outcome } = create({ ...request, name: "Northwind" });
    expect((await outcome).result.status).toBe("proposed");
  });

  it("refuses an inactive Member at the Company search", async () => {
    const { outcome, proposals } = create(request, {
      ports: { scenarios: { searchActiveRoleCompanies: "actor_forbidden" } },
    });
    expect((await outcome).result).toEqual({
      code: "actor_forbidden",
      reason: "roles_dashboard_forbidden",
      status: "refused",
    });
    expect(proposals.created).toEqual([]);
  });

  it.each([
    ["actor_forbidden", "refused", "actor_forbidden"],
    ["idempotency_conflict", "refused", "idempotency_conflict"],
    ["invalid_request", "refused", "invalid_input"],
    ["not_found", "refused", "not_found"],
  ] as const)(
    "maps the proposal door's %s to a refusal",
    async (proposal, status, code) => {
      const { outcome } = create(request, { proposal });
      expect((await outcome).result).toMatchObject({ code, status });
    },
  );

  it("reports a turn that is no longer running as unavailable", async () => {
    const { outcome } = create(request, { proposal: "stale" });
    expect((await outcome).result).toMatchObject({
      retryable: false,
      status: "unavailable",
    });
  });

  it("replays the same proposal for the same call", async () => {
    const { outcome } = create(request, { proposal: "replayed" });
    expect((await outcome).result).toMatchObject({
      proposalId: testUuid(9601),
      status: "proposed",
    });
  });

  it("reports a port that throws as an unavailable tool, never a proposal", async () => {
    const { outcome, proposals } = create(request, { proposal: "throws" });
    expect((await outcome).result.status).toBe("unavailable");
    expect(proposals.created).toHaveLength(1);
  });
});
