import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  modelOutputByteLimit,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolContext,
  type ToolRun,
} from "@provena/agent-tools";
import {
  emptySourcingBrief,
  sourcingBriefQuestionSchema,
  toolResultDataSchemas,
  type SourcingBrief,
} from "@provena/contracts";

import {
  FakeAgentToolPorts,
  agentToolContext,
  defaultAgentToolFakeBriefs,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
} from "../src/index.js";

const inRole = { companyId: ids.companyA, roleId: ids.roleA1 };

function call(name: string, context: ToolContext, input: unknown) {
  const tool = agentToolCatalogue.find((candidate) => candidate.name === name);
  if (tool === undefined) throw new Error(`Unknown tool ${name}.`);
  return tool.execute(context, input, { openGates: runtimeGates });
}

function setup(
  options: AgentToolFakeOptions = {},
  memberMessage: string | null = "Here is what I want for this search.",
) {
  const ports = new FakeAgentToolPorts(options);
  return {
    context: agentToolContext({ memberMessage, ports, scope: inRole }),
    ports,
  };
}

const emptyAnswer = Object.freeze({
  any: null,
  companies: null,
  countryCodes: null,
  currency: null,
  degreeLevels: null,
  description: null,
  fields: null,
  fundingStages: null,
  highGrowth: null,
  industries: null,
  leadsTeam: null,
  levels: null,
  max: null,
  maxYears: null,
  min: null,
  minTotalRaisedUsd: null,
  minYears: null,
  mustHaves: null,
  note: null,
  places: null,
  quantifier: null,
  relocationOk: null,
  schools: null,
  workMode: null,
});

type Overrides = Readonly<Record<string, unknown>>;

function change(
  item: string,
  status: "answered" | "open" | "skipped" | "unknown",
  answer: Overrides | null,
  extra: Overrides = {},
) {
  return {
    answer: answer === null ? null : { ...emptyAnswer, ...answer },
    educationRequiredBy: null,
    item,
    origin: "member",
    roleBrainCitations: null,
    roleBrainOrdinal: null,
    status,
    ...extra,
  };
}

const update = (changes: readonly unknown[], expectedVersion = 0) => ({
  changes,
  expectedVersion,
  roleId: ids.roleA1,
});

const anyAnswer = { any: true };

function stored(
  items: Partial<SourcingBrief["items"]>,
  source: "agent" | "member" = "member",
) {
  const empty = emptySourcingBrief(testUuid(9412));
  return {
    briefJson: { ...empty, items: { ...empty.items, ...items } },
    source,
  };
}

const answered = <A>(answer: A, source = "member" as const) => ({
  answer,
  citations: [],
  skipReason: null,
  source,
  status: "answered" as const,
});

const groundedAcme = [
  { name: "Acme Corporation", providerCompanyId: "exa-1" },
  { name: "Globex", providerCompanyId: "exa-2" },
];

function dataOf(run: ToolRun) {
  if (run.result.status !== "ok") {
    throw new Error(`Expected ok, got ${run.result.status}.`);
  }
  return toolResultDataSchemas.sourcing_brief.parse(run.result.data);
}

describe("the brief tools' model input schemas", () => {
  it.each(["sourcing_get_brief", "sourcing_update_brief"])(
    "%s is strict-mode compatible",
    (name) => {
      const tool = agentToolCatalogue.find(
        (candidate) => candidate.name === name,
      )!;
      expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
    },
  );
});

describe("sourcing_get_brief over a stored version 1 brief", () => {
  const location = {
    any: false,
    countryCodes: ["US"],
    places: [],
    relocationOk: null,
    workMode: "remote" as const,
  };
  const v1Json = (() => {
    const upgraded = stored({
      compensation: {
        answer: null,
        citations: [],
        skipReason: "no_preference",
        source: "member",
        status: "skipped",
      },
      location: answered(location),
    }).briefJson;
    const items = Object.fromEntries(
      Object.entries(upgraded.items)
        .filter(([key]) => key !== "company_type")
        .map(([key, item]) => [
          key,
          Object.fromEntries(
            Object.entries(item).filter(
              ([field]) => field !== "citations" && field !== "skipReason",
            ),
          ),
        ]),
    );
    return {
      items,
      pendingQuestion: {
        itemKey: "seniority",
        toolCallId: testUuid(9990),
        turnId: testUuid(9991),
      },
      roleBrainVersionId: upgraded.roleBrainVersionId,
      schemaVersion: 1,
    };
  })();

  it("reads it as version 2 and shows the model every item, with the card it waits on", async () => {
    const { context } = setup({
      sourcingBriefVersions: [{ briefJson: v1Json as never, source: "member" }],
    });
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    const data = dataOf(run);
    expect(data.brief.schemaVersion).toBe(2);
    expect(data.brief.items.location.answer).toEqual(location);
    expect(data.brief.items.compensation.skipReason).toBe("no_preference");
    expect(Object.keys(run.model as object).sort()).toEqual([
      "items",
      "notReadyBecause",
      "openItems",
      "progress",
      "questionsLeft",
      "ready",
      "roleId",
      "truncated",
      "versionNumber",
      "waitingOn",
    ]);
    const model = run.model as {
      items: Record<string, Record<string, unknown>>;
      notReadyBecause: unknown;
      ready: boolean;
      waitingOn: unknown;
    };
    expect(Object.keys(model.items).sort()).toEqual([
      "company_type",
      "compensation",
      "education",
      "excluded_companies",
      "location",
      "must_haves",
      "seniority",
      "target_companies",
    ]);
    for (const item of Object.values(model.items)) {
      expect(item).toHaveProperty("cited", []);
      expect(item).toHaveProperty("skipReason");
    }
    expect(model.items.compensation).toMatchObject({
      skipReason: "no_preference",
      status: "skipped",
    });
    expect(model.waitingOn).toEqual(["seniority"]);
    expect(model.notReadyBecause).toEqual(["question_waiting"]);
    expect(model.ready).toBe(false);
  });

  it("names every item a pending card waits on", async () => {
    const base = stored({});
    const card = (itemKeys: readonly ("company_type" | "location")[]) => ({
      kind: "card" as const,
      questions: itemKeys.map((itemKey) =>
        sourcingBriefQuestionSchema.parse({
          itemKey,
          kind: "choice",
          options: [
            {
              answer:
                itemKey === "location"
                  ? {
                      any: true,
                      countryCodes: [],
                      places: [],
                      relocationOk: null,
                      workMode: "any",
                    }
                  : {
                      any: true,
                      description: null,
                      fundingStages: [],
                      highGrowth: null,
                      industries: [],
                      minTotalRaisedUsd: null,
                    },
              label: "Any",
              recommended: true,
            },
          ],
          recommendedFrom: { source: "agent" },
          text: "Question?",
        }),
      ),
      toolCallId: testUuid(9990),
      turnId: testUuid(9991),
    });
    const pendingOf = async (pending: unknown) => {
      const { context } = setup({
        sourcingBriefVersions: [
          {
            ...base,
            briefJson: { ...base.briefJson, pendingQuestion: pending as never },
          },
        ],
      });
      const run = await call("sourcing_get_brief", context, {
        roleId: ids.roleA1,
      });
      return (run.model as { waitingOn: unknown }).waitingOn;
    };
    expect(await pendingOf(card(["location", "company_type"]))).toEqual([
      "location",
      "company_type",
    ]);
    expect(await pendingOf(card(["company_type"]))).toEqual(["company_type"]);
    expect(await pendingOf(null)).toEqual([]);
  });
});

