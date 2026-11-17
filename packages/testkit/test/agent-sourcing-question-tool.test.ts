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
  sourcingBriefPendingQuestionSchema,
  sourcingQuestionCardResultSchema,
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

const roleBrainVersionId = testUuid(9412);

function setup(options: AgentToolFakeOptions = {}) {
  const ports = new FakeAgentToolPorts(options);
  return { context: agentToolContext({ ports, scope: inRole }), ports };
}
const run = (context: ToolContext, input: unknown) =>
  tool.execute(context, input, { openGates: runtimeGates });

/** An option's answer text: the JSON of only the item's own fields. */
const flat = (fields: Record<string, unknown>) => JSON.stringify(fields);

const from = (
  source: "agent" | "company_brain" | "job_description" | "role_brain",
  section: string | null = null,
  roleBrainOrdinal: number | null = null,
) => ({ roleBrainOrdinal, section, source });

const choiceOption = (
  label: string,
  answerJson: string | null,
  recommended = false,
) => ({ answerJson, label, providerCompanyId: null, recommended });

const companyOption = (
  providerCompanyId: string | null,
  label: string,
  recommended = false,
) => ({ answerJson: null, label, providerCompanyId, recommended });

const seniorityQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "seniority",
  options: [
    choiceOption("3-5 years", flat({ maxYears: 5, minYears: 3 })),
    choiceOption("5-8 years", flat({ maxYears: 8, minYears: 5 }), true),
  ],
  quantifier: null,
  recommendedFrom: from("agent"),
  text: "How many years of experience?",
  ...overrides,
});

const companiesQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "target_companies",
  options: [
    companyOption("stripe-com", "stripe (guess)", true),
    companyOption("plaid-com", "Plaid", true),
    companyOption("brex-com", "Brex"),
  ],
  quantifier: "any",
  recommendedFrom: from("agent"),
  text: "Which companies should I look at?",
  ...overrides,
});

const typeQuestion = (overrides: Record<string, unknown> = {}) => ({
  itemKey: "company_type",
  options: [
    choiceOption(
      "Fintech, Series B+",
      flat({
        fundingStages: ["series_b", "series_c"],
        industries: ["Fintech"],
      }),
      true,
    ),
    choiceOption("Any", flat({ any: true })),
  ],
  quantifier: null,
  recommendedFrom: from("role_brain", "target_background", 0),
  text: "What kind of companies?",
  ...overrides,
});

const ask = (
  questions: readonly unknown[] = [seniorityQuestion()],
  overrides: Record<string, unknown> = {},
) => ({ questions, roleId: ids.roleA1, ...overrides });

const grounded = [
  { name: "Stripe", providerCompanyId: "stripe-com" },
  { name: "Plaid", providerCompanyId: "plaid-com" },
  { name: "Brex", providerCompanyId: "brex-com" },
];

