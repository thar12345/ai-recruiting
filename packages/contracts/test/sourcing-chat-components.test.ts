import { describe, expect, it } from "vitest";

import {
  sourcingChatCompanyListComponentJsonSchema,
  sourcingChatComponentKinds,
  sourcingChatComponentSchema,
  sourcingChatComponentsSchema,
  sourcingChatFactListComponentJsonSchema,
  sourcingChatLockedNoticeReasons,
  sourcingChatModelComponentsJsonSchema,
  sourcingChatOptionQuestionsJsonSchema,
  sourcingChatProposalComponentJsonSchema,
  sourcingChatQuestionOptionsComponentJsonSchema,
  sourcingChatRunStatusCodes,
  sourcingChatSuggestedActionsComponentJsonSchema,
  sourcingChatTextComponentJsonSchema,
  sourcingChatTurnEnvelopeVersion,
  sourcingChatTurnKinds,
  sourcingChatTurnOutputJsonSchemaV6,
  sourcingChatTurnOutputLenientSchemaV6,
  sourcingChatTurnOutputSchemaV6,
  sourcingChatTurnOutputSchema,
  sourcingChecklistSpecV2JsonSchema,
} from "../src/index.js";
import {
  propertyKeys,
  strictJsonSchemaProblems,
} from "./strict-json-schema.js";

const runId = "4f8a2c1e-7b3d-4e5f-9a6b-1c2d3e4f5a6b";
const strategyVersionId = "9b1d3f5a-2c4e-4a6b-8c0d-2e4f6a8b0c1d";

const text = { kind: "text", paragraphs: ["Two candidates came back."] };
const companyList = {
  kind: "company_list",
  title: null,
  companies: [
    {
      providerCompanyId: "company-1",
      name: "Example Co",
      headcount: 120,
      note: null,
    },
  ],
};
const factList = {
  kind: "fact_list",
  title: "Pool",
  facts: [{ label: "Variants", value: "6" }],
};
const questionOptions = {
  kind: "question_options",
  questions: [
    {
      id: "location-scope",
      prompt: "Which locations count?",
      options: [
        { id: "metro", label: "The metro area" },
        { id: "city", label: "The city only" },
      ],
      defaultOptionId: "metro",
      allowFreeText: true,
    },
  ],
};
const promptText = "SDRs in New York who worked at a high-growth startup.";
const proposal = {
  kind: "proposal",
  promptText,
  additions: [{ start: 4, end: 16 }],
  assumptions: ["Recent means the last two years."],
};
const suggestedActions = {
  kind: "suggested_actions",
  actions: [
    { id: "widen-search", label: "Widen the search", message: "Widen it." },
  ],
};
const runStatus = {
  kind: "run_status",
  runId,
  steps: [
    { code: "searching", detailCount: 3 },
    { code: "done", detailCount: null },
  ],
};
const candidateCards = { kind: "candidate_cards", runId, strategyVersionId };
const lockedNotice = { kind: "locked_notice", reason: "crust_era" };

const everyComponent = [
  text,
  companyList,
  factList,
  questionOptions,
  proposal,
  suggestedActions,
  runStatus,
  candidateCards,
  lockedNotice,
];

function specV2() {
  return {
    kind: "checklist",
    schemaVersion: 2,
    queryPlan: {
      schemaVersion: 1,
      variants: [{ query: "SDRs in New York", numResults: 25 }],
    },
    ranking: [],
    requirements: [],
    definitions: [],
    notes: { assumptions: [], answers: [] },
  };
}

function turn(overrides: Record<string, unknown> = {}) {
  return {
    schemaVersion: 6,
    kind: "answer",
    reply: "Here is what I found.",
    assumptions: [],
    components: [],
    questions: null,
    proposal: null,
    ...overrides,
  };
}

const proposalPayload = (overrides: Record<string, unknown> = {}) => ({
  promptText,
  additions: [{ start: 4, end: 16 }],
  spec: specV2(),
  ...overrides,
});

function issuePaths(result: {
  success: boolean;
  error?: { issues: { path: PropertyKey[] }[] };
}): string[] {
  return (result.error?.issues ?? []).map((issue) =>
    issue.path.map(String).join("."),
  );
}