describe("sourcing_get_brief", () => {
  it("reports an unsaved brief as not ready to propose, with every item open", async () => {
    const { context } = setup();
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    const data = dataOf(run);
    expect(data).toMatchObject({
      briefId: null,
      progress: { aboutTotal: 6, questionNumber: 1 },
      readiness: {
        blockers: [],
        openItems: [
          "target_companies",
          "company_type",
          "excluded_companies",
          "location",
          "seniority",
          "compensation",
          "must_haves",
        ],
        ready: false,
      },
      roleId: ids.roleA1,
      source: null,
      versionNumber: 0,
    });
    expect(data.readiness).not.toHaveProperty("openRequiredItems");
    expect(data.brief.roleBrainVersionId).toBe(testUuid(9412));
    expect(run.model).toMatchObject({
      notReadyBecause: ["brief_missing"],
      questionsLeft: 6,
      ready: false,
      versionNumber: 0,
      waitingOn: [],
    });
  });

  it.each([
    ["absent", "role_brain_not_extracted"],
    ["not_approved", "role_brain_not_approved"],
    ["changed_since_approval", "role_brain_changed_since_approval"],
  ] as const)(
    "reads a brief as not ready while the Role Brain is %s",
    async (roleBrainState, blocker) => {
      const { context } = setup({
        briefs: [{ ...defaultAgentToolFakeBriefs[0]!, roleBrainState }],
      });
      const run = await call("sourcing_get_brief", context, {
        roleId: ids.roleA1,
      });
      expect(dataOf(run).readiness).toMatchObject({
        blockers: [blocker],
        ready: false,
      });
      expect(run.model).toMatchObject({
        notReadyBecause: [blocker, "brief_missing"],
        ready: false,
      });
    },
  );

  it("counts the cards the agent may still ask", async () => {
    const base = stored({});
    const { context } = setup({
      sourcingBriefVersions: [
        {
          ...base,
          briefJson: { ...base.briefJson, askedQuestionCount: 4 },
        },
      ],
    });
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    expect(run.model).toMatchObject({ questionsLeft: 2 });
  });

  it("shows the model what the Role Brain answered, and the lines it cites", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          location: {
            answer: {
              any: false,
              countryCodes: ["DE"],
              places: [],
              relocationOk: null,
              workMode: "remote",
            },
            citations: [
              {
                ordinal: 2,
                roleBrainVersionId: testUuid(9412),
                section: "location_rule",
              },
            ],
            skipReason: null,
            source: "role_brain",
            status: "answered",
          },
          seniority: {
            answer: null,
            citations: [],
            skipReason: "unknown",
            source: "member",
            status: "skipped",
          },
        }),
      ],
    });
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    const model = run.model as { items: Record<string, unknown> };
    expect(model.items.location).toMatchObject({
      cited: [{ ordinal: 2, section: "location_rule" }],
      skipReason: null,
      source: "role_brain",
      status: "answered",
    });
    expect(model.items.seniority).toMatchObject({
      cited: [],
      skipReason: "unknown",
      status: "skipped",
    });
  });

  it("reads the newest stored version with its source and readiness", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          location: answered({
            any: false,
            countryCodes: ["US"],
            places: [],
            relocationOk: null,
            workMode: "any",
          }),
        }),
      ],
    });
    const data = dataOf(
      await call("sourcing_get_brief", context, { roleId: ids.roleA1 }),
    );
    expect(data.versionNumber).toBe(1);
    expect(data.source).toBe("member");
    expect(data.readiness.openItems).not.toContain("location");
    expect(data.readiness.ready).toBe(true);
  });

  it("refuses a Role other than the focus and a chat with no Role", async () => {
    const { context } = setup();
    expect(
      (await call("sourcing_get_brief", context, { roleId: ids.roleA2 }))
        .result,
    ).toMatchObject({
      code: "scope_mismatch",
      reason: "role_outside_focus",
      status: "refused",
    });
    const noRole = agentToolContext({
      ports: new FakeAgentToolPorts(),
      scope: { companyId: ids.companyA, roleId: null },
    });
    expect(
      (await call("sourcing_get_brief", noRole, { roleId: ids.roleA1 })).result,
    ).toMatchObject({
      reason: "role_focus_required",
    });
  });

  it("maps a read refusal and a stored brief that no longer parses", async () => {
    for (const [scenario, code] of [
      ["actor_forbidden", "actor_forbidden"],
      ["not_found", "not_found"],
    ] as const) {
      const { context } = setup({
        scenarios: { loadAgentSourcingBrief: scenario },
      });
      expect(
        (await call("sourcing_get_brief", context, { roleId: ids.roleA1 }))
          .result,
      ).toMatchObject({ code, status: "refused" });
    }
    const { context } = setup({
      sourcingBriefVersions: [
        { briefJson: { schemaVersion: 1 } as never, source: "member" },
      ],
    });
    expect(
      (await call("sourcing_get_brief", context, { roleId: ids.roleA1 }))
        .result,
    ).toEqual({
      reason: "sourcing_brief_unreadable",
      retryable: false,
      status: "unavailable",
    });
  });

  it("stays inside the 4 KiB projection for the largest brief a Member can save", async () => {
    const companies = Array.from({ length: 50 }, (_, index) => ({
      name: `Synthetic company ${String(index)} ${"n".repeat(170)}`,
      providerCompanyId: `exa-${String(index)}`,
    }));
    const named = {
      any: false,
      companies,
      description: "d".repeat(300),
      quantifier: "any" as const,
    };
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          education: {
            ...answered({
              degreeLevels: [
                "bachelor",
                "master",
                "doctorate",
                "other",
              ] satisfies ("bachelor" | "master" | "doctorate" | "other")[],
              fields: Array.from(
                { length: 10 },
                (_, i) => `field ${String(i)} ${"f".repeat(80)}`,
              ),
              schools: Array.from(
                { length: 10 },
                (_, i) => `school ${String(i)} ${"s".repeat(80)}`,
              ),
            }),
            requiredBecause: { kind: "member" },
          },
          must_haves: answered({
            mustHaves: Array.from({ length: 10 }, (_, i) => ({
              origin: "member" as const,
              text: `${String(i)} ${"m".repeat(290)}`,
            })),
          }),
          target_companies: answered(named),
        }),
      ],
    });
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    expect(run.result.status).toBe("ok");
    expect(
      new TextEncoder().encode(JSON.stringify(run.model)).length,
    ).toBeLessThanOrEqual(modelOutputByteLimit);
    expect(run.model).toMatchObject({ truncated: true });
  });

  it("masks personal data in the text the model reads", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          must_haves: answered({
            mustHaves: [
              {
                origin: "member",
                text: "Ask avery.synthetic@example.test about payments",
              },
            ],
          }),
        }),
      ],
    });
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    expect(JSON.stringify(run.model)).not.toContain(
      "avery.synthetic@example.test",
    );
  });
});

