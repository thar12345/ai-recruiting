import { describe, expect, it } from "vitest";

import {
  agentToolCatalogue,
  runtimeGates,
  strictModelSchemaProblems,
  toModelJsonSchema,
  type ToolContext,
} from "@provena/agent-tools";
import {
  emptySourcingBrief,
  sourcingQuestionItemResultSchema,
  type SourcingBrief,
} from "@provena/contracts";

import {
  FakeAgentToolPorts,
  agentToolContext,
  agentToolFakeIds as ids,
  testUuid,
  type AgentToolFakeOptions,
} from "../src/index.js";

const tool = agentToolCatalogue.find(
  (candidate) => candidate.name === "sourcing_ask_question",
)!;
const inRole = { companyId: ids.companyA, roleId: ids.roleA1 };

function setup(options: AgentToolFakeOptions = {}) {
  const ports = new FakeAgentToolPorts(options);
  return { context: agentToolContext({ ports, scope: inRole }), ports };
}
const run = (context: ToolContext, input: unknown) =>
  tool.execute(context, input, { openGates: runtimeGates });

const ask = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "location",
  roleId: ids.roleA1,
  suggestions: [
    { label: "United States", providerCompanyId: null },
    { label: "Remote", providerCompanyId: null },
  ],
  whyAsking: "Where the person lives decides who can be found.",
  ...overrides,
});

function stored(items: Partial<SourcingBrief["items"]>, pending = false) {
  const empty = emptySourcingBrief(testUuid(9412));
  return {
    briefJson: {
      ...empty,
      items: { ...empty.items, ...items },
      pendingQuestion: pending
        ? {
            itemKey: "location" as const,
            kind: "item" as const,
            toolCallId: testUuid(9990),
            turnId: ids.turnId,
          }
        : null,
    },
    source: "agent" as const,
  };
}

const answered = <A>(answer: A, source = "member" as const) => ({
  answer,
  citations: [],
  skipReason: null,
  source,
  status: "answered" as const,
});
const anyCompanies = answered({
  any: true,
  companies: [],
  description: null,
  quantifier: "any" as const,
});

const roleBrain = (
  sections: readonly string[],
  state:
    | "absent"
    | "approved"
    | "changed_since_approval"
    | "not_approved" = "approved",
) => ({
  briefs: [
    {
      companyBrainItems: [],
      jobDescriptionText: null,
      roleBrainItems: sections.map((section) => ({
        section,
        text: "Synthetic text.",
      })),
      roleBrainState: state,
      roleId: ids.roleA1,
    },
  ],
});

function dataOf(outcome: Awaited<ReturnType<typeof run>>) {
  if (outcome.result.status !== "ok") {
    throw new Error(`Expected ok, got ${JSON.stringify(outcome.result)}.`);
  }
  return sourcingQuestionItemResultSchema.parse(outcome.result.data);
}

