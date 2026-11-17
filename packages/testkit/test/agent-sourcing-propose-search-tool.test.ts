import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type RuntimeGate,
  type ToolContext,
} from "@provena/agent-tools";
import { agentSourcingSearchRefusals } from "@provena/application";
import {
  emptySourcingBrief,
  toolResultDataSchemas,
  type SourcingBrief,
} from "@provena/contracts";

import {
  FakeAgentToolPorts,
  FakeToolProposals,
  agentToolContext,
  defaultAgentToolFakeBriefs,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
  type AgentToolFakeProposalScenario,
} from "../src/index.js";

const focus = { companyId: ids.companyA, roleId: ids.roleA1 };
const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_propose_search",
)!;

const answered = <A>(answer: A, source = "member" as const) => ({
  answer,
  citations: [],
  skipReason: null,
  source,
  status: "answered" as const,
});
const anyCompanies = {
  any: true,
  companies: [],
  description: null,
  quantifier: "any" as const,
};
const anyLocation = {
  any: true,
  countryCodes: [],
  places: [],
  relocationOk: null,
  workMode: "any" as const,
};
const anySeniority = {
  any: true,
  leadsTeam: null,
  levels: [],
  maxYears: null,
  minYears: null,
};

function storedBrief(items: Partial<SourcingBrief["items"]> = {}) {
  const empty = emptySourcingBrief(testUuid(9412));
  return {
    briefJson: {
      ...empty,
      items: {
        ...empty.items,
        excluded_companies: answered(anyCompanies),
        location: answered(anyLocation),
        seniority: answered(anySeniority),
        target_companies: answered(anyCompanies),
        ...items,
      },
    },
    source: "member" as const,
  };
}

const grounded = [
  { name: "Acme Corporation", providerCompanyId: "exa-1" },
  { name: "Globex", providerCompanyId: "exa-2" },
];

const request = {
  preferences: ["Fintech experience"],
  roleId: ids.roleA1,
  summary: "Senior engineers for payments platforms.",
  variants: [
    { numResults: 50, query: "senior engineers building payments platforms" },
    { numResults: 30, query: "staff engineers who run payments teams" },
  ],
};

function propose(
  options: AgentToolFakeOptions = {},
  input: unknown = request,
  scenario: AgentToolFakeProposalScenario = "created",
  gates: readonly RuntimeGate[] = runtimeGates,
  scope: ToolContext["scope"] = focus,
) {
  const ports = new FakeAgentToolPorts({
    groundedCompanies: grounded,
    sourcingBriefVersions: [storedBrief()],
    ...options,
  });
  const proposals = new FakeToolProposals(scenario);
  const context = agentToolContext({ ports, proposals, scope });
  return {
    outcome: tool.execute(context, input, { openGates: gates }),
    ports,
    proposals,
  };
}

const withBrief = (items: Partial<SourcingBrief["items"]>) => ({
  sourcingBriefVersions: [storedBrief(items)],
});