describe("sourcing_update_brief", () => {
  it("saves the whole next version as the agent's, naming its call and the version it read", async () => {
    const { context, ports } = setup();
    const run = await call(
      "sourcing_update_brief",
      context,
      update([change("location", "answered", anyAnswer)]),
    );
    const data = dataOf(run);
    expect(data).toMatchObject({ source: "agent", versionNumber: 1 });
    expect(data.brief.items.location).toEqual({
      answer: {
        any: true,
        countryCodes: [],
        places: [],
        relocationOk: null,
        workMode: "any",
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
    expect(data.readiness).toEqual({
      blockers: [],
      openItems: [
        "target_companies",
        "company_type",
        "excluded_companies",
        "seniority",
        "compensation",
        "must_haves",
      ],
      ready: true,
    });
    expect(ports.briefSaves).toHaveLength(1);
    expect(ports.briefSaves[0]).toMatchObject({
      conversationId: ids.conversationId,
      expectedVersion: 0,
      roleId: ids.roleA1,
      source: "agent",
      toolCallId: ids.toolCallId,
    });
    expect(run.result).toMatchObject({ replayed: false, status: "ok" });
  });

  it("builds on the stored version and keeps what the change leaves alone", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          location: answered({
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any",
          }),
        }),
      ],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update(
          [
            change("seniority", "answered", {
              levels: ["senior"],
              minYears: 5,
            }),
          ],
          1,
        ),
      ),
    );
    expect(data.versionNumber).toBe(2);
    expect(data.brief.items.location.status).toBe("answered");
    expect(data.brief.items.seniority.answer).toEqual({
      any: false,
      leadsTeam: null,
      levels: ["senior"],
      maxYears: null,
      minYears: 5,
    });
  });

  it("reports an identical brief as replayed and a stale version as a conflict", async () => {
    const same = setup();
    await call(
      "sourcing_update_brief",
      same.context,
      update([change("location", "answered", anyAnswer)]),
    );
    const replay = await call(
      "sourcing_update_brief",
      same.context,
      update([change("location", "answered", anyAnswer)], 1),
    );
    expect(replay.result).toMatchObject({ replayed: true, status: "ok" });

    const stale = await call(
      "sourcing_update_brief",
      same.context,
      update([change("seniority", "answered", anyAnswer)], 0),
    );
    expect(stale.result).toMatchObject({
      reason: "stale_version",
      resource: {
        currentLockVersion: "1",
        expectedLockVersion: "0",
        resourceId: ids.roleA1,
        resourceType: "agent_sourcing_brief",
      },
      status: "conflict",
    });
    expect(same.ports.briefSaves).toHaveLength(1 + 1);
  });

  it("skips any item as no preference and records not sure as unknown", async () => {
    const { context, ports } = setup();
    const skipped = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("location", "skipped", null),
          change("compensation", "skipped", null),
          change("target_companies", "unknown", null),
          change("company_type", "unknown", null),
        ]),
      ),
    );
    expect(skipped.brief.items.location).toEqual({
      answer: null,
      citations: [],
      skipReason: "no_preference",
      source: "member",
      status: "skipped",
    });
    expect(skipped.brief.items.compensation.skipReason).toBe("no_preference");
    expect(skipped.brief.items.target_companies).toEqual({
      answer: null,
      citations: [],
      skipReason: "unknown",
      source: "member",
      status: "skipped",
    });
    expect(skipped.brief.items.company_type.skipReason).toBe("unknown");
    expect(skipped.readiness).toMatchObject({ blockers: [], ready: true });
    expect(ports.briefSaves).toHaveLength(1);
  });

  it("keeps an education requirement when education is skipped", async () => {
    const { context } = setup({}, "Education: no preference.");
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("education", "unknown", null, {
            educationRequiredBy: "member",
          }),
        ]),
      ),
    );
    expect(data.brief.items.education).toMatchObject({
      requiredBecause: { kind: "member" },
      skipReason: "unknown",
      status: "skipped",
    });
  });

  it("records a company type, any, and refuses the other items' fields on it", async () => {
    const { context, ports } = setup();
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("company_type", "answered", {
            description: "seed-stage fintechs",
            fundingStages: ["seed", "series_a"],
            highGrowth: true,
            industries: ["fintech"],
            minTotalRaisedUsd: 5_000_000,
          }),
        ]),
      ),
    );
    expect(data.brief.items.company_type).toEqual({
      answer: {
        any: false,
        description: "seed-stage fintechs",
        fundingStages: ["seed", "series_a"],
        highGrowth: true,
        industries: ["fintech"],
        minTotalRaisedUsd: 5_000_000,
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
    const any = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([change("company_type", "answered", anyAnswer)], 1),
      ),
    );
    expect(any.brief.items.company_type.answer).toEqual({
      any: true,
      description: null,
      fundingStages: [],
      highGrowth: null,
      industries: [],
      minTotalRaisedUsd: null,
    });
    const refusals: readonly [Overrides, string][] = [
      [{ any: true, industries: ["fintech"] }, "any_with_details"],
      [{ fundingStages: ["series_z"] }, "funding_stage_unknown"],
      [{ countryCodes: ["US"] }, "answer_field_not_for_item"],
    ];
    for (const [answer, reason] of refusals) {
      const run = await call(
        "sourcing_update_brief",
        context,
        update([change("company_type", "answered", answer)], 2),
      );
      expect(run.result, reason).toMatchObject({
        code: "invalid_input",
        reason,
      });
    }
    expect(ports.briefSaves).toHaveLength(2);
  });

  it("screens the free text of a company type for age and gender wording", async () => {
    const { context } = setup({}, "Find companies with young founders.");
    const run = await call(
      "sourcing_update_brief",
      context,
      update([
        change(
          "company_type",
          "answered",
          { description: "companies with young founders" },
          { origin: "member" },
        ),
      ]),
    );
    expect(run.result.status).toBe("ok");
    const unheld = await call(
      "sourcing_update_brief",
      setup({}, "Find fintechs.").context,
      update([
        change(
          "company_type",
          "answered",
          { description: "companies with young founders" },
          { origin: "member" },
        ),
      ]),
    );
    expect(unheld.result).toMatchObject({ reason: "protected_attribute" });
  });

  it("resets an item to open", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          location: answered({
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any",
          }),
        }),
      ],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([change("location", "open", null)], 1),
      ),
    );
    expect(data.brief.items.location).toEqual({
      answer: null,
      citations: [],
      skipReason: null,
      source: null,
      status: "open",
    });
  });

  it("refuses an answer that does not fit the item or its status", async () => {
    const { context, ports } = setup();
    const cases: readonly [unknown, string][] = [
      [
        change("location", "answered", { ...anyAnswer, minYears: 3 }),
        "answer_field_not_for_item",
      ],
      [change("location", "answered", null), "answer_required"],
      [change("location", "skipped", anyAnswer), "answer_not_allowed"],
      [change("location", "open", anyAnswer), "answer_not_allowed"],
      [
        change("location", "answered", anyAnswer, {
          educationRequiredBy: "member",
        }),
        "education_required_by_only_for_education",
      ],
      [
        change("location", "answered", anyAnswer, { roleBrainOrdinal: 1 }),
        "role_brain_ordinal_only_for_education",
      ],
      [
        change("education", "open", null, {
          origin: "agent",
          roleBrainOrdinal: 1,
        }),
        "role_brain_ordinal_without_requirement",
      ],
      [
        change("location", "answered", anyAnswer, { origin: "role_brain" }),
        "role_brain_citation_required",
      ],
      [
        change("location", "skipped", null, { origin: "role_brain" }),
        "role_brain_cannot_skip",
      ],
      [
        change("location", "unknown", null, {
          origin: "role_brain",
          roleBrainCitations: [{ ordinal: 0, section: "location_rule" }],
        }),
        "role_brain_cannot_skip",
      ],
      [
        change("location", "answered", anyAnswer, {
          roleBrainCitations: [{ ordinal: 0, section: "location_rule" }],
        }),
        "role_brain_citations_not_allowed",
      ],
      [
        change("location", "open", null, {
          origin: "role_brain",
          roleBrainCitations: [{ ordinal: 0, section: "location_rule" }],
        }),
        "role_brain_citations_not_allowed",
      ],
      [
        change("location", "answered", anyAnswer, { origin: "agent" }),
        "member_answer_required",
      ],
      [
        change("compensation", "skipped", null, { origin: "company_brain" }),
        "member_answer_required",
      ],
    ];
    for (const [entry, reason] of cases) {
      const run = await call("sourcing_update_brief", context, update([entry]));
      expect(run.result, reason).toMatchObject({
        code: "invalid_input",
        reason,
      });
    }
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("refuses an answer the brief schema refuses, before the database sees it", async () => {
    const { context } = setup();
    const run = await call(
      "sourcing_update_brief",
      context,
      update([
        change("seniority", "answered", {
          levels: ["senior"],
          maxYears: 2,
          minYears: 9,
        }),
      ]),
    );
    expect(run.result).toMatchObject({
      code: "invalid_input",
      reason: "invalid_brief",
    });
  });

  it("refuses an input the model schema does not allow", async () => {
    const { context } = setup();
    for (const input of [
      { ...update([change("location", "answered", anyAnswer)]), extra: 1 },
      update([]),
      update(
        Array.from({ length: 8 }, () =>
          change("location", "answered", anyAnswer),
        ),
      ),
      update([change("salary", "answered", anyAnswer)]),
      update([
        { ...change("location", "answered", anyAnswer), origin: "system" },
      ]),
    ]) {
      expect(
        (await call("sourcing_update_brief", context, input)).result,
      ).toMatchObject({
        reason: "invalid_input",
        status: "refused",
      });
    }
  });

  it("refuses a location that names places without their country, which nothing could check", async () => {
    const { context, ports } = setup({}, "They must be in nyc.");
    const placesOnly = await call(
      "sourcing_update_brief",
      context,
      update([
        change("location", "answered", {
          any: false,
          places: ["New York City"],
        }),
      ]),
    );
    expect(placesOnly.result).toMatchObject({
      reason: "places_need_country_codes",
      status: "refused",
    });
    expect(ports.sourcingBriefVersions).toHaveLength(0);

    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("location", "answered", {
            any: false,
            countryCodes: ["US"],
            places: ["New York City"],
          }),
        ]),
      ),
    );
    expect(data.brief.items.location.answer).toMatchObject({
      countryCodes: ["US"],
      places: ["New York City"],
    });
  });

  it("grounds a company and writes the lookup's own name", async () => {
    const { context, ports } = setup({ groundedCompanies: groundedAcme });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("target_companies", "answered", {
            any: false,
            companies: [
              { name: "acme corp (guess)", providerCompanyId: "exa-1" },
            ],
            quantifier: "current",
          }),
        ]),
      ),
    );
    expect(data.brief.items.target_companies.answer?.companies).toEqual([
      { name: "Acme Corporation", providerCompanyId: "exa-1" },
    ]);
    expect(ports.sourcingBriefVersions).toHaveLength(1);
  });

  it.each([
    "SDRs at a high growth startup like Acme Corporation or Globex",
    "fintech startups such as Globex",
    "Acme Corporation, Globex or other high-growth startups",
    "companies similar to Acme Corporation",
    "payments companies, e.g. Globex.",
  ])(
    "refuses target companies the Member named as examples: %s",
    async (memberMessage) => {
      const { context, ports } = setup(
        { groundedCompanies: groundedAcme },
        memberMessage,
      );
      const run = await call(
        "sourcing_update_brief",
        context,
        update([
          change("target_companies", "answered", {
            any: false,
            companies: groundedAcme,
            quantifier: "current",
          }),
        ]),
      );
      expect(run.result).toMatchObject({
        reason: "named_as_examples_record_company_type",
        status: "refused",
      });
      expect(ports.sourcingBriefVersions).toHaveLength(0);
    },
  );

  it.each([
    "Only source from Acme Corporation and Globex.",
    "I'd like Acme Corporation and Globex.",
    "I\u2019d like Acme Corporation and Globex.",
    "Target companies: Acme Corporation, Globex",
    "I like the brief. Acme Corporation and Globex only.",
  ])(
    "records target companies the Member named as the companies to search: %s",
    async (memberMessage) => {
      const { context } = setup(
        { groundedCompanies: groundedAcme },
        memberMessage,
      );
      const data = dataOf(
        await call(
          "sourcing_update_brief",
          context,
          update([
            change("target_companies", "answered", {
              any: false,
              companies: groundedAcme,
              quantifier: "current",
            }),
          ]),
        ),
      );
      expect(data.brief.items.target_companies.status).toBe("answered");
    },
  );

  it("refuses target companies the agent or the Company Brain gave until the Member gives them", async () => {
    const { context, ports } = setup({ groundedCompanies: groundedAcme });
    const entry = (extra: Overrides) =>
      change(
        "target_companies",
        "answered",
        { companies: groundedAcme, quantifier: "any" },
        extra,
      );

    for (const [extra, reason] of [
      [
        { origin: "role_brain", roleBrainOrdinal: 18 },
        "role_brain_ordinal_only_for_education",
      ],
      [{ origin: "company_brain" }, "member_answer_required"],
      [{ origin: "agent" }, "member_answer_required"],
      [{ origin: "role_brain" }, "role_brain_citation_required"],
    ] as const) {
      const run = await call(
        "sourcing_update_brief",
        context,
        update([entry(extra)]),
      );
      expect(run.result, reason).toMatchObject({
        code: "invalid_input",
        reason,
        status: "refused",
      });
    }
    expect(ports.sourcingBriefVersions).toHaveLength(0);

    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([entry({ origin: "member" })]),
      ),
    );
    expect(data.brief.items.target_companies).toEqual({
      answer: {
        any: false,
        companies: groundedAcme,
        description: null,
        quantifier: "any",
      },
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
  });

  it("records no answer on a turn without a Member message", async () => {
    const { context, ports } = setup({}, null);
    const run = await call(
      "sourcing_update_brief",
      context,
      update([change("location", "answered", anyAnswer)]),
    );
    expect(run.result).toMatchObject({
      code: "invalid_input",
      reason: "member_message_required",
      status: "refused",
    });
    expect(ports.sourcingBriefVersions).toHaveLength(0);
  });

  it("tells the model each item's answer fields, that every item is optional and how the Role Brain answers", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_update_brief",
    )!;
    expect(tool.version).toBe(2);
    expect(tool.description).toContain(
      "location uses countryCodes, places, relocationOk, workMode",
    );
    expect(tool.description).toContain(
      "company_type uses description, fundingStages, highGrowth, industries, minTotalRaisedUsd",
    );
    expect(tool.description).toContain(
      "compensation uses currency, max, min, note",
    );
    expect(tool.description).toContain(
      "education uses degreeLevels, fields, schools",
    );
    expect(tool.description).toContain("All items are optional");
    expect(tool.description).toContain(
      "skipped = no preference, unknown = not sure",
    );
    expect(tool.description).toContain(
      "origin role_brain, status answered, roleBrainCitations [{section, ordinal}]",
    );
    expect(tool.description).toContain(
      "any: true is an answer for every item but compensation and must_haves; for education, no requirement",
    );
    expect(tool.description).toContain(
      "Member answers and skips: origin member",
    );
    expect(tool.description).toContain(
      "educationRequiredBy and roleBrainOrdinal: education only",
    );
  });

  it("refuses a company no lookup returned and saves nothing", async () => {
    const { context, ports } = setup({ groundedCompanies: groundedAcme });
    const run = await call(
      "sourcing_update_brief",
      context,
      update([
        change("excluded_companies", "answered", {
          any: false,
          companies: [{ name: "Invented Inc", providerCompanyId: "exa-9" }],
        }),
      ]),
    );
    expect(run.result).toMatchObject({
      code: "invalid_input",
      reason: "company_ungrounded",
      status: "refused",
    });
    expect(JSON.stringify(run.model)).not.toContain("exa-9");
    expect(ports.sourcingBriefVersions).toHaveLength(0);
  });

  it("refuses age or gender wording the agent or a Brain wrote and accepts it from the Member when their message holds it", async () => {
    const { context } = setup({}, "Please only look at people Under 30.");
    const entry = (origin: string) =>
      change(
        "must_haves",
        "answered",
        { mustHaves: [{ origin, text: "Under 30" }] },
        { origin },
      );
    expect(
      (await call("sourcing_update_brief", context, update([entry("agent")])))
        .result,
    ).toMatchObject({
      code: "invalid_input",
      reason: "member_answer_required",
    });
    expect(
      (
        await call(
          "sourcing_update_brief",
          context,
          update([entry("company_brain")]),
        )
      ).result,
    ).toMatchObject({ reason: "member_answer_required" });
    // The Role Brain's own text is screened even when the Member's message holds it.
    expect(
      (
        await call(
          "sourcing_update_brief",
          context,
          update([
            change(
              "must_haves",
              "answered",
              { mustHaves: [{ origin: "role_brain", text: "Under 30" }] },
              {
                origin: "role_brain",
                roleBrainCitations: [{ ordinal: 0, section: "must_have" }],
              },
            ),
          ]),
        )
      ).result,
    ).toMatchObject({ code: "invalid_input", reason: "protected_attribute" });
    expect(
      (await call("sourcing_update_brief", context, update([entry("member")])))
        .result.status,
    ).toBe("ok");
  });

  it("refuses age or gender wording claimed as the Member's when their message does not hold it", async () => {
    const entry = change(
      "must_haves",
      "answered",
      { mustHaves: [{ origin: "member", text: "Under 30" }] },
      { origin: "member" },
    );
    for (const message of [
      "Find me engineers for this role.",
      "Under thirty is what I meant last week.",
    ]) {
      const { context, ports } = setup({}, message);
      const run = await call("sourcing_update_brief", context, update([entry]));
      expect(run.result, String(message)).toMatchObject({
        code: "invalid_input",
        reason: "protected_attribute",
      });
      expect(ports.sourcingBriefVersions).toHaveLength(0);
    }
  });

  it("keeps wording the Member gave in an earlier turn when a later save leaves its item alone", async () => {
    const earlier = stored({
      must_haves: answered({
        mustHaves: [{ origin: "member", text: "Under 30" }],
      }),
    });
    const { context, ports } = setup(
      { sourcingBriefVersions: [earlier] },
      "Also record a pay range of 150k to 200k.",
    );
    const run = await call(
      "sourcing_update_brief",
      context,
      update(
        [
          change("compensation", "answered", {
            currency: "USD",
            max: 200_000,
            min: 150_000,
          }),
        ],
        1,
      ),
    );
    expect(run.result.status).toBe("ok");
    expect(ports.sourcingBriefVersions).toHaveLength(2);
  });

  it("refuses a change to an item holding wording the Member's message does not hold", async () => {
    const earlier = stored({
      must_haves: answered({
        mustHaves: [{ origin: "member", text: "Under 30" }],
      }),
    });
    const { context } = setup(
      { sourcingBriefVersions: [earlier] },
      "Add a fintech background.",
    );
    const run = await call(
      "sourcing_update_brief",
      context,
      update(
        [
          change("must_haves", "answered", {
            mustHaves: [
              { origin: "member", text: "Under 30" },
              { origin: "member", text: "Fintech background" },
            ],
          }),
        ],
        1,
      ),
    );
    expect(run.result).toMatchObject({ reason: "protected_attribute" });
  });

  it("makes education required only from a Role Brain citation or the Member's own word", async () => {
    const roleBrainItems = [
      { section: "must_have", text: "Led a payments or ledger team." },
      { section: "must_have", text: "A master's degree in finance." },
    ];
    const withBrain = (
      extra: AgentToolFakeOptions = {},
      memberMessage: string | null = "I do want a degree in finance.",
    ) =>
      setup(
        {
          briefs: [
            {
              companyBrainItems: [],
              jobDescriptionText: null,
              roleBrainItems,
              roleBrainState: "approved",
              roleId: ids.roleA1,
            },
          ],
          ...extra,
        },
        memberMessage,
      );
    const education = (
      extra: Overrides,
      status: "answered" | "open" = "open",
    ) =>
      change(
        "education",
        status,
        status === "answered" ? { degreeLevels: ["master"] } : null,
        extra,
      );

    const cited = withBrain();
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        cited.context,
        update([
          education({
            educationRequiredBy: "role_brain",
            origin: "agent",
            roleBrainOrdinal: 1,
          }),
        ]),
      ),
    );
    expect(data.brief.items.education.requiredBecause).toEqual({
      kind: "role_brain",
      ordinal: 1,
      roleBrainVersionId: testUuid(9412),
    });
    expect(data.readiness.openItems).toContain("education");

    const notEducation = await call(
      "sourcing_update_brief",
      withBrain().context,
      update([
        education({
          educationRequiredBy: "role_brain",
          origin: "agent",
          roleBrainOrdinal: 0,
        }),
      ]),
    );
    expect(notEducation.result).toMatchObject({
      reason: "education_citation_invalid",
    });

    const noOrdinal = await call(
      "sourcing_update_brief",
      withBrain().context,
      update([
        education({ educationRequiredBy: "role_brain", origin: "agent" }),
      ]),
    );
    expect(noOrdinal.result).toMatchObject({
      reason: "education_citation_missing",
    });

    for (const requiredBy of ["member", "not_required"]) {
      const agentOnly = await call(
        "sourcing_update_brief",
        withBrain().context,
        update([
          education({ educationRequiredBy: requiredBy, origin: "agent" }),
        ]),
      );
      expect(agentOnly.result, requiredBy).toMatchObject({
        reason: "member_origin_required",
      });
    }

    for (const message of [
      null,
      "Find me engineers for this role.",
      "Remote only, please.",
    ]) {
      for (const requiredBy of ["member", "not_required"]) {
        const claimed = await call(
          "sourcing_update_brief",
          withBrain({}, message).context,
          update([
            education({ educationRequiredBy: requiredBy, origin: "member" }),
          ]),
        );
        expect(
          claimed.result,
          `${String(message)} ${requiredBy}`,
        ).toMatchObject({
          reason: "member_words_required",
        });
      }
      const details = await call(
        "sourcing_update_brief",
        withBrain({}, message).context,
        update([
          change(
            "education",
            "answered",
            { degreeLevels: ["master"], fields: ["Finance"] },
            { origin: "member" },
          ),
        ]),
      );
      expect(details.result, String(message)).toMatchObject({
        reason: "member_words_required",
      });
    }

    const memberRequires = dataOf(
      await call(
        "sourcing_update_brief",
        withBrain().context,
        update([
          education({ educationRequiredBy: "member", origin: "member" }),
        ]),
      ),
    );
    expect(memberRequires.brief.items.education.requiredBecause).toEqual({
      kind: "member",
    });

    const dropped = withBrain();
    await call(
      "sourcing_update_brief",
      dropped.context,
      update([education({ educationRequiredBy: "member", origin: "member" })]),
    );
    const off = dataOf(
      await call(
        "sourcing_update_brief",
        dropped.context,
        update(
          [
            education({
              educationRequiredBy: "not_required",
              origin: "member",
            }),
          ],
          1,
        ),
      ),
    );
    expect(off.brief.items.education.requiredBecause).toBeNull();
    expect(off.readiness.openItems).not.toContain("education");
  });

  it.each([
    "Education: No degree requirement",
    "Education: No education preference",
    "Education: no preference",
    "No school preference",
  ])(
    "records %j as an education answer of any, meaning no requirement",
    async (message) => {
      const { context, ports } = setup({}, message);
      const data = dataOf(
        await call(
          "sourcing_update_brief",
          context,
          update([change("education", "answered", anyAnswer)]),
        ),
      );
      expect(data.brief.items.education).toEqual({
        answer: { degreeLevels: [], fields: [], schools: [] },
        requiredBecause: null,
        citations: [],
        skipReason: null,
        source: "member",
        status: "answered",
      });
      expect(data.readiness.openItems).not.toContain("education");
      expect(ports.briefSaves).toHaveLength(1);
    },
  );

  it("still needs the Member's own words about education for an education answer", async () => {
    const { context, ports } = setup({}, "Remote only, please.");
    const run = await call(
      "sourcing_update_brief",
      context,
      update([change("education", "answered", anyAnswer)]),
    );
    expect(run.result).toMatchObject({ reason: "member_words_required" });
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("refuses any: true beside details of the same item by name", async () => {
    const { context, ports } = setup(
      { groundedCompanies: groundedAcme },
      "Education: no preference, whether Finance or MIT.",
    );
    const cases: readonly Readonly<[string, Overrides]>[] = [
      ["education", { degreeLevels: ["bachelor"] }],
      ["education", { fields: ["Finance"] }],
      ["education", { schools: ["MIT"] }],
      ["target_companies", { companies: groundedAcme }],
      ["excluded_companies", { description: "Early-stage fintechs" }],
      ["location", { countryCodes: ["US"] }],
      ["location", { places: ["Austin"] }],
      ["seniority", { levels: ["senior"] }],
      ["seniority", { minYears: 3 }],
      ["seniority", { leadsTeam: false }],
    ];
    for (const [item, details] of cases) {
      const run = await call(
        "sourcing_update_brief",
        context,
        update([change(item, "answered", { ...anyAnswer, ...details })]),
      );
      expect(run.result, `${item} ${JSON.stringify(details)}`).toMatchObject({
        code: "invalid_input",
        reason: "any_with_details",
      });
    }
    expect(ports.briefSaves).toHaveLength(0);

    const withFalse = await call(
      "sourcing_update_brief",
      context,
      update([
        change("education", "answered", {
          any: false,
          degreeLevels: ["bachelor"],
        }),
      ]),
    );
    expect(dataOf(withFalse).brief.items.education.answer).toEqual({
      degreeLevels: ["bachelor"],
      fields: [],
      schools: [],
    });
  });

  it("answers no preference on compensation and must_haves by skipping, and says so when any: true is sent", async () => {
    const { context, ports } = setup(
      {},
      "Compensation: no preference. Must-haves: no additional must-haves.",
    );
    for (const item of ["compensation", "must_haves"]) {
      const refused = await call(
        "sourcing_update_brief",
        context,
        update([change(item, "answered", anyAnswer)]),
      );
      expect(refused.result, item).toMatchObject({
        code: "invalid_input",
        reason: "no_preference_is_a_skip",
      });
    }
    const strayToo = await call(
      "sourcing_update_brief",
      context,
      update([change("must_haves", "answered", { ...anyAnswer, note: "x" })]),
    );
    expect(strayToo.result).toMatchObject({
      reason: "no_preference_is_a_skip",
    });
    expect(ports.briefSaves).toHaveLength(0);

    const skipped = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([
          change("compensation", "skipped", null),
          change("must_haves", "skipped", null),
        ]),
      ),
    );
    for (const item of ["compensation", "must_haves"] as const) {
      expect(skipped.brief.items[item], item).toEqual({
        answer: null,
        citations: [],
        skipReason: "no_preference",
        source: "member",
        status: "skipped",
      });
    }
  });

  it("keeps answer_field_not_for_item for any other stray field on compensation and must_haves", async () => {
    const { context } = setup();
    for (const [item, stray] of [
      ["compensation", { any: false }],
      ["compensation", { levels: ["senior"], min: 1 }],
      ["must_haves", { note: "x" }],
    ] as const) {
      const run = await call(
        "sourcing_update_brief",
        context,
        update([change(item, "answered", stray)]),
      );
      expect(run.result, item).toMatchObject({
        reason: "answer_field_not_for_item",
      });
    }
  });

  it("names the refusal when a required education is answered with no requirement, and drops it with not_required", async () => {
    const required = stored({
      education: {
        answer: null,
        citations: [],
        requiredBecause: { kind: "member" },
        skipReason: null,
        source: null,
        status: "open",
      },
    });
    const { context, ports } = setup(
      { sourcingBriefVersions: [required] },
      "Education: no preference",
    );
    const refused = await call(
      "sourcing_update_brief",
      context,
      update([change("education", "answered", anyAnswer)], 1),
    );
    expect(refused.result).toMatchObject({
      code: "invalid_input",
      reason: "required_education_needs_details",
    });
    expect(ports.briefSaves).toHaveLength(0);

    const dropped = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update(
          [
            change("education", "answered", anyAnswer, {
              educationRequiredBy: "not_required",
            }),
          ],
          1,
        ),
      ),
    );
    expect(dropped.brief.items.education).toEqual({
      answer: { degreeLevels: [], fields: [], schools: [] },
      requiredBecause: null,
      citations: [],
      skipReason: null,
      source: "member",
      status: "answered",
    });
  });

  it("clears the pending question when its item is answered or skipped", async () => {
    const pending = {
      itemKey: "compensation" as const,
      kind: "item" as const,
      toolCallId: testUuid(9990),
      turnId: testUuid(9991),
    };
    for (const entry of [
      change("compensation", "answered", {
        currency: "USD",
        max: 200_000,
        min: 150_000,
      }),
      change("compensation", "skipped", null),
    ]) {
      const base = stored({});
      const { context } = setup({
        sourcingBriefVersions: [
          {
            ...base,
            briefJson: { ...base.briefJson, pendingQuestion: pending },
          },
        ],
      });
      const data = dataOf(
        await call("sourcing_update_brief", context, update([entry], 1)),
      );
      expect(data.brief.pendingQuestion).toBeNull();
    }
    const kept = setup({
      sourcingBriefVersions: [
        {
          ...stored({}),
          briefJson: { ...stored({}).briefJson, pendingQuestion: pending },
        },
      ],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        kept.context,
        update([change("location", "answered", anyAnswer)], 1),
      ),
    );
    expect(data.brief.pendingQuestion).toEqual(pending);
  });

  it("refuses a request too large for the stored copy of its input", async () => {
    const { context, ports } = setup({ groundedCompanies: [] });
    const companies = Array.from({ length: 50 }, (_, index) => ({
      name: `${"c".repeat(190)}${String(index)}`,
      providerCompanyId: `exa-${String(index)}`,
    }));
    const run = await call(
      "sourcing_update_brief",
      context,
      update([
        change("target_companies", "answered", { any: false, companies }),
        change("excluded_companies", "answered", {
          any: false,
          companies: companies.map((company) => ({
            ...company,
            providerCompanyId: `x${company.providerCompanyId}`,
          })),
        }),
      ]),
    );
    expect(run.result).toMatchObject({ reason: "request_too_large" });
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("maps each refusal of the save door without echoing the brief", async () => {
    const cases: readonly [string, string, string][] = [
      ["actor_forbidden", "actor_forbidden", "sourcing_brief_forbidden"],
      ["not_found", "not_found", "sourcing_brief_not_found"],
      ["invalid_request", "invalid_input", "invalid_brief"],
    ];
    for (const [scenario, code, reason] of cases) {
      const { context } = setup({
        scenarios: { saveAgentSourcingBrief: scenario as never },
      });
      const run = await call(
        "sourcing_update_brief",
        context,
        update([change("location", "answered", anyAnswer)]),
      );
      expect(run.result, scenario).toMatchObject({
        code,
        reason,
        status: "refused",
      });
    }
    const conflict = setup({
      scenarios: { saveAgentSourcingBrief: "conflict" },
    });
    expect(
      (
        await call(
          "sourcing_update_brief",
          conflict.context,
          update([change("location", "answered", anyAnswer)]),
        )
      ).result,
    ).toMatchObject({ reason: "stale_version", status: "conflict" });
  });

  it.each([
    ["absent", "role_brain_not_extracted"],
    ["not_approved", "role_brain_not_approved"],
    ["changed_since_approval", "role_brain_changed_since_approval"],
  ] as const)(
    "refuses to update the brief while the Role Brain is %s, and saves nothing",
    async (roleBrainState, reason) => {
      const { context, ports } = setup({
        briefs: [
          {
            companyBrainItems: [],
            jobDescriptionText: null,
            roleBrainItems: [],
            roleBrainState,
            roleId: ids.roleA1,
          },
        ],
      });
      const run = await call(
        "sourcing_update_brief",
        context,
        update([change("location", "answered", anyAnswer)]),
      );
      expect(run.result).toEqual({
        code: "state_conflict",
        reason,
        status: "refused",
      });
      expect(ports.briefSaves).toHaveLength(0);
    },
  );

  it("returns a failed call as unavailable when a port throws", async () => {
    const { context } = setup({
      scenarios: { loadAgentSourcingBrief: "throws" },
    });
    expect(
      (
        await call(
          "sourcing_update_brief",
          context,
          update([change("location", "answered", anyAnswer)]),
        )
      ).result,
    ).toMatchObject({ reason: "tool_failed", status: "unavailable" });
  });
});

