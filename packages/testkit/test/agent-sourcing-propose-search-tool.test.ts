import { describe, expect, it, vi } from "vitest";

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
  sourcingSearchProposalDataSchema,
  type SourcingBrief,
  type SourcingCompensationPolicy,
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

const answered = <A>(
  answer: A,
  source: "company_brain" | "member" | "role_brain" = "member",
) => ({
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
  compensationOverride: null,
  preferences: ["Fintech experience"],
  prompt: [
    { source: "member", text: "Senior engineers for payments platforms." },
  ],
  roleId: ids.roleA1,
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
  memberMessage: string | null = null,
  rememberedPolicy?: SourcingCompensationPolicy,
) {
  const ports = new FakeAgentToolPorts({
    groundedCompanies: grounded,
    sourcingBriefVersions: [storedBrief()],
    ...options,
  });
  if (rememberedPolicy !== undefined)
    vi.spyOn(ports, "loadSourcingCompensationPolicy").mockResolvedValue({
      outcome: "loaded",
      policy: rememberedPolicy,
    });
  const proposals = new FakeToolProposals(scenario);
  const context = agentToolContext({ ports, proposals, scope, memberMessage });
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
  it("uses the member clarification already saved on this role brief", async () => {
    const { outcome, proposals } = propose(
      withBrief({
        compensation: answered({
          currency: "CAD",
          min: 200000,
          max: 250000,
          note: "annual total compensation",
        }),
      }),
    );
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload.compensationPolicy).toMatchObject({
      source: "role_clarification",
      budgets: [{ basis: "total", currency: "CAD", min: 200000, max: 250000 }],
    });
  });

  it("uses the remembered clarification on a fresh search and rejects another role version", async () => {
    const remembered: SourcingCompensationPolicy = {
      source: "role_clarification",
      roleBrainVersionId: testUuid(9412),
      budgets: [
        {
          basis: "total",
          currency: "CAD",
          period: "annual",
          min: 200000,
          max: 250000,
        },
      ],
    };
    const fresh = propose(
      {},
      request,
      "created",
      runtimeGates,
      focus,
      null,
      remembered,
    );
    expect((await fresh.outcome).result.status).toBe("proposed");
    expect(fresh.proposals.created[0]?.payload.compensationPolicy).toEqual(
      remembered,
    );
    const stale = propose({}, request, "created", runtimeGates, focus, null, {
      ...remembered,
      roleBrainVersionId: testUuid(9413),
    });
    expect((await stale.outcome).result.status).toBe("proposed");
    expect(
      stale.proposals.created[0]?.payload.compensationPolicy,
    ).toMatchObject({ source: "unresolved", budgets: [] });
  });

  it("automatically proposes a clear annual role budget", async () => {
    const { outcome, proposals } = propose({
      briefs: [
        {
          ...defaultAgentToolFakeBriefs[0]!,
          roleBrainItems: [
            { section: "salary_band", text: "CAD 200–250k annual total comp" },
          ],
        },
      ],
    });
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload.compensationPolicy).toEqual({
      budgets: [
        {
          basis: "total",
          currency: "CAD",
          period: "annual",
          min: 200000,
          max: 250000,
        },
      ],
      source: "role_brain",
      roleBrainVersionId: testUuid(9412),
    });
  });

  it("confirms a base-only override separately from the role default", async () => {
    const { outcome, ports, proposals } = propose(
      {},
      {
        ...request,
        compensationOverride: {
          baseMax: 190000,
          totalMax: null,
          currency: "CAD",
          memberWords: "CAD 190k base instead",
        },
      },
      "created",
      runtimeGates,
      focus,
      "For this search use CAD 190k base instead",
    );
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload.compensationPolicy).toEqual({
      budgets: [
        {
          basis: "base",
          currency: "CAD",
          period: "annual",
          min: null,
          max: 190000,
        },
      ],
      source: "search_override",
      roleBrainVersionId: testUuid(9412),
    });
    expect(ports.calls).not.toContain("saveAgentSourcingBrief");
  });

  it("requires the Member's own words for an override", async () => {
    const { outcome, proposals } = propose(
      {},
      {
        ...request,
        compensationOverride: {
          baseMax: null,
          totalMax: null,
          currency: null,
          memberWords: "Show everyone",
        },
      },
    );
    expect((await outcome).result).toMatchObject({
      status: "refused",
      reason: "member_words_required",
    });
    expect(proposals.created).toEqual([]);
  });

  it("records an explicit show-everyone request in the confirmed proposal", async () => {
    const { outcome, proposals } = propose(
      {},
      {
        ...request,
        compensationOverride: {
          baseMax: null,
          totalMax: null,
          currency: null,
          memberWords: "Show everyone",
        },
      },
      "created",
      runtimeGates,
      focus,
      "Show everyone for this search",
    );
    expect((await outcome).result.status).toBe("proposed");
    expect(proposals.created[0]?.payload.compensationPolicy).toMatchObject({
      budgets: [],
      source: "disabled",
    });
  });

  it("is strict-mode compatible, a spend tool of a Role, and replaces the old tool", () => {
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    expect(tool).toMatchObject({
      gates: ["exa_search"],
      personalData: "none",
      resultKind: "sourcing_search_proposal",
      scope: "role",
      tier: "spend",
      version: 3,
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
      "loadSourcingCompensationPolicy",
      "loadAgentConversationGroundedCompanies",
      "saveAgentSourcingSearch",
    ]);
    expect(ports.searchSaves).toHaveLength(1);
    const saved = ports.searchSaves[0]!;
    expect(saved).toMatchObject({
      briefId: testUuid(9601),
      briefVersionNumber: 1,
      conversationId: ids.conversationId,
      promptText: "Senior engineers for payments platforms.",
      roleId: ids.roleA1,
      toolCallId: ids.toolCallId,
    });
    expect(saved.spec.requirements.map((entry) => entry.id)).toEqual([
      "brief-target-companies",
    ]);
    expect(saved.spec.ranking.map((entry) => entry.text)).toEqual([
      "Fintech experience",
    ]);
    // Code scopes each web search to the brief's target companies, by the
    // lookup's names.
    expect(saved.spec.queryPlan.variants).toEqual(
      request.variants.map((variant) => ({
        ...variant,
        query: `${variant.query}, currently at Acme Corporation or Globex.`,
      })),
    );

    expect(run.result).toEqual({
      data: {
        compensationPolicy: {
          budgets: [],
          source: "unresolved",
          roleBrainVersionId: testUuid(9412),
        },
        companyName: "Northwind Synthetic",
        costCapMicroUsd: 2_500_000,
        expiresAt: "2026-11-13T12:30:00.000Z",
        proposalId: testUuid(9601),
        prompt: {
          additions: [],
          promptText: "Senior engineers for payments platforms.",
        },
        requestedMatchCount: 50,
        roleId: ids.roleA1,
        roleTitle: "Staff Engineer",
      },
      proposalId: testUuid(9601),
      status: "proposed",
    });
    expect(
      sourcingSearchProposalDataSchema.safeParse(
        run.result.status === "proposed" ? run.result.data : null,
      ).success,
    ).toBe(true);

    expect(proposals.created).toHaveLength(1);
    const proposal = proposals.created[0]!;
    expect(proposal.tier).toBe("spend");
    expect(proposal.payload).toEqual({
      compensationPolicy: {
        budgets: [],
        source: "unresolved",
        roleBrainVersionId: testUuid(9412),
      },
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
      sourcingSearchProposalDataSchema.parse(run.result.data);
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

  it("shows the prompt with the parts the agent added or the Role Brain supplied, and no search lines", async () => {
    const { outcome, ports } = propose(
      withBrief({
        must_haves: answered(
          { mustHaves: [{ origin: "role_brain", text: "Owns a service" }] },
          "role_brain",
        ),
      }),
      {
        ...request,
        prompt: [
          { source: "member", text: "Senior engineers " },
          { source: "inferred", text: "based in the US" },
          { source: "member", text: ", " },
          { source: "role_brain", text: "who own a production service" },
          { source: "member", text: "." },
        ],
      },
    );
    const run = await outcome;
    expect(ports.searchSaves).toHaveLength(1);
    if (run.result.status !== "proposed") throw new Error("not proposed");
    const shown = sourcingSearchProposalDataSchema.parse(run.result.data);
    const text = shown.prompt.promptText;
    expect(text).toBe(
      "Senior engineers based in the US, who own a production service.",
    );
    expect(
      shown.prompt.additions.map((addition) => ({
        source: addition.source,
        text: text.slice(addition.start, addition.end),
      })),
    ).toEqual([
      { source: "inferred", text: "based in the US" },
      { source: "role_brain", text: "who own a production service" },
    ]);
    expect(Object.keys(shown).sort()).toEqual([
      "companyName",
      "compensationPolicy",
      "costCapMicroUsd",
      "expiresAt",
      "prompt",
      "proposalId",
      "requestedMatchCount",
      "roleId",
      "roleTitle",
    ]);
  });

  it("saves the joined prompt, merges neighbours of one source and trims each range", async () => {
    const { outcome, ports } = propose(
      {},
      {
        ...request,
        prompt: [
          { source: "member", text: "  Engineers " },
          { source: "inferred", text: " in " },
          { source: "inferred", text: "payments " },
          { source: "member", text: "at scale" },
        ],
      },
    );
    const run = await outcome;
    expect(ports.searchSaves[0]!.promptText).toBe(
      "Engineers  in payments at scale",
    );
    if (run.result.status !== "proposed") throw new Error("not proposed");
    const shown = sourcingSearchProposalDataSchema.parse(run.result.data);
    expect(shown.prompt.additions).toEqual([
      { end: 22, source: "inferred", start: 11 },
    ]);
    expect(shown.prompt.promptText.slice(11, 22)).toBe("in payments");
  });

  it("marks nothing when the Member's own words are the whole prompt", async () => {
    const { outcome } = propose();
    const run = await outcome;
    if (run.result.status !== "proposed") throw new Error("not proposed");
    expect(run.result.data).toMatchObject({ prompt: { additions: [] } });
  });

  it("screens the joined prompt, so protected wording split across segments is refused", async () => {
    for (const prompt of [
      [{ source: "inferred", text: "Engineers under 30." }],
      [
        { source: "member", text: "Engineers under " },
        { source: "inferred", text: "30" },
      ],
    ]) {
      const { outcome, ports, proposals } = propose({}, { ...request, prompt });
      expect((await outcome).result).toEqual({
        code: "invalid_input",
        reason: "summary_protected_attribute",
        status: "refused",
      });
      expect(ports.searchSaves).toEqual([]);
      expect(proposals.created).toEqual([]);
    }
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

    it("a prompt of only whitespace", async () => {
      await refusedWith(
        {},
        { ...request, prompt: [{ source: "member", text: "   " }] },
        { code: "invalid_input", reason: "prompt_blank" },
      );
    });

    it("a prompt longer than 1,500 characters once its segments are joined", async () => {
      await refusedWith(
        {},
        {
          ...request,
          prompt: [
            { source: "member", text: "a".repeat(1_000) },
            { source: "inferred", text: "b".repeat(501) },
          ],
        },
        { code: "invalid_input", reason: "prompt_too_long" },
      );
    });

    it("a Role Brain mark when the brief holds no Role Brain answer", async () => {
      await refusedWith(
        {},
        {
          ...request,
          prompt: [
            { source: "member", text: "Engineers " },
            { source: "role_brain", text: "who own a service" },
          ],
        },
        { code: "invalid_input", reason: "prompt_role_brain_ungrounded" },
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

    it("input the model schema refuses: no variant, too many, a long query, a bad prompt", async () => {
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
        { ...request, prompt: [] },
        { ...request, prompt: [{ source: "member", text: "" }] },
        { ...request, prompt: [{ source: "agent", text: "Engineers" }] },
        { ...request, prompt: [{ source: "member", text: "a".repeat(1_501) }] },
        {
          ...request,
          prompt: Array.from({ length: 51 }, () => ({
            source: "member",
            text: "a",
          })),
        },
        { ...request, summary: "Engineers" },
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