describe("sourcing chat components", () => {
  it("round-trips every component kind unchanged", () => {
    for (const component of everyComponent) {
      const result = sourcingChatComponentSchema.safeParse(component);
      expect(result.success, JSON.stringify(component)).toBe(true);
      expect(result.data).toEqual(component);
    }
  });

  it("covers every kind exactly once", () => {
    expect(everyComponent.map((component) => component.kind)).toEqual([
      ...sourcingChatComponentKinds,
    ]);
  });

  it("refuses an unknown kind", () => {
    expect(
      sourcingChatComponentSchema.safeParse({ kind: "chart", series: [] })
        .success,
    ).toBe(false);
    expect(
      sourcingChatComponentsSchema.safeParse([text, { kind: "chart" }]).success,
    ).toBe(false);
  });

  it("accepts eight components and refuses nine", () => {
    expect(
      sourcingChatComponentsSchema.safeParse(Array(8).fill(text)).success,
    ).toBe(true);
    expect(
      sourcingChatComponentsSchema.safeParse(Array(9).fill(text)).success,
    ).toBe(false);
  });

  it("bounds the whole array's size in bytes", () => {
    const large = {
      kind: "text",
      paragraphs: Array(12).fill("p".repeat(2_000)),
    };
    expect(sourcingChatComponentsSchema.safeParse([large]).success).toBe(true);
    expect(sourcingChatComponentsSchema.safeParse([large, large]).success).toBe(
      false,
    );
  });

  it("refuses an extra key on any component", () => {
    for (const component of everyComponent) {
      expect(
        sourcingChatComponentSchema.safeParse({ ...component, extra: 1 })
          .success,
      ).toBe(false);
    }
  });

  describe("text, lists and actions", () => {
    it("bounds paragraphs, companies, facts and actions", () => {
      const parse = (component: unknown) =>
        sourcingChatComponentSchema.safeParse(component).success;
      expect(parse({ ...text, paragraphs: [] })).toBe(false);
      expect(parse({ ...text, paragraphs: Array(13).fill("a") })).toBe(false);
      expect(parse({ ...text, paragraphs: ["a".repeat(2_001)] })).toBe(false);
      expect(parse({ ...companyList, companies: [] })).toBe(false);
      expect(
        parse({
          ...companyList,
          companies: Array(13).fill(companyList.companies[0]),
        }),
      ).toBe(false);
      expect(
        parse({
          ...companyList,
          companies: [{ ...companyList.companies[0], note: "n".repeat(201) }],
        }),
      ).toBe(false);
      expect(
        parse({
          ...companyList,
          companies: [{ ...companyList.companies[0], headcount: 1.5 }],
        }),
      ).toBe(false);
      expect(parse({ ...factList, facts: [] })).toBe(false);
      expect(
        parse({ ...factList, facts: [{ label: "l".repeat(61), value: "v" }] }),
      ).toBe(false);
      expect(
        parse({ ...factList, facts: [{ label: "l", value: "v".repeat(201) }] }),
      ).toBe(false);
      expect(parse({ ...suggestedActions, actions: [] })).toBe(false);
      expect(
        parse({
          ...suggestedActions,
          actions: Array(5)
            .fill(0)
            .map((_, index) => ({
              id: `action-${String(index)}`,
              label: "Go",
              message: "Go.",
            })),
        }),
      ).toBe(false);
      expect(
        parse({
          ...suggestedActions,
          actions: [{ id: "go", label: "l".repeat(61), message: "m" }],
        }),
      ).toBe(false);
      expect(
        parse({
          ...suggestedActions,
          actions: [{ id: "go", label: "l", message: "m".repeat(501) }],
        }),
      ).toBe(false);
    });

    it("refuses a repeated action id and a malformed slug", () => {
      const action = { id: "go", label: "Go", message: "Go." };
      expect(
        sourcingChatComponentSchema.safeParse({
          ...suggestedActions,
          actions: [action, action],
        }).success,
      ).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({
          ...suggestedActions,
          actions: [{ ...action, id: "Go Now" }],
        }).success,
      ).toBe(false);
    });
  });

  describe("question_options", () => {
    const parse = (question: Record<string, unknown>) =>
      sourcingChatComponentSchema.safeParse({
        ...questionOptions,
        questions: [{ ...questionOptions.questions[0], ...question }],
      });
    const options = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `option-${String(index)}`,
        label: `Option ${String(index)}`,
      }));

    it("takes two to four options", () => {
      expect(
        parse({ options: options(1), defaultOptionId: null }).success,
      ).toBe(false);
      for (const count of [2, 3, 4]) {
        expect(
          parse({ options: options(count), defaultOptionId: null }).success,
        ).toBe(true);
      }
      expect(
        parse({ options: options(5), defaultOptionId: null }).success,
      ).toBe(false);
    });

    it("takes a null default or a member of the options, never a stranger", () => {
      expect(parse({ defaultOptionId: null }).success).toBe(true);
      expect(parse({ defaultOptionId: "city" }).success).toBe(true);
      const stranger = parse({ defaultOptionId: "elsewhere" });
      expect(stranger.success).toBe(false);
      expect(issuePaths(stranger)).toContain("questions.0.defaultOptionId");
    });

    it("refuses repeated option and question ids, long prompts and a fourth question", () => {
      const option = { id: "metro", label: "The metro area" };
      expect(parse({ options: [option, option] }).success).toBe(false);
      expect(parse({ prompt: "p".repeat(301) }).success).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({
          ...questionOptions,
          questions: [
            questionOptions.questions[0],
            questionOptions.questions[0],
          ],
        }).success,
      ).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({
          ...questionOptions,
          questions: Array.from({ length: 4 }, (_, index) => ({
            ...questionOptions.questions[0],
            id: `question-${String(index)}`,
          })),
        }).success,
      ).toBe(false);
    });
  });

  describe("proposal additions", () => {
    const parse = (additions: unknown, text = promptText) =>
      sourcingChatComponentSchema.safeParse({
        ...proposal,
        promptText: text,
        additions,
      });

    it("accepts none, one, and several ascending ranges", () => {
      expect(parse([]).success).toBe(true);
      expect(parse([{ start: 0, end: promptText.length }]).success).toBe(true);
      expect(
        parse([
          { start: 0, end: 3 },
          { start: 3, end: 8 },
          { start: 20, end: 30 },
        ]).success,
      ).toBe(true);
    });

    it("refuses overlapping ranges", () => {
      const result = parse([
        { start: 0, end: 10 },
        { start: 5, end: 12 },
      ]);
      expect(result.success).toBe(false);
      expect(issuePaths(result)).toContain("additions.1.start");
    });

    it("refuses descending ranges", () => {
      expect(
        parse([
          { start: 20, end: 30 },
          { start: 0, end: 5 },
        ]).success,
      ).toBe(false);
    });

    it("refuses an empty, reversed or out-of-range addition", () => {
      expect(parse([{ start: 5, end: 5 }]).success).toBe(false);
      expect(parse([{ start: 9, end: 4 }]).success).toBe(false);
      expect(parse([{ start: -1, end: 4 }]).success).toBe(false);
      expect(parse([{ start: 0, end: promptText.length + 1 }]).success).toBe(
        false,
      );
      expect(parse([{ start: 0.5, end: 4 }]).success).toBe(false);
    });

    it("counts offsets in UTF-16 code units, the unit slice() uses", () => {
      const withEmoji = "Hire \u{1F680} founders";
      expect(withEmoji.length).toBe(16);
      expect(parse([{ start: 0, end: 16 }], withEmoji).success).toBe(true);
      expect(parse([{ start: 0, end: 17 }], withEmoji).success).toBe(false);
    });

    it("leaves the prompt text exactly as written, so offsets stay valid", () => {
      const padded = `  ${promptText}`;
      const result = parse([{ start: 0, end: 2 }], padded);
      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({ promptText: padded });
    });

    it("bounds the prompt text, the additions and the assumptions", () => {
      expect(parse([], "p".repeat(1_500)).success).toBe(true);
      expect(parse([], "p".repeat(1_501)).success).toBe(false);
      expect(parse([], "   ").success).toBe(false);
      expect(
        parse(
          Array.from({ length: 51 }, (_, index) => ({
            start: index,
            end: index + 1,
          })),
          "p".repeat(100),
        ).success,
      ).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({
          ...proposal,
          assumptions: Array(9).fill("An assumption."),
        }).success,
      ).toBe(false);
    });
  });

  describe("code-written components", () => {
    it("requires UUIDs for run and strategy version ids", () => {
      expect(
        sourcingChatComponentSchema.safeParse({ ...runStatus, runId: "run-1" })
          .success,
      ).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({
          ...candidateCards,
          strategyVersionId: "version-1",
        }).success,
      ).toBe(false);
    });

    it("takes only the closed run-status codes and the one locked reason", () => {
      for (const code of sourcingChatRunStatusCodes) {
        expect(
          sourcingChatComponentSchema.safeParse({
            ...runStatus,
            steps: [{ code, detailCount: null }],
          }).success,
        ).toBe(true);
      }
      expect(
        sourcingChatComponentSchema.safeParse({
          ...runStatus,
          steps: [{ code: "thinking", detailCount: null }],
        }).success,
      ).toBe(false);
      expect(
        sourcingChatComponentSchema.safeParse({ ...runStatus, steps: [] })
          .success,
      ).toBe(false);
      expect(sourcingChatLockedNoticeReasons).toEqual(["crust_era"]);
      expect(
        sourcingChatComponentSchema.safeParse({
          kind: "locked_notice",
          reason: "other",
        }).success,
      ).toBe(false);
    });
  });
});