describe("sourcing_update_brief change", () => {
  const seniorLead = answered({
    any: false,
    leadsTeam: null,
    levels: ["senior" as const, "lead" as const],
    maxYears: 15,
    minYears: 8,
  });

  it("draws no change while the brief is still being answered", async () => {
    const { context } = setup({
      sourcingBriefVersions: [stored({ location: answered(anyLocation) })],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([change("seniority", "answered", { levels: ["senior"] })], 1),
      ),
    );
    expect(data.versionNumber).toBe(2);
    expect("change" in data).toBe(false);
  });

  it("shows an answer the Member had already given, as it stood and as it stands, with the direction", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({ location: answered(anyLocation), seniority: seniorLead }),
      ],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update(
          [
            change("seniority", "answered", {
              levels: ["mid", "senior"],
              maxYears: 10,
              minYears: 5,
            }),
          ],
          1,
        ),
      ),
    );
    expect(data.change).toMatchObject({
      fromVersion: 1,
      items: [
        {
          after: {
            answer: { levels: ["mid", "senior"], maxYears: 10, minYears: 5 },
            status: "answered",
          },
          before: {
            answer: { levels: ["senior", "lead"], maxYears: 15, minYears: 8 },
            status: "answered",
          },
          direction: "lower",
          item: "seniority",
        },
      ],
      toVersion: 2,
    });
  });

  it("lists only what changed, and draws no change for a save that stored nothing new", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({ location: answered(anyLocation), seniority: seniorLead }),
      ],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update(
          [
            change("location", "answered", {
              countryCodes: ["US"],
              workMode: "remote",
            }),
          ],
          1,
        ),
      ),
    );
    expect(data.change?.items.map((item) => item.item)).toEqual(["location"]);

    const same = setup({
      sourcingBriefVersions: [
        stored({ location: answered(anyLocation), seniority: seniorLead }),
      ],
    });
    const replayed = dataOf(
      await call(
        "sourcing_update_brief",
        same.context,
        update([change("location", "answered", anyAnswer)], 1),
      ),
    );
    expect("change" in replayed).toBe(false);
  });
});

