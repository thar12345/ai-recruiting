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
});

type Overrides = Readonly<Record<string, unknown>>;

function change(
  item: string,
  status: "answered" | "open" | "skipped",
  answer: Overrides | null,
  extra: Overrides = {},
) {
  return {
    answer: answer === null ? null : { ...emptyAnswer, ...answer },
    educationRequiredBy: null,
    item,
    origin: "member",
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

  it("reads it as version 2 and shows the model what it showed for version 1: seven items, no new fields", async () => {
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
      "openRequiredItems",
      "pendingQuestion",
      "progress",
      "ready",
      "roleId",
      "truncated",
      "versionNumber",
    ]);
    const model = run.model as {
      items: Record<string, Record<string, unknown>>;
      pendingQuestion: unknown;
    };
    expect(Object.keys(model.items).sort()).toEqual([
      "compensation",
      "education",
      "excluded_companies",
      "location",
      "must_haves",
      "seniority",
      "target_companies",
    ]);
    for (const item of Object.values(model.items)) {
      expect(item).not.toHaveProperty("citations");
      expect(item).not.toHaveProperty("skipReason");
    }
    expect(model.pendingQuestion).toBe("seniority");
  });

  it("names the first question of a pending card, and no item the brief does not ask", async () => {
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
      return (run.model as { pendingQuestion: unknown }).pendingQuestion;
    };
    expect(await pendingOf(card(["location", "company_type"]))).toBe(
      "location",
    );
    expect(await pendingOf(card(["company_type", "location"]))).toBe(
      "location",
    );
    expect(await pendingOf(card(["company_type"]))).toBeNull();
  });
});

describe("sourcing_get_brief", () => {
  it("reads an empty brief at version 0 with the four required items open", async () => {
    const { context } = setup();
    const run = await call("sourcing_get_brief", context, {
      roleId: ids.roleA1,
    });
    const data = dataOf(run);
    expect(data).toMatchObject({
      briefId: null,
      progress: { aboutTotal: 6, questionNumber: 1 },
      readiness: {
        openRequiredItems: [
          "target_companies",
          "excluded_companies",
          "location",
          "seniority",
        ],
        ready: false,
      },
      roleId: ids.roleA1,
      source: null,
      versionNumber: 0,
    });
    expect(data.brief.roleBrainVersionId).toBe(testUuid(9412));
    expect(run.model).toMatchObject({
      ready: false,
      versionNumber: 0,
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
    expect(data.readiness.openRequiredItems).not.toContain("location");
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
    expect(data.readiness.openRequiredItems).toEqual([
      "target_companies",
      "excluded_companies",
      "seniority",
    ]);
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

  it("refuses to skip a required item and skips an optional one", async () => {
    const { context, ports } = setup();
    const refused = await call(
      "sourcing_update_brief",
      context,
      update([change("location", "skipped", null)]),
    );
    expect(refused.result).toMatchObject({
      code: "invalid_input",
      reason: "required_item_cannot_be_skipped",
    });
    expect(ports.briefSaves).toHaveLength(0);
    const skipped = dataOf(
      await call(
        "sourcing_update_brief",
        context,
        update([change("compensation", "skipped", null)]),
      ),
    );
    expect(skipped.brief.items.compensation).toEqual({
      answer: null,
      citations: [],
      skipReason: "no_preference",
      source: "member",
      status: "skipped",
    });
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
        "member_answer_required",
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

  it("refuses target companies a Brain gave until the Member gives them", async () => {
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
      [{ origin: "role_brain" }, "member_answer_required"],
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

  it("tells the model each item's answer fields and that only the Member answers", () => {
    const tool = agentToolCatalogue.find(
      (candidate) => candidate.name === "sourcing_update_brief",
    )!;
    expect(tool.description).toContain(
      "location uses any, countryCodes, places, relocationOk, workMode",
    );
    expect(tool.description).toContain(
      "compensation uses currency, max, min, note",
    );
    expect(tool.description).toContain(
      "education uses any, degreeLevels, fields, schools",
    );
    expect(tool.description).toContain(
      "for education it means no education requirement",
    );
    expect(tool.description).toContain(
      'compensation and must_haves have no any: their "no preference" is status skipped',
    );
    expect(tool.description).toContain(
      "An answered or skipped item needs origin member",
    );
    expect(tool.description).toContain(
      "educationRequiredBy and roleBrainOrdinal belong to the education item only",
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
          update([entry("role_brain")]),
        )
      ).result,
    ).toMatchObject({ reason: "member_answer_required" });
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
    expect(data.readiness.openRequiredItems).toContain("education");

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
    expect(off.readiness.openRequiredItems).not.toContain("education");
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
      expect(data.readiness.openRequiredItems).not.toContain("education");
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