describe("sourcing chat turn envelope v6", () => {
  it("is version 6 and has four kinds", () => {
    expect(sourcingChatTurnEnvelopeVersion).toBe(6);
    expect(sourcingChatTurnKinds).toEqual([
      "answer",
      "clarify",
      "proposal",
      "acknowledge",
    ]);
  });

  it.each(["answer", "acknowledge"])(
    "accepts a %s turn with null questions and a null proposal",
    (kind) => {
      expect(
        sourcingChatTurnOutputSchemaV6.safeParse(
          turn({ kind, components: [text, companyList] }),
        ).success,
      ).toBe(true);
    },
  );

  it("accepts a clarify turn with questions and a proposal turn with a proposal", () => {
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ kind: "clarify", questions: questionOptions.questions }),
      ).success,
    ).toBe(true);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ kind: "proposal", proposal: proposalPayload() }),
      ).success,
    ).toBe(true);
  });

  it("refuses a proposal turn with questions, naming questions", () => {
    const result = sourcingChatTurnOutputSchemaV6.safeParse(
      turn({
        kind: "proposal",
        proposal: proposalPayload(),
        questions: questionOptions.questions,
      }),
    );
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(["questions"]);
    expect(result.error?.issues[0]?.message).toContain("questions");
  });

  it("refuses a proposal turn with no proposal", () => {
    const result = sourcingChatTurnOutputSchemaV6.safeParse(
      turn({ kind: "proposal" }),
    );
    expect(result.success).toBe(false);
    expect(issuePaths(result)).toEqual(["proposal"]);
  });

  it("refuses a clarify turn without questions or with a proposal", () => {
    const missing = sourcingChatTurnOutputSchemaV6.safeParse(
      turn({ kind: "clarify" }),
    );
    expect(missing.success).toBe(false);
    expect(issuePaths(missing)).toEqual(["questions"]);
    const extra = sourcingChatTurnOutputSchemaV6.safeParse(
      turn({
        kind: "clarify",
        questions: questionOptions.questions,
        proposal: proposalPayload(),
      }),
    );
    expect(extra.success).toBe(false);
    expect(issuePaths(extra)).toEqual(["proposal"]);
  });

  it.each(["answer", "acknowledge"])(
    "refuses a %s turn that carries a proposal or questions",
    (kind) => {
      const withProposal = sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ kind, proposal: proposalPayload() }),
      );
      expect(withProposal.success).toBe(false);
      expect(issuePaths(withProposal)).toEqual(["proposal"]);
      const withQuestions = sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ kind, questions: questionOptions.questions }),
      );
      expect(withQuestions.success).toBe(false);
      expect(issuePaths(withQuestions)).toEqual(["questions"]);
    },
  );

  it("takes only the four components the agent may write, at most six", () => {
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ components: [text, companyList, factList, suggestedActions] }),
      ).success,
    ).toBe(true);
    for (const component of [
      runStatus,
      candidateCards,
      lockedNotice,
      proposal,
      questionOptions,
    ]) {
      expect(
        sourcingChatTurnOutputSchemaV6.safeParse(
          turn({ components: [component] }),
        ).success,
        component.kind,
      ).toBe(false);
    }
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ components: Array(6).fill(text) }),
      ).success,
    ).toBe(true);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ components: Array(7).fill(text) }),
      ).success,
    ).toBe(false);
  });

  it("holds the proposal to the additions rules and to checklist spec v2", () => {
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({
          kind: "proposal",
          proposal: proposalPayload({
            additions: [
              { start: 0, end: 10 },
              { start: 5, end: 12 },
            ],
          }),
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({
          kind: "proposal",
          proposal: proposalPayload({
            spec: { ...specV2(), schemaVersion: 1 },
          }),
        }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({
          kind: "proposal",
          proposal: proposalPayload({ queryPlan: specV2().queryPlan }),
        }),
      ).success,
    ).toBe(false);
  });

  it("refuses a missing schemaVersion, a v5 version and a long reply", () => {
    const missing: Record<string, unknown> = turn();
    delete missing.schemaVersion;
    expect(sourcingChatTurnOutputSchemaV6.safeParse(missing).success).toBe(
      false,
    );
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(turn({ schemaVersion: 5 }))
        .success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(
        turn({ reply: "r".repeat(4_001) }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputSchemaV6.safeParse(turn({ reply: "  " })).success,
    ).toBe(false);
  });

  it("keeps the v5 envelope readable", () => {
    const stored = {
      assumptions: ["Recent means the last two years."],
      questions: null,
      reply: "Here is a first draft.",
      spec: null,
    };
    expect(sourcingChatTurnOutputSchema.safeParse(stored).data).toEqual(stored);
    expect(sourcingChatTurnOutputSchemaV6.safeParse(stored).success).toBe(
      false,
    );
  });
});