const anyLocation = {
  any: true,
  countryCodes: [],
  places: [],
  relocationOk: null,
  workMode: "any" as const,
};

describe("sourcing_update_brief and the Role Brain's answers", () => {
  const brainVersion = testUuid(9412);
  const roleBrainItems = [
    { section: "location_rule", text: "Based in Germany, remote friendly." },
    { section: "location_rule", text: "Open to the wider EU." },
    { section: "salary_band", text: "EUR 90k to 120k." },
    { section: "target_company", text: "Acme Corporation alumni." },
    { section: "must_have", text: "Led a payments or ledger team." },
  ];
  const withBrain = (
    options: AgentToolFakeOptions = {},
    memberMessage: string | null = "Please fill in what you can.",
  ) =>
    setup(
      {
        briefs: [
          {
            companyBrainItems: [],
            jobDescriptionText: null,
            roleBrainItems,
            roleBrainState: "approved",
            roleId: ids.roleA1,
          },
        ],
        groundedCompanies: groundedAcme,
        ...options,
      },
      memberMessage,
    );
  const germany = { countryCodes: ["DE"], workMode: "remote" };
  const fromBrain = (
    item: string,
    answer: Overrides | null,
    citations: readonly { ordinal: number; section: string }[] | null,
    extra: Overrides = {},
  ) =>
    change(item, "answered", answer, {
      origin: "role_brain",
      roleBrainCitations: citations,
      ...extra,
    });
  const locationLine = [{ ordinal: 1, section: "location_rule" }];
  const run = (
    context: ToolContext,
    entries: readonly unknown[],
    expectedVersion = 0,
  ) => call("sourcing_update_brief", context, update(entries, expectedVersion));

  it("saves a Role Brain answer as the Role Brain's, with the approved version filled into each citation", async () => {
    const { context, ports } = withBrain();
    const data = dataOf(
      await run(context, [fromBrain("location", germany, locationLine)]),
    );
    expect(data.brief.items.location).toEqual({
      answer: {
        any: false,
        countryCodes: ["DE"],
        places: [],
        relocationOk: null,
        workMode: "remote",
      },
      citations: [
        {
          ordinal: 1,
          roleBrainVersionId: brainVersion,
          section: "location_rule",
        },
      ],
      skipReason: null,
      source: "role_brain",
      status: "answered",
    });
    expect(data.readiness).toMatchObject({ blockers: [], ready: true });
    expect(ports.briefSaves).toHaveLength(1);
  });

  it("lets the Role Brain answer several items at once, each from a section that fits", async () => {
    const { context } = withBrain();
    const data = dataOf(
      await run(context, [
        fromBrain("location", germany, locationLine),
        fromBrain(
          "compensation",
          { currency: "EUR", max: 120_000, min: 90_000 },
          [{ ordinal: 0, section: "salary_band" }],
        ),
        fromBrain(
          "target_companies",
          { companies: [groundedAcme[0]], quantifier: "any" },
          [{ ordinal: 0, section: "target_company" }],
        ),
      ]),
    );
    expect(data.brief.items.compensation.source).toBe("role_brain");
    expect(data.brief.items.target_companies.answer?.companies).toEqual([
      groundedAcme[0],
    ]);
  });

  it.each([
    [
      "a section that cannot support the item",
      [{ ordinal: 0, section: "salary_band" }],
      "citation_section_mismatch",
    ],
    [
      "a section the Role Brain does not have",
      [{ ordinal: 0, section: "made_up" }],
      "citation_section_mismatch",
    ],
    [
      "an ordinal the version does not have",
      [{ ordinal: 7, section: "location_rule" }],
      "citation_unknown",
    ],
  ])(
    "refuses a Role Brain answer citing %s",
    async (_name, citations, reason) => {
      const { context, ports } = withBrain();
      const refused = await run(context, [
        fromBrain("location", germany, citations),
      ]);
      expect(refused.result).toMatchObject({
        code: "invalid_input",
        reason,
        status: "refused",
      });
      expect(ports.briefSaves).toHaveLength(0);
    },
  );

  it("refuses a Role Brain answer with no citation, or a Role Brain skip", async () => {
    const { context, ports } = withBrain();
    for (const [entry, reason] of [
      [fromBrain("location", germany, null), "role_brain_citation_required"],
      [
        change("location", "skipped", null, {
          origin: "role_brain",
          roleBrainCitations: locationLine,
        }),
        "role_brain_cannot_skip",
      ],
    ] as const) {
      expect((await run(context, [entry])).result, reason).toMatchObject({
        reason,
      });
    }
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("refuses the Role Brain's answer over the Member's, and where a card waits", async () => {
    const memberAnswered = withBrain({
      sourcingBriefVersions: [
        stored({
          location: answered({
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any",
          }),
        }),
      ],
    });
    expect(
      (
        await run(
          memberAnswered.context,
          [fromBrain("location", germany, locationLine)],
          1,
        )
      ).result,
    ).toMatchObject({ reason: "member_answer_present" });

    const base = stored({});
    const waiting = withBrain({
      sourcingBriefVersions: [
        {
          ...base,
          briefJson: {
            ...base.briefJson,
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
    expect(
      (
        await run(
          waiting.context,
          [fromBrain("location", germany, locationLine)],
          1,
        )
      ).result,
    ).toMatchObject({ reason: "question_waiting_on_item" });
    expect(waiting.ports.briefSaves).toHaveLength(0);
  });

  describe("clearing the Member's own answer", () => {
    const memberLocation = () =>
      withBrain({
        sourcingBriefVersions: [
          stored({
            location: answered({
              any: true,
              countryCodes: [],
              places: [],
              relocationOk: null,
              workMode: "any",
            }),
          }),
        ],
      });
    const reset = (origin: string) =>
      change("location", "open", null, { origin });

    it("refuses a reset and a Role Brain fill of the Member's answer in one request", async () => {
      const { context, ports } = memberLocation();
      const refused = await run(
        context,
        [reset("agent"), fromBrain("location", germany, locationLine)],
        1,
      );
      expect(refused.result).toMatchObject({
        code: "invalid_input",
        reason: "member_answer_required",
      });
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses the Role Brain's fill after a Member-origin reset in the same request", async () => {
      const { context, ports } = memberLocation();
      const refused = await run(
        context,
        [reset("member"), fromBrain("location", germany, locationLine)],
        1,
      );
      expect(refused.result).toMatchObject({ reason: "member_answer_present" });
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses the Role Brain's fill over a Member answer recorded earlier in the same request", async () => {
      const { context, ports } = withBrain();
      const refused = await run(context, [
        change("location", "answered", anyAnswer),
        fromBrain("location", germany, locationLine),
      ]);
      expect(refused.result).toMatchObject({ reason: "member_answer_present" });
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a reset that is not the Member's, in a call of its own", async () => {
      const { context, ports } = memberLocation();
      for (const origin of ["agent", "role_brain", "company_brain"]) {
        const refused = await run(context, [reset(origin)], 1);
        expect(refused.result, origin).toMatchObject({
          code: "invalid_input",
          reason: "member_answer_required",
        });
      }
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a Member's reset on a turn without a Member message", async () => {
      const { context, ports } = withBrain(
        {
          sourcingBriefVersions: [
            stored({
              location: answered({
                any: true,
                countryCodes: [],
                places: [],
                relocationOk: null,
                workMode: "any",
              }),
            }),
          ],
        },
        null,
      );
      const refused = await run(context, [reset("member")], 1);
      expect(refused.result).toMatchObject({
        reason: "member_message_required",
      });
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("lets the Role Brain fill an item the Member cleared in an earlier call", async () => {
      const { context } = memberLocation();
      const cleared = dataOf(await run(context, [reset("member")], 1));
      expect(cleared.brief.items.location.status).toBe("open");
      const filled = dataOf(
        await run(context, [fromBrain("location", germany, locationLine)], 2),
      );
      expect(filled.brief.items.location).toMatchObject({
        source: "role_brain",
        status: "answered",
      });
    });

    it("still lets the agent reset an item the agent or the Role Brain filled", async () => {
      const { context } = withBrain({
        sourcingBriefVersions: [
          stored({
            location: {
              answer: {
                any: true,
                countryCodes: [],
                places: [],
                relocationOk: null,
                workMode: "any",
              },
              citations: [],
              skipReason: null,
              source: "agent",
              status: "answered",
            },
          }),
        ],
      });
      const data = dataOf(await run(context, [reset("agent")], 1));
      expect(data.brief.items.location.status).toBe("open");
    });
  });

  it("lets the Role Brain replace its own earlier answer", async () => {
    const earlier = withBrain({
      sourcingBriefVersions: [
        stored({
          location: {
            answer: {
              any: true,
              countryCodes: [],
              places: [],
              relocationOk: null,
              workMode: "any",
            },
            citations: [
              {
                ordinal: 0,
                roleBrainVersionId: brainVersion,
                section: "location_rule",
              },
            ],
            skipReason: null,
            source: "role_brain",
            status: "answered",
          },
        }),
      ],
    });
    const data = dataOf(
      await run(
        earlier.context,
        [fromBrain("location", germany, locationLine)],
        1,
      ),
    );
    expect(data.brief.items.location.citations).toEqual([
      {
        ordinal: 1,
        roleBrainVersionId: brainVersion,
        section: "location_rule",
      },
    ]);
  });

  it("pins a brief that rests on no Role Brain line to the current version, and refuses to move one that does", async () => {
    const oldVersion = testUuid(9300);
    const empty = emptySourcingBrief(oldVersion);
    const repinned = withBrain({
      sourcingBriefVersions: [{ briefJson: empty, source: "member" }],
    });
    const data = dataOf(
      await run(
        repinned.context,
        [fromBrain("location", germany, locationLine)],
        1,
      ),
    );
    expect(data.brief.roleBrainVersionId).toBe(brainVersion);

    const citedOld = emptySourcingBrief(oldVersion);
    const held = withBrain({
      sourcingBriefVersions: [
        {
          briefJson: {
            ...citedOld,
            items: {
              ...citedOld.items,
              seniority: {
                answer: {
                  any: true,
                  leadsTeam: null,
                  levels: [],
                  maxYears: null,
                  minYears: null,
                },
                citations: [
                  {
                    ordinal: 0,
                    roleBrainVersionId: oldVersion,
                    section: "seniority",
                  },
                ],
                skipReason: null,
                source: "role_brain",
                status: "answered",
              },
            },
          },
          source: "agent",
        },
      ],
    });
    const refused = await run(
      held.context,
      [fromBrain("location", germany, locationLine)],
      1,
    );
    expect(refused.result).toMatchObject({
      code: "invalid_input",
      reason: "citation_wrong_version",
    });
    expect(held.ports.briefSaves).toHaveLength(0);
  });

  it("refuses a Role Brain answer while the Role Brain is not approved", async () => {
    const { context, ports } = withBrain({
      briefs: [
        {
          companyBrainItems: [],
          jobDescriptionText: null,
          roleBrainItems,
          roleBrainState: "changed_since_approval",
          roleId: ids.roleA1,
        },
      ],
    });
    expect(
      (await run(context, [fromBrain("location", germany, locationLine)]))
        .result,
    ).toMatchObject({
      code: "state_conflict",
      reason: "role_brain_changed_since_approval",
    });
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("asks a Member's must-have list that includes a Role Brain line for a citation", async () => {
    const mustHaves = (citations: Overrides | null) =>
      change(
        "must_haves",
        "answered",
        {
          mustHaves: [
            { origin: "member", text: "Knows our stack" },
            { origin: "role_brain", text: "Led a payments or ledger team." },
          ],
        },
        {
          roleBrainCitations: citations === null ? null : [citations],
        },
      );
    const missing = withBrain();
    expect(
      (await run(missing.context, [mustHaves(null)])).result,
    ).toMatchObject({ reason: "citation_missing" });
    const ok = withBrain();
    const data = dataOf(
      await run(ok.context, [mustHaves({ ordinal: 0, section: "must_have" })]),
    );
    expect(data.brief.items.must_haves.source).toBe("member");
    expect(data.brief.items.must_haves.citations).toEqual([
      { ordinal: 0, roleBrainVersionId: brainVersion, section: "must_have" },
    ]);
  });

  it("clears a waiting card only once every item on it is answered or skipped", async () => {
    const base = stored({});
    const card = {
      kind: "card" as const,
      questions: (["location", "seniority"] as const).map((itemKey) =>
        sourcingBriefQuestionSchema.parse({
          itemKey,
          kind: "choice",
          options: [
            {
              answer:
                itemKey === "location"
                  ? {
                      any: true,
                      countryCodes: [],
                      places: [],
                      relocationOk: null,
                      workMode: "any",
                    }
                  : {
                      any: true,
                      leadsTeam: null,
                      levels: [],
                      maxYears: null,
                      minYears: null,
                    },
              label: "Any",
              recommended: true,
            },
          ],
          recommendedFrom: { source: "agent" },
          text: "Question?",
        }),
      ),
      toolCallId: testUuid(9990),
      turnId: testUuid(9991),
    };
    const { context } = withBrain({
      sourcingBriefVersions: [
        { ...base, briefJson: { ...base.briefJson, pendingQuestion: card } },
      ],
    });
    const first = dataOf(
      await run(context, [change("location", "unknown", null)], 1),
    );
    expect(first.brief.pendingQuestion).not.toBeNull();
    expect(first.readiness).toMatchObject({
      blockers: ["question_waiting"],
      ready: false,
    });
    const second = dataOf(
      await run(context, [change("seniority", "skipped", null)], 2),
    );
    expect(second.brief.pendingQuestion).toBeNull();
    expect(second.readiness).toMatchObject({ blockers: [], ready: true });
  });

  it("tells the model what waits and what is left to ask", async () => {
    const base = stored({});
    const { context } = withBrain({
      sourcingBriefVersions: [
        {
          ...base,
          briefJson: {
            ...base.briefJson,
            askedQuestionCount: 3,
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
    const out = await run(context, [change("seniority", "unknown", null)], 1);
    expect(out.model).toMatchObject({
      notReadyBecause: ["question_waiting"],
      questionsLeft: 3,
      ready: false,
      waitingOn: ["location"],
    });
    expect(
      new TextEncoder().encode(JSON.stringify(out.model)).length,
    ).toBeLessThanOrEqual(modelOutputByteLimit);
  });
});

describe("sourcing_update_brief over a stored version 1 brief", () => {
  const anyLocationItem = answered({
    any: true,
    countryCodes: [],
    places: [],
    relocationOk: null,
    workMode: "any" as const,
  });

  /** The stored row as version 1 wrote it. */
  function storedAsV1(items: Partial<SourcingBrief["items"]>) {
    const { briefJson, source } = stored(items);
    const v1Items = Object.fromEntries(
      Object.entries(briefJson.items)
        .filter(([key]) => key !== "company_type")
        .map(([key, item]) => [
          key,
          Object.fromEntries(
            Object.entries(item).filter(
              ([field]) => field !== "citations" && field !== "skipReason",
            ),
          ),
        ]),
    );
    return {
      briefJson: {
        items: v1Items,
        pendingQuestion: null,
        roleBrainVersionId: briefJson.roleBrainVersionId,
        schemaVersion: 1,
      } as never,
      source,
    };
  }

  it("stores a version 2 row and draws no change when the item it answers was open", async () => {
    const { context, ports } = setup({
      sourcingBriefVersions: [storedAsV1({ location: anyLocationItem })],
    });
    const data = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([change("seniority", "answered", anyAnswer)], 1),
      ),
    );
    expect(data.versionNumber).toBe(2);
    expect("change" in data).toBe(false);
    expect(ports.sourcingBriefVersions.at(-1)?.briefJson.schemaVersion).toBe(2);
    expect(data.brief.items.location.answer).toEqual(anyLocationItem.answer);
  });

  it("reports a restatement as replayed at the stored version and writes nothing", async () => {
    const { context, ports } = setup({
      sourcingBriefVersions: [storedAsV1({ location: anyLocationItem })],
    });
    const run = await call(
      "sourcing_update_brief",
      context,
      update([change("location", "answered", anyAnswer)], 1),
    );
    expect(run.result).toMatchObject({ replayed: true, status: "ok" });
    const data = dataOf(run);
    expect(data.versionNumber).toBe(1);
    expect("change" in data).toBe(false);
    expect(ports.sourcingBriefVersions).toHaveLength(1);
    expect(ports.briefSaves).toHaveLength(0);
  });
});