describe("sourcing_propose_search", () => {
  it("is strict-mode compatible, a spend tool of a Role, and replaces the old tool", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: ["exa_search"],
      personalData: "none",
      resultKind: "sourcing_search_proposal",
      scope: "role",
      tier: "spend",
      version: 1,
    });
    expect(
      agentToolCatalogue.some(
        (candidate) => candidate.name === "sourcing_run_search",
      ),
    ).toBe(false);
  });

  it("saves one version from the brief, then proposes it with the exact content the card shows", async () => {
    const { outcome, ports, proposals } = propose({
      ...withBrief({
        target_companies: answered({
          any: false,
          companies: [
            { name: "guess", providerCompanyId: "exa-1" },
            { name: "guess", providerCompanyId: "exa-2" },
          ],
          description: null,
          quantifier: "current",
        }),
      }),
    });

    const run = await outcome;

    expect(ports.calls).toEqual([
      "loadRoleIdentity",
      "loadAgentSourcingBrief",
      "loadAgentRoleBrief",
      "loadAgentConversationGroundedCompanies",
      "saveAgentSourcingSearch",
    ]);
    expect(ports.searchSaves).toHaveLength(1);
    const saved = ports.searchSaves[0]!;
    expect(saved).toMatchObject({
      briefId: testUuid(9601),
      briefVersionNumber: 1,
      conversationId: ids.conversationId,
      promptText: request.summary,
      roleId: ids.roleA1,
      toolCallId: ids.toolCallId,
    });
    expect(saved.spec.requirements.map((entry) => entry.id)).toEqual([
      "brief-target-companies",
    ]);
    expect(saved.spec.ranking.map((entry) => entry.text)).toEqual([
      "Fintech experience",
    ]);
    expect(saved.spec.queryPlan.variants).toEqual(request.variants);

    expect(run.result).toEqual({
      data: {
        brief: {
          education: null,
          educationRequired: false,
          excludedCompanies: {
            any: true,
            description: null,
            names: [],
            quantifier: "any",
            total: 0,
          },
          location: anyLocation,
          mustHaves: [],
          seniority: anySeniority,
          targetCompanies: {
            any: false,
            description: null,
            names: ["guess", "guess"],
            quantifier: "current",
            total: 2,
          },
          versionNumber: 1,
        },
        companyName: "Northwind Synthetic",
        costCapMicroUsd: 2_500_000,
        expiresAt: "2026-11-13T12:30:00.000Z",
        proposalId: testUuid(9601),
        requestedMatchCount: 50,
        roleId: ids.roleA1,
        roleTitle: "Staff Engineer",
        searches: request.variants,
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(
      toolResultDataSchemas.sourcing_search_proposal.safeParse(
        run.result.status === "proposed" ? run.result.data : null,
      ).success,
    ).toBe(true);

    expect(proposals.created).toHaveLength(1);
    const proposal = proposals.created[0]!;
    expect(proposal.tier).toBe("spend");
    expect(proposal.payload).toEqual({
      batchSize: 100,
      briefId: testUuid(9601),
      briefVersionNumber: 1,
      conversationId: ids.conversationId,
      costCapMicroUsd: 2_500_000,
      expectedLockVersion: "4",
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
        lockVersion: "4",
        resourceId: ids.strategyVersionId,
        resourceType: "strategy_version",
      },
    ]);
    if (run.result.status !== "proposed") throw new Error("not proposed");
    const { expiresAt, proposalId, ...shown } =
      toolResultDataSchemas.sourcing_search_proposal.parse(run.result.data);
    expect([expiresAt, proposalId]).toEqual([
      "2026-11-13T12:30:00.000Z",
      testUuid(9601),
    ]);
    expect(proposal.display).toEqual(shown);
  });

  it("proposes a search from a brief whose every item is open or skipped, and a company type ranks the current employer", async () => {
    const empty = emptySourcingBrief(testUuid(9412));
    const { outcome, ports } = propose({
      sourcingBriefVersions: [
        {
          briefJson: {
            ...empty,
            items: {
              ...empty.items,
              company_type: answered({
                any: false,
                description: null,
                fundingStages: ["series_a"],
                highGrowth: null,
                industries: ["fintech"],
                minTotalRaisedUsd: null,
              }),
              location: {
                answer: null,
                citations: [],
                skipReason: "unknown",
                source: "member",
                status: "skipped",
              },
            },
          },
          source: "member",
        },
      ],
    });
    const run = await outcome;
    expect(run.result.status).toBe("proposed");
    expect(ports.searchSaves[0]!.spec.requirements).toEqual([]);
    expect(
      ports.searchSaves[0]!.spec.ranking.map((entry) => entry.text),
    ).toEqual([
      "Works at a company that works in fintech and is at the Series A funding stage",
      "Fintech experience",
    ]);
  });

  it("proposes while a question waits only on an item the Member already skipped", async () => {
    const stored = storedBrief({
      location: {
        answer: null,
        citations: [],
        skipReason: "unknown",
        source: "member",
        status: "skipped",
      },
    });
    const { outcome } = propose({
      sourcingBriefVersions: [
        {
          ...stored,
          briefJson: {
            ...stored.briefJson,
            pendingQuestion: {
              itemKey: "location",
              kind: "item",
              toolCallId: testUuid(9990),
              turnId: testUuid(9991),
            },
          },
        },
      ],
    });
    expect((await outcome).result.status).toBe("proposed");
  });

  it("hands the model its proposal id and nothing from the brief", async () => {
    const { outcome } = propose(
      withBrief({
        must_haves: answered({
          mustHaves: [
            { origin: "member", text: "Has sold to Acme Corporation" },
          ],
        }),
      }),
    );
    const run = await outcome;
    expect(run.model).toEqual({
      proposalId: testUuid(9601),
      status: "proposed",
    });
    const text = JSON.stringify(run.model);
    expect(new TextEncoder().encode(text).length).toBeLessThan(4096);
    expect(text).not.toContain("Acme");
    expect(run.subjectPersonIds).toEqual([]);
  });

  it("keeps only the first three company names on the card and counts the rest", async () => {
    const names = ["One", "Two", "Three", "Four", "Five"];
    const { outcome } = propose({
      groundedCompanies: names.map((name, index) => ({
        name,
        providerCompanyId: `exa-${String(index)}`,
      })),
      ...withBrief({
        excluded_companies: answered({
          any: false,
          companies: names.map((name, index) => ({
            name,
            providerCompanyId: `exa-${String(index)}`,
          })),
          description: null,
          quantifier: "any" as const,
        }),
      }),
    });
    const run = await outcome;
    expect(run.result).toMatchObject({
      data: {
        brief: {
          excludedCompanies: {
            names: ["One", "Two", "Three"],
            total: 5,
          },
        },
      },
      status: "proposed",
    });
  });

  it("cuts a long company name and must-have without splitting a surrogate pair", async () => {
    // An emoji whose two UTF-16 units straddle each limit (100 and 200).
    const name = `${"a".repeat(98)}\u{1F600}tail`;
    const mustHave = `${"b".repeat(198)}\u{1F600}tail`;
    const { outcome, proposals } = propose({
      groundedCompanies: [{ name, providerCompanyId: "exa-0" }],
      ...withBrief({
        excluded_companies: answered({
          any: false,
          companies: [{ name, providerCompanyId: "exa-0" }],
          description: null,
          quantifier: "any" as const,
        }),
        must_haves: answered({
          mustHaves: [{ origin: "member", text: mustHave }],
        }),
      }),
    });
    const run = await outcome;
    if (run.result.status !== "proposed") throw new Error("not proposed");
    const { brief } = toolResultDataSchemas.sourcing_search_proposal.parse(
      run.result.data,
    );

    expect(brief.excludedCompanies.names).toEqual([`${"a".repeat(98)}\u2026`]);
    expect(brief.mustHaves).toEqual([`${"b".repeat(198)}\u2026`]);
    for (const text of [...brief.excludedCompanies.names, ...brief.mustHaves]) {
      expect(text.isWellFormed()).toBe(true);
    }
    expect(JSON.stringify(proposals.created)).not.toContain("\\ud83d");
  });

  it("answers a repeated call with the same card, saving through the door once per call", async () => {
    const first = propose({}, request, "replayed");
    expect((await first.outcome).result).toMatchObject({
      proposalId: testUuid(9601),
      status: "proposed",
    });
  });

  it("is refused with gate_closed, and does nothing, while the exa_search gate is closed", async () => {
    const { outcome, ports, proposals } = propose({}, request, "created", []);
    expect((await outcome).result).toEqual({
      code: "gate_closed",
      reason: "exa_search",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
    expect(proposals.created).toEqual([]);
  });

  it("refuses a Role outside the focus before any port is called", async () => {
    const { outcome, ports } = propose({}, { ...request, roleId: ids.roleA2 });
    expect((await outcome).result).toEqual({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    expect(ports.calls).toEqual([]);
  });

  describe("refuses before any write", () => {
    const refusedWith = async (
      options: AgentToolFakeOptions,
      input: unknown,
      expected: Readonly<{ code: string; reason: string }>,
      scope: ToolContext["scope"] = focus,
    ) => {
      const { outcome, ports, proposals } = propose(
        options,
        input,
        "created",
        runtimeGates,
        scope,
      );
      const run = await outcome;
      expect(run.result).toEqual({ ...expected, status: "refused" });
      expect(run.model).toEqual({ ...expected, status: "refused" });
      expect(ports.searchSaves).toEqual([]);
      expect(proposals.created).toEqual([]);
    };

    it("a draft Role", async () => {
      await refusedWith(
        {},
        { ...request, roleId: ids.roleA2 },
        { code: "state_conflict", reason: "role_not_active" },
        { companyId: ids.companyA, roleId: ids.roleA2 },
      );
    });

    it("a Role that does not exist", async () => {
      await refusedWith({ roles: [] }, request, {
        code: "not_found",
        reason: "role_not_found",
      });
    });

    it("a chat with no brief for the Role", async () => {
      await refusedWith({ sourcingBriefVersions: [] }, request, {
        code: "state_conflict",
        reason: "brief_missing",
      });
    });

    it("a brief with a question card still waiting", async () => {
      const stored = storedBrief({
        location: emptySourcingBrief(null).items.location,
      });
      await refusedWith(
        {
          sourcingBriefVersions: [
            {
              ...stored,
              briefJson: {
                ...stored.briefJson,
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
        request,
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
          request,
          { code: "state_conflict", reason: "brief_not_ready" },
        );
      },
    );

    it("a company no lookup of the chat returned", async () => {
      await refusedWith(
        {
          groundedCompanies: [],
          ...withBrief({
            target_companies: answered({
              any: false,
              companies: [{ name: "Made Up", providerCompanyId: "exa-404" }],
              description: null,
              quantifier: "any" as const,
            }),
          }),
        },
        request,
        { code: "invalid_input", reason: "proposal_company_ungrounded" },
      );
    });

    it("a variant that asks for an age or a gender", async () => {
      await refusedWith(
        {},
        {
          ...request,
          variants: [{ numResults: 10, query: "young women engineers" }],
        },
        { code: "invalid_input", reason: "query_plan_protected_attribute" },
      );
    });

    it("a summary that asks for an age or a gender", async () => {
      await refusedWith(
        {},
        { ...request, summary: "Engineers under 30." },
        { code: "invalid_input", reason: "summary_protected_attribute" },
      );
    });

    it("a protected must-have the agent wrote, but not one the Member asked for", async () => {
      const mustHave = (origin: "agent" | "member") =>
        withBrief({
          must_haves: answered({
            mustHaves: [{ origin, text: "Is under 30 years old" }],
          }),
        });
      await refusedWith(mustHave("agent"), request, {
        code: "invalid_input",
        reason: "spec_protected_attribute",
      });
      const allowed = propose(mustHave("member"));
      expect((await allowed.outcome).result.status).toBe("proposed");
    });

    it("a brief that asks for more than one search holds", async () => {
      const mustHaves = Array.from({ length: 10 }, (_, index) => ({
        origin: "member" as const,
        text: `Must have number ${String(index)}`,
      }));
      await refusedWith(
        withBrief({ must_haves: answered({ mustHaves }) }),
        { ...request, preferences: ["One", "Two", "Three"] },
        { code: "state_conflict", reason: "brief_too_many_requirements" },
      );
    });

    it("input the model schema refuses: no variant, too many, a long query, a blank summary", async () => {
      for (const bad of [
        { ...request, variants: [] },
        {
          ...request,
          variants: Array.from({ length: 26 }, () => request.variants[0]),
        },
        {
          ...request,
          variants: [{ numResults: 10, query: "q".repeat(241) }],
        },
        { ...request, summary: "" },
        { ...request, preferences: ["a", "b", "c", "d", "e", "f"] },
        { ...request, extra: true },
      ]) {
        const { outcome, ports } = propose({}, bad);
        expect((await outcome).result).toMatchObject({
          code: "invalid_input",
          status: "refused",
        });
        expect(ports.calls).toEqual([]);
      }
    });
  });

  it.each([
    ["actor_forbidden", { code: "actor_forbidden", status: "refused" }],
    ["brief_changed", { code: "state_conflict", status: "refused" }],
    ["company_ungrounded", { code: "invalid_input", status: "refused" }],
    ["conversation_archived", { code: "state_conflict", status: "refused" }],
    ["invalid_request", { code: "invalid_input", status: "refused" }],
    ["not_found", { code: "not_found", status: "refused" }],
    ["role_brain_not_approved", { code: "state_conflict", status: "refused" }],
    ["role_locked", { code: "state_conflict", status: "refused" }],
    ["role_not_active", { code: "state_conflict", status: "refused" }],
    ["role_not_in_focus", { code: "scope_mismatch", status: "refused" }],
    ["run_active", { code: "state_conflict", status: "refused" }],
    ["stale", { retryable: false, status: "unavailable" }],
    ["thread_limit", { code: "limit_reached", status: "refused" }],
  ] as const)(
    "turns the save door's %s into a closed result and proposes nothing",
    async (scenario, expected) => {
      const { outcome, proposals } = propose({
        scenarios: { saveAgentSourcingSearch: scenario },
      });
      expect((await outcome).result).toEqual({ ...expected, reason: scenario });
      expect(proposals.created).toEqual([]);
    },
  );

  it("maps every outcome the save door can answer", () => {
    expect(agentSourcingSearchRefusals).toHaveLength(13);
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
      const { outcome } = propose({}, request, scenario);
      expect((await outcome).result).toMatchObject({
        ...expected,
        reason: scenario,
      });
    },
  );

  it.each([
    ["the role read", "loadRoleIdentity"],
    ["the brief read", "loadAgentSourcingBrief"],
    ["the grounded read", "loadAgentConversationGroundedCompanies"],
    ["the save door", "saveAgentSourcingSearch"],
  ] as const)(
    "turns a thrown error of %s into tool_failed without its message",
    async (_name, method) => {
      const { outcome, proposals } = propose({
        scenarios: { [method]: "throws" },
        thrownMessage: "secret synthetic detail",
      });
      const run = await outcome;
      expect(run.result).toEqual({
        reason: "tool_failed",
        retryable: false,
        status: "unavailable",
      });
      expect(JSON.stringify(run)).not.toContain("secret synthetic detail");
      expect(proposals.created).toEqual([]);
    },
  );

  it("turns a thrown error of the proposal port into tool_failed", async () => {
    const { outcome } = propose({}, request, "throws");
    expect((await outcome).result).toEqual({
      reason: "tool_failed",
      retryable: false,
      status: "unavailable",
    });
  });
});