describe("sourcing_ask_question", () => {
  it("is an internal_edit Role tool with a strict-mode input schema", () => {
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "sourcing_question",
      scope: "role",
      tier: "internal_edit",
    });
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
  });

  it("asks a question, records it as the pending one and returns the card", async () => {
    const { context, ports } = setup();
    const outcome = await run(context, ask());
    const data = dataOf(outcome);
    expect(data).toMatchObject({
      itemKey: "location",
      progress: { aboutTotal: 6, questionNumber: 1 },
      required: false,
      roleId: ids.roleA1,
      skippable: true,
      toolCallId: ids.toolCallId,
      versionNumber: 1,
      whyAsking: "Where the person lives decides who can be found.",
    });
    expect(data.suggestions).toEqual([
      { label: "United States", providerCompanyId: null },
      { label: "Remote", providerCompanyId: null },
    ]);
    expect(ports.sourcingBriefVersions).toHaveLength(1);
    expect(ports.sourcingBriefVersions[0]?.briefJson.pendingQuestion).toEqual({
      itemKey: "location",
      kind: "item",
      toolCallId: ids.toolCallId,
      turnId: ids.turnId,
    });
    expect(ports.briefSaves[0]).toMatchObject({
      source: "agent",
      toolCallId: ids.toolCallId,
    });
    expect(outcome.model).toEqual({
      asked: "location",
      progress: { aboutTotal: 6, questionNumber: 1 },
      required: false,
      skippable: true,
    });
  });

  it("marks an optional item skippable and takes no suggestions", async () => {
    const { context } = setup();
    const data = dataOf(
      await run(context, ask({ itemKey: "compensation", suggestions: null })),
    );
    expect(data).toMatchObject({
      required: false,
      skippable: true,
      suggestions: [],
    });
  });

  it("refuses an item that is already answered", async () => {
    const { context, ports } = setup({
      sourcingBriefVersions: [
        stored({
          location: answered({
            any: true,
            countryCodes: [],
            places: [],
            relocationOk: null,
            workMode: "any" as const,
          }),
        }),
      ],
    });
    const outcome = await run(context, ask());
    expect(outcome.result).toMatchObject({
      code: "state_conflict",
      reason: "item_answered",
    });
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("asks again about a skipped item", async () => {
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          compensation: {
            answer: null,
            citations: [],
            skipReason: "no_preference",
            source: "member",
            status: "skipped",
          },
        }),
      ],
    });
    expect(
      (await run(context, ask({ itemKey: "compensation", suggestions: null })))
        .result.status,
    ).toBe("ok");
  });

  it("refuses a second question in the same turn, and replaces a question from an earlier one", async () => {
    const sameTurn = setup({ sourcingBriefVersions: [stored({}, true)] });
    expect(
      (await run(sameTurn.context, ask({ itemKey: "seniority" }))).result,
    ).toMatchObject({ reason: "question_already_asked" });

    const earlier = stored({});
    const { context, ports } = setup({
      sourcingBriefVersions: [
        {
          ...earlier,
          briefJson: {
            ...earlier.briefJson,
            pendingQuestion: {
              itemKey: "location" as const,
              kind: "item" as const,
              toolCallId: testUuid(9990),
              turnId: testUuid(9991),
            },
          },
        },
      ],
    });
    const data = dataOf(await run(context, ask({ itemKey: "seniority" })));
    expect(data.itemKey).toBe("seniority");
    expect(
      ports.sourcingBriefVersions.at(-1)?.briefJson.pendingQuestion,
    ).toMatchObject({
      itemKey: "seniority",
      turnId: ids.turnId,
    });
  });

  it("refuses when nothing is left to ask", async () => {
    const location = answered({
      any: true,
      countryCodes: [],
      places: [],
      relocationOk: null,
      workMode: "any" as const,
    });
    const seniority = answered({
      any: true,
      leadsTeam: null,
      levels: [],
      maxYears: null,
      minYears: null,
    });
    const { context } = setup({
      sourcingBriefVersions: [
        stored({
          company_type: {
            answer: null,
            citations: [],
            skipReason: "no_preference",
            source: "member",
            status: "skipped",
          },
          compensation: {
            answer: null,
            citations: [],
            skipReason: "no_preference",
            source: "member",
            status: "skipped",
          },
          excluded_companies: anyCompanies,
          location,
          must_haves: {
            answer: null,
            citations: [],
            skipReason: "no_preference",
            source: "member",
            status: "skipped",
          },
          seniority,
          target_companies: anyCompanies,
        }),
      ],
    });
    expect(
      (await run(context, ask({ itemKey: "compensation", suggestions: null })))
        .result,
    ).toMatchObject({ reason: "brief_ready_no_open_items" });
  });

  it("asks about an item an approved Role Brain answers, for the Member to confirm", async () => {
    const covered: readonly [string, string][] = [
      ["location", "location_rule"],
      ["seniority", "seniority"],
      ["compensation", "salary_band"],
      ["target_companies", "target_company"],
    ];
    for (const [itemKey, section] of covered) {
      const { context, ports } = setup(roleBrain([section]));
      const outcome = await run(context, ask({ itemKey, suggestions: null }));
      expect(outcome.result.status, itemKey).toBe("ok");
      expect(ports.briefSaves, itemKey).toHaveLength(1);
    }
  });

  it.each([
    ["absent", "role_brain_not_extracted"],
    ["not_approved", "role_brain_not_approved"],
    ["changed_since_approval", "role_brain_changed_since_approval"],
  ] as const)(
    "refuses to ask while the Role Brain is %s, even where it covers the item, and saves nothing",
    async (state, reason) => {
      for (const options of [
        roleBrain([], state),
        roleBrain(["location_rule"], state),
      ]) {
        const { context, ports } = setup(options);
        expect((await run(context, ask())).result).toEqual({
          code: "state_conflict",
          reason,
          status: "refused",
        });
        expect(ports.briefSaves).toHaveLength(0);
      }
    },
  );

  it("refuses age or gender wording in the reason or a suggestion", async () => {
    const { context, ports } = setup();
    for (const input of [
      ask({ whyAsking: "Younger people adapt faster." }),
      ask({ suggestions: [{ label: "Women only", providerCompanyId: null }] }),
      ask({ whyAsking: "  " }),
    ]) {
      expect((await run(context, input)).result).toMatchObject({
        code: "invalid_input",
        reason: "protected_or_empty_text",
      });
    }
    expect(ports.briefSaves).toHaveLength(0);
  });

  it("holds company suggestions to the companies this chat looked up, and writes their names", async () => {
    const grounded = [{ name: "Acme Corporation", providerCompanyId: "exa-1" }];
    const { context } = setup({ groundedCompanies: grounded });
    const data = dataOf(
      await run(
        context,
        ask({
          itemKey: "target_companies",
          suggestions: [{ label: "acme (guess)", providerCompanyId: "exa-1" }],
        }),
      ),
    );
    expect(data.suggestions).toEqual([
      { label: "Acme Corporation", providerCompanyId: "exa-1" },
    ]);

    const invented = setup({ groundedCompanies: grounded });
    expect(
      (
        await run(
          invented.context,
          ask({
            itemKey: "target_companies",
            suggestions: [{ label: "Invented", providerCompanyId: "exa-9" }],
          }),
        )
      ).result,
    ).toMatchObject({ code: "invalid_input", reason: "company_ungrounded" });
    expect(invented.ports.briefSaves).toHaveLength(0);

    expect(
      (
        await run(
          setup().context,
          ask({
            itemKey: "excluded_companies",
            suggestions: [{ label: "No id", providerCompanyId: null }],
          }),
        )
      ).result,
    ).toMatchObject({ reason: "company_suggestion_needs_id" });
  });

  it("refuses a company id on a suggestion for another item", async () => {
    const { context } = setup({
      groundedCompanies: [{ name: "Acme", providerCompanyId: "exa-1" }],
    });
    expect(
      (
        await run(
          context,
          ask({ suggestions: [{ label: "Acme", providerCompanyId: "exa-1" }] }),
        )
      ).result,
    ).toMatchObject({ reason: "suggestion_not_for_item" });
  });

  it("maps a refusal of the grounded read and of the save", async () => {
    const lookup = setup({
      scenarios: { loadAgentConversationGroundedCompanies: "not_found" },
    });
    expect(
      (
        await run(
          lookup.context,
          ask({
            itemKey: "target_companies",
            suggestions: [{ label: "Acme", providerCompanyId: "exa-1" }],
          }),
        )
      ).result,
    ).toMatchObject({ code: "not_found" });
    const conflict = setup({
      scenarios: { saveAgentSourcingBrief: "conflict" },
    });
    expect((await run(conflict.context, ask())).result).toMatchObject({
      reason: "stale_version",
      status: "conflict",
    });
  });

  it("refuses a Role other than the focus and an input outside the schema", async () => {
    const { context } = setup();
    expect(
      (await run(context, ask({ roleId: ids.roleA2 }))).result,
    ).toMatchObject({ reason: "role_outside_focus" });
    for (const input of [
      ask({ itemKey: "salary" }),
      ask({ suggestions: [] }),
      ask({
        suggestions: Array.from({ length: 7 }, () => ({
          label: "x",
          providerCompanyId: null,
        })),
      }),
      ask({ whyAsking: "w".repeat(161) }),
      { ...ask(), extra: 1 },
    ]) {
      expect((await run(context, input)).result).toMatchObject({
        code: "invalid_input",
        status: "refused",
      });
    }
  });
});