describe("sourcing chat turn envelope v6, lenient reading", () => {
  it("reads a kind-inconsistent envelope that the strict schema refuses", () => {
    const mismatched = turn({
      kind: "proposal",
      proposal: proposalPayload(),
      questions: questionOptions.questions,
    });
    expect(sourcingChatTurnOutputSchemaV6.safeParse(mismatched).success).toBe(
      false,
    );
    const lenient = sourcingChatTurnOutputLenientSchemaV6.safeParse(mismatched);
    expect(lenient.success).toBe(true);
    expect(lenient.data?.questions).toEqual(questionOptions.questions);
  });

  it("still refuses an envelope whose fixed keys are wrong", () => {
    expect(
      sourcingChatTurnOutputLenientSchemaV6.safeParse(
        turn({ kind: "answer", schemaVersion: 5 }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputLenientSchemaV6.safeParse(turn({ kind: "gossip" }))
        .success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputLenientSchemaV6.safeParse(
        turn({ kind: "answer", components: [runStatus] }),
      ).success,
    ).toBe(false);
    expect(
      sourcingChatTurnOutputLenientSchemaV6.safeParse({
        ...turn({ kind: "answer" }),
        extra: true,
      }).success,
    ).toBe(false);
  });
});

describe("Zod and JSON Schema agreement (chat components and envelope v6)", () => {
  it("flags a loose schema, so the strictness check can fail", () => {
    expect(
      strictJsonSchemaProblems({
        $defs: {},
        properties: { a: { type: ["array", "null"], uniqueItems: true } },
        required: [],
        type: "object",
      }),
    ).toHaveLength(4);
  });

  const schemas = {
    sourcingChatCompanyListComponentJsonSchema,
    sourcingChatFactListComponentJsonSchema,
    sourcingChatModelComponentsJsonSchema,
    sourcingChatOptionQuestionsJsonSchema,
    sourcingChatProposalComponentJsonSchema,
    sourcingChatQuestionOptionsComponentJsonSchema,
    sourcingChatSuggestedActionsComponentJsonSchema,
    sourcingChatTextComponentJsonSchema,
    sourcingChatTurnOutputJsonSchemaV6,
  };

  it.each(Object.entries(schemas))(
    "%s is strict and frozen",
    (_name, schema) => {
      expect(strictJsonSchemaProblems(schema)).toEqual([]);
      expect(Object.isFrozen(schema)).toBe(true);
    },
  );

  it("declares exactly the keys each component's zod schema carries", () => {
    const keysOf = (component: Record<string, unknown>) =>
      Object.keys(component).sort();
    expect(propertyKeys(sourcingChatTextComponentJsonSchema)).toEqual(
      keysOf(text),
    );
    expect(propertyKeys(sourcingChatCompanyListComponentJsonSchema)).toEqual(
      keysOf(companyList),
    );
    expect(propertyKeys(sourcingChatFactListComponentJsonSchema)).toEqual(
      keysOf(factList),
    );
    expect(
      propertyKeys(sourcingChatSuggestedActionsComponentJsonSchema),
    ).toEqual(keysOf(suggestedActions));
    expect(
      propertyKeys(sourcingChatQuestionOptionsComponentJsonSchema),
    ).toEqual(keysOf(questionOptions));
    expect(propertyKeys(sourcingChatProposalComponentJsonSchema)).toEqual(
      keysOf(proposal),
    );
    expect(propertyKeys(sourcingChatOptionQuestionsJsonSchema.items)).toEqual(
      Object.keys(questionOptions.questions[0]!).sort(),
    );
  });

  it("pins each component's kind and the bounds the zod schemas enforce", () => {
    const kindOf = (schema: {
      properties: { kind: { const: string } };
    }): string => schema.properties.kind.const;
    expect(kindOf(sourcingChatTextComponentJsonSchema)).toBe("text");
    expect(kindOf(sourcingChatCompanyListComponentJsonSchema)).toBe(
      "company_list",
    );
    expect(kindOf(sourcingChatFactListComponentJsonSchema)).toBe("fact_list");
    expect(kindOf(sourcingChatSuggestedActionsComponentJsonSchema)).toBe(
      "suggested_actions",
    );
    expect(kindOf(sourcingChatQuestionOptionsComponentJsonSchema)).toBe(
      "question_options",
    );
    expect(kindOf(sourcingChatProposalComponentJsonSchema)).toBe("proposal");

    expect(
      sourcingChatTextComponentJsonSchema.properties.paragraphs,
    ).toMatchObject({ maxItems: 12, minItems: 1 });
    expect(
      sourcingChatTextComponentJsonSchema.properties.paragraphs.items.maxLength,
    ).toBe(2_000);
    expect(
      sourcingChatCompanyListComponentJsonSchema.properties.companies,
    ).toMatchObject({ maxItems: 12, minItems: 1 });
    expect(
      sourcingChatFactListComponentJsonSchema.properties.facts,
    ).toMatchObject({ maxItems: 12, minItems: 1 });
    expect(
      sourcingChatSuggestedActionsComponentJsonSchema.properties.actions,
    ).toMatchObject({ maxItems: 4, minItems: 1 });
    expect(sourcingChatOptionQuestionsJsonSchema).toMatchObject({
      maxItems: 3,
      minItems: 1,
    });
    expect(
      sourcingChatOptionQuestionsJsonSchema.items.properties.options,
    ).toMatchObject({ maxItems: 4, minItems: 2 });
    expect(
      sourcingChatProposalComponentJsonSchema.properties.promptText,
    ).toEqual({ maxLength: 1_500, minLength: 1, type: "string" });
    expect(sourcingChatModelComponentsJsonSchema.maxItems).toBe(6);
    expect(
      sourcingChatModelComponentsJsonSchema.items.anyOf.map(
        (branch) => branch.properties.kind.const,
      ),
    ).toEqual(["text", "company_list", "fact_list", "suggested_actions"]);
  });

  it("makes every optional component value a required nullable key", () => {
    expect(
      sourcingChatCompanyListComponentJsonSchema.properties.title.type,
    ).toEqual(["string", "null"]);
    expect(
      sourcingChatCompanyListComponentJsonSchema.properties.companies.items
        .properties.headcount.type,
    ).toEqual(["integer", "null"]);
    expect(
      sourcingChatOptionQuestionsJsonSchema.items.properties.defaultOptionId
        .type,
    ).toEqual(["string", "null"]);
  });

  it("declares the envelope's own keys, kinds and version", () => {
    const schema = sourcingChatTurnOutputJsonSchemaV6;
    expect(propertyKeys(schema)).toEqual(Object.keys(turn()).sort());
    expect(schema.properties.kind.enum).toEqual([...sourcingChatTurnKinds]);
    expect(schema.properties.schemaVersion).toEqual({
      const: 6,
      type: "integer",
    });
    expect(schema.properties.reply.maxLength).toBe(4_000);
    expect(schema.properties.questions.anyOf[1]).toEqual({ type: "null" });
    expect(schema.properties.proposal.anyOf[1]).toEqual({ type: "null" });
    expect(propertyKeys(schema.properties.proposal.anyOf[0])).toEqual(
      Object.keys(proposalPayload()).sort(),
    );
  });

  it("embeds checklist spec v2 and its definitions unchanged", () => {
    const schema = sourcingChatTurnOutputJsonSchemaV6;
    const proposalBranch = schema.properties.proposal.anyOf[0];
    expect(schema.$defs).toEqual(sourcingChecklistSpecV2JsonSchema.$defs);
    expect({ ...proposalBranch.properties.spec, $defs: schema.$defs }).toEqual(
      sourcingChecklistSpecV2JsonSchema,
    );
    expect(Object.keys(schema.$defs)).toContain("queryPlan");
  });
});