function stored(
  items: Partial<SourcingBrief["items"]>,
  pending: unknown = null,
  askedQuestionCount = 0,
) {
  const empty = emptySourcingBrief(roleBrainVersionId);
  return {
    briefJson: {
      ...empty,
      askedQuestionCount,
      items: { ...empty.items, ...items },
      pendingQuestion: pending as SourcingBrief["pendingQuestion"],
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

const itemPending = (turnId: string) => ({
  itemKey: "location" as const,
  kind: "item" as const,
  toolCallId: testUuid(9990),
  turnId,
});

/** The Role Brain, Company Brain and job description of the Role in focus. */
const brains = (
  options: Readonly<{
    company?: readonly string[];
    jobDescription?: boolean;
    role?: readonly string[];
    state?: "absent" | "approved" | "changed_since_approval" | "not_approved";
  }> = {},
) => ({
  briefs: [
    {
      companyBrainItems: (options.company ?? []).map((section) => ({
        section,
        text: "Synthetic text.",
      })),
      jobDescriptionText:
        options.jobDescription === true ? "Synthetic job description." : null,
      roleBrainItems: (options.role ?? []).map((section) => ({
        section,
        text: "Synthetic text.",
      })),
      roleBrainState: options.state ?? "approved",
      roleId: ids.roleA1,
    },
  ],
});

function dataOf(outcome: Awaited<ReturnType<typeof run>>) {
  if (outcome.result.status !== "ok") {
    throw new Error(`Expected ok, got ${JSON.stringify(outcome.result)}.`);
  }
  return sourcingQuestionCardResultSchema.parse(outcome.result.data);
}

const refusal = (outcome: Awaited<ReturnType<typeof run>>) =>
  outcome.result.status === "refused"
    ? { code: outcome.result.code, reason: outcome.result.reason }
    : { status: outcome.result.status };

const invalid = (reason: string) => ({ code: "invalid_input", reason });
const conflict = (reason: string) => ({ code: "state_conflict", reason });

describe("sourcing_ask_question", () => {
  it("is an internal_edit Role tool at version 2 with a strict-mode input schema", () => {
    expect(tool).toMatchObject({
      gates: [],
      personalData: "none",
      resultKind: "sourcing_question",
      scope: "role",
      tier: "internal_edit",
      version: 2,
    });
    expect(strictModelSchemaProblems(toModelJsonSchema(tool))).toEqual([]);
  });

  describe("asking a card", () => {
    const threeQuestions = () => [
      companiesQuestion({
        recommendedFrom: from("company_brain", "competitor"),
      }),
      typeQuestion(),
      seniorityQuestion({ recommendedFrom: from("job_description") }),
    ];
    const withBrains = () => ({
      ...brains({
        company: ["competitor"],
        jobDescription: true,
        role: ["target_background"],
      }),
      groundedCompanies: grounded,
    });

    it("records three questions as the pending card and returns it with grounded names and citations", async () => {
      const { context, ports } = setup(withBrains());
      const outcome = await run(context, ask(threeQuestions()));
      const data = dataOf(outcome);

      expect(data).toMatchObject({
        kind: "card",
        roleId: ids.roleA1,
        toolCallId: ids.toolCallId,
        versionNumber: 1,
      });
      expect(data.questions.map((entry) => entry.itemKey)).toEqual([
        "target_companies",
        "company_type",
        "seniority",
      ]);
      expect(data.questions.map((entry) => entry.required)).toEqual([
        false,
        false,
        false,
      ]);
      const [companies, companyType, seniority] = data.questions;
      expect(companies).toMatchObject({
        kind: "companies",
        options: [
          {
            label: "Stripe",
            providerCompanyId: "stripe-com",
            recommended: true,
          },
          { label: "Plaid", providerCompanyId: "plaid-com", recommended: true },
          { label: "Brex", providerCompanyId: "brex-com", recommended: false },
        ],
        quantifier: "any",
        recommendedFrom: { section: "competitor", source: "company_brain" },
      });
      expect(companyType).toMatchObject({
        kind: "choice",
        recommendedFrom: {
          citation: {
            ordinal: 0,
            roleBrainVersionId,
            section: "target_background",
          },
          section: "target_background",
          source: "role_brain",
        },
      });
      expect(companyType?.options[0]).toMatchObject({
        answer: {
          any: false,
          fundingStages: ["series_b", "series_c"],
          industries: ["Fintech"],
        },
        recommended: true,
      });
      expect(seniority?.recommendedFrom).toEqual({
        source: "job_description",
      });

      const [version] = ports.sourcingBriefVersions;
      expect(version?.briefJson.askedQuestionCount).toBe(3);
      expect(version?.briefJson.pendingQuestion).toEqual({
        kind: "card",
        questions: data.questions.map((entry) =>
          Object.fromEntries(
            Object.entries(entry).filter(([key]) => key !== "required"),
          ),
        ),
        toolCallId: ids.toolCallId,
        turnId: ids.turnId,
      });
      expect(
        sourcingBriefPendingQuestionSchema.safeParse(
          version?.briefJson.pendingQuestion,
        ).success,
      ).toBe(true);
      expect(ports.briefSaves[0]).toMatchObject({
        source: "agent",
        toolCallId: ids.toolCallId,
      });
      expect(outcome.model).toEqual({
        asked: ["target_companies", "company_type", "seniority"],
        versionNumber: 1,
      });
    });

    it("asks one question about an item a Brain answers, for the Member to confirm", async () => {
      const { context } = setup();
      expect(
        dataOf(await run(context, ask())).questions.map(
          (entry) => entry.itemKey,
        ),
      ).toEqual(["seniority"]);
    });

    it("replaces a card or an item question from an earlier turn", async () => {
      const earlier = setup({
        sourcingBriefVersions: [stored({}, itemPending(testUuid(9991)), 1)],
      });
      expect(
        dataOf(await run(earlier.context, ask())).questions[0]?.itemKey,
      ).toBe("seniority");
      expect(
        earlier.ports.sourcingBriefVersions.at(-1)?.briefJson,
      ).toMatchObject({
        askedQuestionCount: 2,
        pendingQuestion: { kind: "card", turnId: ids.turnId },
      });
    });
  });

  describe("refusals", () => {
    it("refuses a second card in the same turn, of either form", async () => {
      for (const pending of [
        itemPending(ids.turnId),
        {
          kind: "card",
          questions: [
            {
              itemKey: "seniority",
              kind: "choice",
              options: [
                {
                  answer: {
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
              text: "How senior?",
            },
          ],
          toolCallId: testUuid(9990),
          turnId: ids.turnId,
        },
      ]) {
        const { context, ports } = setup({
          sourcingBriefVersions: [stored({}, pending)],
        });
        expect(refusal(await run(context, ask([companiesQuestion()])))).toEqual(
          conflict("question_already_asked"),
        );
        expect(ports.briefSaves).toHaveLength(0);
      }
    });

    it("counts the questions asked and refuses a card that would pass six", async () => {
      const five = setup({ sourcingBriefVersions: [stored({}, null, 5)] });
      expect(dataOf(await run(five.context, ask())).questions).toHaveLength(1);
      expect(
        five.ports.sourcingBriefVersions.at(-1)?.briefJson.askedQuestionCount,
      ).toBe(6);

      const spent = setup({ sourcingBriefVersions: [stored({}, null, 5)] });
      expect(
        refusal(
          await run(
            spent.context,
            ask([
              seniorityQuestion(),
              typeQuestion({ recommendedFrom: from("agent") }),
            ]),
          ),
        ),
      ).toEqual(conflict("question_limit_reached"));
      expect(spent.ports.briefSaves).toHaveLength(0);

      const six = setup({ sourcingBriefVersions: [stored({}, null, 6)] });
      expect(refusal(await run(six.context, ask()))).toEqual(
        conflict("question_limit_reached"),
      );
    });

    it("refuses a card of no questions, of four, and a question of no or seven options", async () => {
      const { context, ports } = setup();
      const options = (count: number) =>
        Array.from({ length: count }, (_, index) =>
          choiceOption(
            `${String(index + 3)} years`,
            flat({ minYears: index + 3 }),
            index === 0,
          ),
        );
      for (const input of [
        ask([]),
        ask([
          seniorityQuestion(),
          typeQuestion({ recommendedFrom: from("agent") }),
          companiesQuestion(),
          seniorityQuestion({ itemKey: "location" }),
        ]),
        ask([seniorityQuestion({ options: [] })]),
        ask([seniorityQuestion({ options: options(7) })]),
      ]) {
        expect((await run(context, input)).result).toMatchObject({
          code: "invalid_input",
          status: "refused",
        });
      }
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a choice question without exactly one recommended answer, and company questions with none", async () => {
      const { context } = setup({ groundedCompanies: grounded });
      const none = [
        choiceOption("3-5 years", flat({ maxYears: 5, minYears: 3 })),
        choiceOption("5-8 years", flat({ maxYears: 8, minYears: 5 })),
      ];
      const two = none.map((entry) => ({ ...entry, recommended: true }));
      for (const options of [none, two]) {
        expect(
          refusal(await run(context, ask([seniorityQuestion({ options })]))),
        ).toEqual(invalid("recommendation_count"));
      }
      expect(
        refusal(
          await run(
            context,
            ask([
              companiesQuestion({
                options: [
                  companyOption("stripe-com", "Stripe"),
                  companyOption("plaid-com", "Plaid"),
                ],
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("recommendation_count"));
    });

    it("names the limit a too-long question or choice label passes, and saves nothing", async () => {
      const { context, ports } = setup({ groundedCompanies: grounded });
      expect(
        refusal(
          await run(
            context,
            ask([seniorityQuestion({ text: "a".repeat(201) })]),
          ),
        ),
      ).toEqual(invalid("question_text_over_200_characters"));
      expect(
        refusal(
          await run(
            context,
            ask([
              seniorityQuestion({
                options: [
                  choiceOption("x".repeat(101), flat({ minYears: 5 }), true),
                ],
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("option_label_over_100_characters"));
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a location option that names places without their country", async () => {
      const { context, ports } = setup({ groundedCompanies: grounded });
      expect(
        refusal(
          await run(
            context,
            ask([
              seniorityQuestion({
                itemKey: "location",
                options: [
                  choiceOption(
                    "New York City",
                    flat({ any: false, places: ["New York City"] }),
                    true,
                  ),
                ],
                text: "Where should candidates be?",
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("places_need_country_codes"));
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a duplicate item and a duplicate option", async () => {
      const { context } = setup({ groundedCompanies: grounded });
      expect(
        refusal(
          await run(context, ask([seniorityQuestion(), seniorityQuestion()])),
        ),
      ).toEqual(invalid("duplicate_item"));
      expect(
        refusal(
          await run(
            context,
            ask([
              seniorityQuestion({
                options: [
                  choiceOption("5-8 years", flat({ minYears: 5 }), true),
                  choiceOption("5-8 years", flat({ minYears: 6 })),
                ],
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("duplicate_option"));
      expect(
        refusal(
          await run(
            context,
            ask([
              companiesQuestion({
                options: [
                  companyOption("stripe-com", "Stripe", true),
                  companyOption("stripe-com", "Stripe again"),
                ],
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("duplicate_option"));
    });

    it("refuses an option or a quantifier that does not fit its item", async () => {
      const { context, ports } = setup({ groundedCompanies: grounded });
      const wrong = [
        // A company option with no id, or carrying an answer.
        companiesQuestion({ options: [companyOption(null, "Stripe", true)] }),
        companiesQuestion({
          options: [
            {
              ...companyOption("stripe-com", "Stripe", true),
              answerJson: flat({ any: true }),
            },
          ],
        }),
        // A choice option with an id, or with no answer.
        seniorityQuestion({
          options: [
            {
              ...choiceOption("5-8 years", flat({ minYears: 5 }), true),
              providerCompanyId: "stripe-com",
            },
          ],
        }),
        seniorityQuestion({ options: [choiceOption("5-8 years", null, true)] }),
        // A quantifier on a choice question, and none on a companies question.
        seniorityQuestion({ quantifier: "any" }),
        companiesQuestion({ quantifier: null }),
      ];
      for (const entry of wrong) {
        expect(refusal(await run(context, ask([entry])))).toEqual(
          invalid("option_not_for_item"),
        );
      }
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses an answer field the item does not use, any with details and any on an optional item", async () => {
      const { context } = setup();
      const one = (answer: string, itemKey = "seniority") =>
        ask([
          seniorityQuestion({
            itemKey,
            options: [choiceOption("Only", answer, true)],
          }),
        ]);
      expect(
        refusal(
          await run(context, one(flat({ minYears: 3, places: ["Austin"] }))),
        ),
      ).toEqual(invalid("answer_field_not_for_item"));
      expect(
        refusal(await run(context, one(flat({ any: true, minYears: 3 })))),
      ).toEqual(invalid("any_with_details"));
      expect(
        refusal(await run(context, one(flat({ any: true }), "compensation"))),
      ).toEqual(invalid("no_preference_is_a_skip"));
    });

    it("refuses answer text that is not a JSON object of the flat answer's fields", async () => {
      const { context, ports } = setup();
      for (const answerJson of [
        "not json",
        "[]",
        "null",
        '"text"',
        '{"minYears": "five"}',
        '{"unknownField": 1}',
        '{"minYears": 3, "maxYears": 999}',
      ]) {
        expect(
          refusal(
            await run(
              context,
              ask([
                seniorityQuestion({
                  options: [choiceOption("Only", answerJson, true)],
                }),
              ]),
            ),
          ),
        ).toEqual(invalid("answer_json_invalid"));
      }
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses an item the Member skipped, whichever reason, and saves nothing", async () => {
      for (const skipReason of ["no_preference", "unknown"] as const) {
        const { context, ports } = setup({
          sourcingBriefVersions: [
            stored({
              seniority: {
                answer: null,
                citations: [],
                skipReason,
                source: "member",
                status: "skipped",
              },
            }),
          ],
        });
        expect(refusal(await run(context, ask()))).toEqual(
          conflict("item_not_open"),
        );
        expect(ports.briefSaves).toHaveLength(0);
      }
    });

    it("refuses a whole card when one of its questions is about a skipped item", async () => {
      const { context, ports } = setup({
        sourcingBriefVersions: [
          stored({
            seniority: {
              answer: null,
              citations: [],
              skipReason: "no_preference",
              source: "member",
              status: "skipped",
            },
          }),
        ],
        groundedCompanies: grounded,
      });
      expect(
        refusal(
          await run(context, ask([companiesQuestion(), seniorityQuestion()])),
        ),
      ).toEqual(conflict("item_not_open"));
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses an item that is already answered", async () => {
      const { context, ports } = setup({
        sourcingBriefVersions: [
          stored({
            seniority: answered({
              any: true,
              leadsTeam: null,
              levels: [],
              maxYears: null,
              minYears: null,
            }),
          }),
        ],
      });
      expect(refusal(await run(context, ask()))).toEqual(
        conflict("item_answered"),
      );
      expect(ports.briefSaves).toHaveLength(0);
    });

    it.each([
      ["absent", "role_brain_not_extracted"],
      ["not_approved", "role_brain_not_approved"],
      ["changed_since_approval", "role_brain_changed_since_approval"],
    ] as const)(
      "refuses to ask while the Role Brain is %s, and saves nothing",
      async (state, reason) => {
        const { context, ports } = setup(
          brains({ role: ["seniority"], state }),
        );
        expect(refusal(await run(context, ask()))).toEqual(conflict(reason));
        expect(ports.briefSaves).toHaveLength(0);
      },
    );

    it("refuses age or gender wording and empty text wherever the Member would read it or a later save would trust it", async () => {
      const { context, ports } = setup();
      const inAnswer = (answer: string, itemKey: string) =>
        ask([
          seniorityQuestion({
            itemKey,
            options: [choiceOption("Only", answer, true)],
          }),
        ]);
      for (const input of [
        ask([seniorityQuestion({ text: "Younger people adapt faster." })]),
        ask([seniorityQuestion({ text: "   " })]),
        ask([
          seniorityQuestion({
            options: [choiceOption("Women only", flat({ minYears: 3 }), true)],
          }),
        ]),
        ask([
          seniorityQuestion({
            options: [choiceOption("  ", flat({ minYears: 3 }), true)],
          }),
        ]),
        inAnswer(flat({ description: "Under 30 only" }), "company_type"),
        inAnswer(flat({ places: ["Women in Austin"] }), "location"),
        inAnswer(flat({ note: "Men preferred" }), "compensation"),
        inAnswer(
          flat({ mustHaves: [{ origin: "agent", text: "Aged under 35" }] }),
          "must_haves",
        ),
        inAnswer(
          flat({ industries: ["Fintech for young people"] }),
          "company_type",
        ),
      ]) {
        expect(refusal(await run(context, input))).toEqual(
          invalid("protected_or_empty_text"),
        );
      }
      expect(ports.briefSaves).toHaveLength(0);
    });

    it("refuses a request over 14,000 bytes before it reads anything", async () => {
      const { context, ports } = setup();
      const big = ask([
        {
          itemKey: "must_haves",
          options: Array.from({ length: 6 }, (_, index) =>
            choiceOption(
              `Option ${String(index)}`,
              flat({
                mustHaves: Array.from({ length: 10 }, () => ({
                  origin: "agent",
                  text: "x".repeat(300),
                })),
              }),
              index === 0,
            ),
          ),
          quantifier: null,
          recommendedFrom: from("agent"),
          text: "Which must-haves?",
        },
      ]);
      expect(refusal(await run(context, big))).toEqual(
        invalid("request_too_large"),
      );
      expect(ports.calls).toEqual([]);
    });
  });

  it("refuses a card that would take the brief past its size limit, and saves nothing", async () => {
    const listOf = (prefix: string) =>
      answered({
        any: false,
        companies: Array.from({ length: 50 }, (_, index) => ({
          name: `${prefix}${"n".repeat(198)}`,
          providerCompanyId: `${prefix}-${String(index)}`,
        })),
        description: null,
        quantifier: "any" as const,
      });
    const { context, ports } = setup({
      sourcingBriefVersions: [
        stored({
          excluded_companies: listOf("x"),
          target_companies: listOf("t"),
        }),
      ],
    });
    const mustHaves = ask([
      {
        itemKey: "must_haves",
        options: Array.from({ length: 3 }, (_, index) =>
          choiceOption(
            `Option ${String(index)}`,
            flat({
              mustHaves: Array.from({ length: 10 }, () => ({
                origin: "agent",
                text: "m".repeat(300),
              })),
            }),
            index === 0,
          ),
        ),
        quantifier: null,
        recommendedFrom: from("agent"),
        text: "Which must-haves?",
      },
    ]);
    expect(refusal(await run(context, mustHaves))).toEqual(
      invalid("question_too_large"),
    );
    expect(ports.briefSaves).toHaveLength(0);
  });

  describe("recommendedFrom", () => {
    const refused = async (
      source: ReturnType<typeof from>,
      options: Parameters<typeof brains>[0],
    ) =>
      refusal(
        await run(
          setup(brains(options)).context,
          ask([seniorityQuestion({ recommendedFrom: source })]),
        ),
      );

    it("accepts each source that holds and stores only its own fields", async () => {
      const options = {
        company: ["competitor"],
        jobDescription: true,
        role: ["seniority"],
      };
      for (const [source, expected] of [
        [
          from("role_brain", "seniority", 0),
          {
            citation: {
              ordinal: 0,
              roleBrainVersionId,
              section: "seniority",
            },
            section: "seniority",
            source: "role_brain",
          },
        ],
        [
          from("company_brain", "competitor"),
          { section: "competitor", source: "company_brain" },
        ],
        [from("job_description"), { source: "job_description" }],
        [from("agent"), { source: "agent" }],
      ] as const) {
        const { context } = setup(brains(options));
        expect(
          dataOf(
            await run(
              context,
              ask([seniorityQuestion({ recommendedFrom: source })]),
            ),
          ).questions[0]?.recommendedFrom,
        ).toEqual(expected);
      }
    });

    it("refuses a Role Brain source without a section or an ordinal, in a Company Brain section, or for a line that does not exist", async () => {
      const options = { role: ["seniority"] };
      for (const source of [
        from("role_brain", null, 0),
        from("role_brain", "seniority", null),
        from("role_brain", "seniority", 1),
        from("role_brain", "salary_band", 0),
        from("role_brain", "competitor", 0),
      ]) {
        expect(await refused(source, options)).toEqual(
          invalid("recommendation_source_invalid"),
        );
      }
    });

    it("refuses a Company Brain source without a line in that section, with an ordinal, or in a Role Brain section", async () => {
      const options = { company: ["competitor"] };
      for (const source of [
        from("company_brain", null),
        from("company_brain", "stage_and_funding"),
        from("company_brain", "competitor", 0),
        from("company_brain", "must_have"),
      ]) {
        expect(await refused(source, options)).toEqual(
          invalid("recommendation_source_invalid"),
        );
      }
    });

    it("refuses a job description source without a job description, and fields on a job description or agent source", async () => {
      expect(await refused(from("job_description"), {})).toEqual(
        invalid("recommendation_source_invalid"),
      );
      for (const source of [
        from("job_description", "seniority"),
        from("job_description", null, 0),
        from("agent", "seniority"),
        from("agent", null, 0),
      ]) {
        expect(await refused(source, { jobDescription: true })).toEqual(
          invalid("recommendation_source_invalid"),
        );
      }
    });
  });

  describe("companies", () => {
    it("holds company options to the companies this chat looked up", async () => {
      const invented = setup({ groundedCompanies: grounded });
      expect(
        refusal(
          await run(
            invented.context,
            ask([
              companiesQuestion({
                options: [companyOption("exa-9", "Invented", true)],
              }),
            ]),
          ),
        ),
      ).toEqual(invalid("company_ungrounded"));
      expect(invented.ports.briefSaves).toHaveLength(0);

      const none = setup();
      expect(
        refusal(await run(none.context, ask([companiesQuestion()]))),
      ).toEqual(invalid("company_ungrounded"));
    });

    it("reads the lookups once for the whole card, then once more in the save that grounds the card again, and not at all without a company question", async () => {
      const withCompanies = setup({ groundedCompanies: grounded });
      await run(
        withCompanies.context,
        ask([
          companiesQuestion(),
          companiesQuestion({
            itemKey: "excluded_companies",
            options: [companyOption("brex-com", "Brex", true)],
            quantifier: "current",
          }),
        ]),
      );
      expect(
        withCompanies.ports.calls.filter(
          (call) => call === "loadAgentConversationGroundedCompanies",
        ),
      ).toHaveLength(2);

      const without = setup();
      await run(without.context, ask());
      expect(without.ports.calls).not.toContain(
        "loadAgentConversationGroundedCompanies",
      );
    });

    it("cuts a lookup's name to the length of a label", async () => {
      const longName = `Northwind ${"x".repeat(110)}`;
      expect(longName.length).toBeGreaterThan(100);
      const { context } = setup({
        groundedCompanies: [
          { name: longName, providerCompanyId: "stripe-com" },
          { name: "Plaid", providerCompanyId: "plaid-com" },
        ],
      });
      const data = dataOf(
        await run(
          context,
          ask([
            companiesQuestion({
              options: [
                companyOption("stripe-com", "stripe (guess)", true),
                companyOption("plaid-com", "Plaid"),
              ],
            }),
          ]),
        ),
      );
      const [first] = data.questions;
      expect(first?.options[0]?.label).toBe(longName.slice(0, 100).trim());
      expect(first?.options[0]?.label.length).toBeLessThanOrEqual(100);
    });

    it("maps a refusal of the grounded read", async () => {
      const { context } = setup({
        scenarios: { loadAgentConversationGroundedCompanies: "not_found" },
      });
      expect(
        (await run(context, ask([companiesQuestion()]))).result,
      ).toMatchObject({ code: "not_found" });
    });
  });

  describe("the save and the input", () => {
    it("reports a stale version, and refuses a Role other than the focus and an input outside the schema", async () => {
      const stale = setup({
        scenarios: { saveAgentSourcingBrief: "conflict" },
      });
      expect((await run(stale.context, ask())).result).toMatchObject({
        reason: "stale_version",
        status: "conflict",
      });

      const { context } = setup();
      expect(
        (await run(context, ask([seniorityQuestion()], { roleId: ids.roleA2 })))
          .result,
      ).toMatchObject({ reason: "role_outside_focus" });
      for (const input of [
        ask([seniorityQuestion({ itemKey: "salary" })]),
        ask([seniorityQuestion({ text: "w".repeat(201) })]),
        ask([seniorityQuestion({ extra: 1 })]),
        { ...ask(), extra: 1 },
        { roleId: ids.roleA1 },
        {
          questions: [{ ...seniorityQuestion(), suggestions: [] }],
          roleId: ids.roleA1,
        },
      ]) {
        expect((await run(context, input)).result).toMatchObject({
          code: "invalid_input",
          status: "refused",
        });
      }
    });
  });
});
