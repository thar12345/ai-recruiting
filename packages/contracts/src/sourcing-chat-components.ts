import { z } from "zod";

import {
  sourcingChecklistSpecV2JsonSchema,
  sourcingChecklistSpecV2Schema,
  sourcingProviderCompanyIdMaximumLength,
  sourcingProviderCompanyIdSchema,
} from "./sourcing-checklist.ts";
import {
  maximumQuestionIdLength,
  questionIdSchema,
} from "./sourcing-search-spec.ts";

/**
 * The sourcing chat's generative components: a closed, schema-validated set of
 * things a turn can render, and the agent envelope (v6) that carries them.
 *
 * Four components are the agent's to write (`text`, `company_list`,
 * `fact_list`, `suggested_actions`), a fifth (`question_options`) is built from
 * the envelope's `questions`, and `proposal` from its `proposal`. The last
 * three (`run_status`, `candidate_cards`, `locked_notice`) are written by code
 * only: the model never emits them, so they have a zod schema and no JSON
 * Schema, and the envelope refuses them. Rendered words for those come from
 * the web's copy catalog, never from the agent.
 *
 * Every optional value is a required nullable key, so each model-facing
 * component pairs one-to-one with its strict JSON Schema.
 *
 * Envelope v6 lives here rather than beside the v5 envelope in
 * `sourcing-search-spec.ts` because it embeds checklist spec v2, and
 * `sourcing-checklist.ts` already imports runtime values from that file.
 */

const maximumTextParagraphs = 12;
const maximumTextParagraphLength = 2_000;
const maximumCompanyListEntries = 12;
const maximumListTitleLength = 120;
const maximumCompanyNameLength = 200;
const maximumCompanyNoteLength = 200;
const maximumFacts = 12;
const maximumFactLabelLength = 60;
const maximumFactValueLength = 200;
const maximumQuestions = 3;
const minimumQuestionOptions = 2;
const maximumQuestionOptions = 4;
const maximumQuestionPromptLength = 300;
const maximumQuestionOptionLabelLength = 80;
export const sourcingPromptTextMaximumLength = 1_500;
export const sourcingProposalMaximumAdditions = 50;
const maximumAssumptions = 8;
const maximumAssumptionLength = 300;
const maximumSuggestedActions = 4;
const maximumActionLabelLength = 60;
const maximumActionMessageLength = 500;
const maximumRunStatusSteps = 12;
const maximumComponents = 8;
const maximumModelComponents = 6;
const maximumComponentsBytes = 32_768;
const maximumReplyLength = 4_000;

export const sourcingChatRunStatusCodes = Object.freeze([
  "read_brains",
  "searching",
  "reading_profiles",
  "judging",
  "done",
  "failed",
  "stopped",
] as const);
export type SourcingChatRunStatusCode =
  (typeof sourcingChatRunStatusCodes)[number];

export const sourcingChatLockedNoticeReasons = Object.freeze([
  "crust_era",
] as const);

const displayTextSchema = (maximum: number) =>
  z.string().trim().min(1).max(maximum);

const textComponentSchema = z
  .object({
    kind: z.literal("text"),
    paragraphs: z
      .array(displayTextSchema(maximumTextParagraphLength))
      .min(1)
      .max(maximumTextParagraphs),
  })
  .strict();

const companyListComponentSchema = z
  .object({
    kind: z.literal("company_list"),
    title: displayTextSchema(maximumListTitleLength).nullable(),
    companies: z
      .array(
        z
          .object({
            providerCompanyId: sourcingProviderCompanyIdSchema,
            name: displayTextSchema(maximumCompanyNameLength),
            headcount: z.number().int().nonnegative().nullable(),
            note: displayTextSchema(maximumCompanyNoteLength).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(maximumCompanyListEntries),
  })
  .strict();

const factListComponentSchema = z
  .object({
    kind: z.literal("fact_list"),
    title: displayTextSchema(maximumListTitleLength).nullable(),
    facts: z
      .array(
        z
          .object({
            label: displayTextSchema(maximumFactLabelLength),
            value: displayTextSchema(maximumFactValueLength),
          })
          .strict(),
      )
      .min(1)
      .max(maximumFacts),
  })
  .strict();

const suggestedActionsComponentSchema = z
  .object({
    kind: z.literal("suggested_actions"),
    actions: z
      .array(
        z
          .object({
            id: questionIdSchema,
            label: displayTextSchema(maximumActionLabelLength),
            message: displayTextSchema(maximumActionMessageLength),
          })
          .strict(),
      )
      .min(1)
      .max(maximumSuggestedActions),
  })
  .strict()
  .superRefine((component, context) => {
    const ids = component.actions.map((action) => action.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Action ids must be unique.",
        path: ["actions"],
      });
    }
  });

/**
 * One question a turn asks, with two to four options, an optional default the
 * Member may keep, and whether they may answer in their own words. `id` is
 * scoped to the turn that asked it.
 */
export const sourcingChatOptionQuestionSchema = z
  .object({
    id: questionIdSchema,
    prompt: displayTextSchema(maximumQuestionPromptLength),
    options: z
      .array(
        z
          .object({
            id: questionIdSchema,
            label: displayTextSchema(maximumQuestionOptionLabelLength),
          })
          .strict(),
      )
      .min(minimumQuestionOptions)
      .max(maximumQuestionOptions),
    defaultOptionId: questionIdSchema.nullable(),
    allowFreeText: z.boolean(),
  })
  .strict()
  .superRefine((question, context) => {
    const optionIds = question.options.map((option) => option.id);
    if (new Set(optionIds).size !== optionIds.length) {
      context.addIssue({
        code: "custom",
        message: "Question option ids must be unique.",
        path: ["options"],
      });
    }
    if (
      question.defaultOptionId !== null &&
      !optionIds.includes(question.defaultOptionId)
    ) {
      context.addIssue({
        code: "custom",
        message: '"defaultOptionId" must name one of the question\'s options.',
        path: ["defaultOptionId"],
      });
    }
  });
export type SourcingChatOptionQuestion = z.infer<
  typeof sourcingChatOptionQuestionSchema
>;

export const sourcingChatOptionQuestionsSchema = z
  .array(sourcingChatOptionQuestionSchema)
  .min(1)
  .max(maximumQuestions)
  .superRefine((questions, context) => {
    const ids = questions.map((question) => question.id);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({
        code: "custom",
        message: "Question ids must be unique.",
      });
    }
  });

const questionOptionsComponentSchema = z
  .object({
    kind: z.literal("question_options"),
    questions: sourcingChatOptionQuestionsSchema,
  })
  .strict();

const promptTextSchema = z
  .string()
  .min(1)
  .max(sourcingPromptTextMaximumLength)
  .refine((value) => value.trim().length > 0, {
    message: "The prompt text must not be blank.",
  });

/** A character range inside `promptText`, in UTF-16 code units: the unit
 * `String.prototype.slice` and the web's text rendering both count in. */
const proposalAdditionSchema = z
  .object({
    start: z.number().int().min(0),
    end: z.number().int().min(0),
  })
  .strict();

const proposalAdditionsSchema = z
  .array(proposalAdditionSchema)
  .max(sourcingProposalMaximumAdditions);

/**
 * `additions` are the ranges of `promptText` this turn added or changed, so
 * the web can underline them: each one non-empty and inside the text, in
 * ascending order, and none overlapping the one before it.
 */
export function validateProposalAdditions(
  proposal: Readonly<{
    additions: readonly Readonly<{ end: number; start: number }>[];
    promptText: string;
  }>,
  context: z.RefinementCtx,
): void {
  let previousEnd = 0;
  proposal.additions.forEach((addition, index) => {
    if (addition.end <= addition.start) {
      context.addIssue({
        code: "custom",
        message: 'An addition\'s "end" must be after its "start".',
        path: ["additions", index, "end"],
      });
    }
    if (addition.end > proposal.promptText.length) {
      context.addIssue({
        code: "custom",
        message:
          'An addition\'s "end" must not pass the end of the prompt text.',
        path: ["additions", index, "end"],
      });
    }
    if (addition.start < previousEnd) {
      context.addIssue({
        code: "custom",
        message: "Additions must be in ascending order and must not overlap.",
        path: ["additions", index, "start"],
      });
    }
    previousEnd = Math.max(previousEnd, addition.end);
  });
}

const assumptionsSchema = z
  .array(displayTextSchema(maximumAssumptionLength))
  .max(maximumAssumptions);

const proposalComponentSchema = z
  .object({
    kind: z.literal("proposal"),
    promptText: promptTextSchema,
    additions: proposalAdditionsSchema,
    assumptions: assumptionsSchema,
  })
  .strict()
  .superRefine(validateProposalAdditions);

const runStatusComponentSchema = z
  .object({
    kind: z.literal("run_status"),
    runId: z.uuid(),
    steps: z
      .array(
        z
          .object({
            code: z.enum(sourcingChatRunStatusCodes),
            detailCount: z.number().int().nonnegative().nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(maximumRunStatusSteps),
  })
  .strict();

/** Ids only: the web reads the cards from the run's own results. */
const candidateCardsComponentSchema = z
  .object({
    kind: z.literal("candidate_cards"),
    runId: z.uuid(),
    strategyVersionId: z.uuid(),
  })
  .strict();

const lockedNoticeComponentSchema = z
  .object({
    kind: z.literal("locked_notice"),
    reason: z.enum(sourcingChatLockedNoticeReasons),
  })
  .strict();

export const sourcingChatModelComponentSchema = z.discriminatedUnion("kind", [
  textComponentSchema,
  companyListComponentSchema,
  factListComponentSchema,
  suggestedActionsComponentSchema,
]);
export type SourcingChatModelComponent = z.infer<
  typeof sourcingChatModelComponentSchema
>;

/** Every component a turn can render. An unknown `kind` fails parsing. */
export const sourcingChatComponentSchema = z.discriminatedUnion("kind", [
  textComponentSchema,
  companyListComponentSchema,
  factListComponentSchema,
  questionOptionsComponentSchema,
  proposalComponentSchema,
  suggestedActionsComponentSchema,
  runStatusComponentSchema,
  candidateCardsComponentSchema,
  lockedNoticeComponentSchema,
]);
export type SourcingChatComponent = z.infer<typeof sourcingChatComponentSchema>;

export const sourcingChatComponentKinds = Object.freeze([
  "text",
  "company_list",
  "fact_list",
  "question_options",
  "proposal",
  "suggested_actions",
  "run_status",
  "candidate_cards",
  "locked_notice",
] as const satisfies readonly SourcingChatComponent["kind"][]);

function componentsByteLimitCheck(
  components: unknown,
  context: z.RefinementCtx,
): void {
  const byteLength = new TextEncoder().encode(
    JSON.stringify(components),
  ).length;
  if (byteLength > maximumComponentsBytes) {
    context.addIssue({
      code: "custom",
      message: `Chat components must be at most ${String(maximumComponentsBytes)} bytes.`,
    });
  }
}

export const sourcingChatComponentsSchema = z
  .array(sourcingChatComponentSchema)
  .max(maximumComponents)
  .superRefine(componentsByteLimitCheck);

export const sourcingChatModelComponentsSchema = z
  .array(sourcingChatModelComponentSchema)
  .max(maximumModelComponents)
  .superRefine(componentsByteLimitCheck);

// ---------------------------------------------------------------------------
// Agent envelope v6
// ---------------------------------------------------------------------------

export const sourcingChatTurnEnvelopeVersion = 6 as const;

export const sourcingChatTurnKinds = Object.freeze([
  "answer",
  "clarify",
  "proposal",
  "acknowledge",
] as const);
export type SourcingChatTurnKind = (typeof sourcingChatTurnKinds)[number];

/** What a `proposal` turn carries: the persona text, the ranges of it this
 * turn wrote, and the checklist spec v2 behind it. */
export const sourcingChatProposalPayloadSchemaV6 = z
  .object({
    promptText: promptTextSchema,
    additions: proposalAdditionsSchema,
    spec: sourcingChecklistSpecV2Schema,
  })
  .strict()
  .superRefine(validateProposalAdditions);
export type SourcingChatProposalPayloadV6 = z.infer<
  typeof sourcingChatProposalPayloadSchemaV6
>;

/**
 * The agent's whole answer for one turn. `kind` says what the turn is:
 * `answer` and `acknowledge` carry neither questions nor a proposal, `clarify`
 * carries questions, `proposal` carries a proposal (the persona text, what
 * changed in it, and the checklist spec v2 behind it, whose `queryPlan` is
 * the only place the search plan lives). `assumptions` is the turn's
 * stated assumptions, whatever its kind. Structured Outputs requires every
 * key present, so an unused `questions` or `proposal` is `null`.
 */
export const sourcingChatTurnOutputSchemaV6 = z
  .object({
    schemaVersion: z.literal(sourcingChatTurnEnvelopeVersion),
    kind: z.enum(sourcingChatTurnKinds),
    reply: displayTextSchema(maximumReplyLength),
    assumptions: assumptionsSchema,
    components: sourcingChatModelComponentsSchema,
    questions: sourcingChatOptionQuestionsSchema.nullable(),
    proposal: sourcingChatProposalPayloadSchemaV6.nullable(),
  })
  .strict()
  .superRefine((turn, context) => {
    const refuse = (key: "proposal" | "questions", message: string): void => {
      context.addIssue({ code: "custom", message, path: [key] });
    };
    switch (turn.kind) {
      case "answer":
      case "acknowledge":
        if (turn.questions !== null) {
          refuse(
            "questions",
            `A "${turn.kind}" turn must have null "questions".`,
          );
        }
        if (turn.proposal !== null) {
          refuse(
            "proposal",
            `A "${turn.kind}" turn must have a null "proposal".`,
          );
        }
        break;
      case "clarify":
        if (turn.questions === null) {
          refuse("questions", 'A "clarify" turn requires "questions".');
        }
        if (turn.proposal !== null) {
          refuse("proposal", 'A "clarify" turn must have a null "proposal".');
        }
        break;
      case "proposal":
        if (turn.proposal === null) {
          refuse("proposal", 'A "proposal" turn requires a "proposal".');
        }
        if (turn.questions !== null) {
          refuse("questions", 'A "proposal" turn must have null "questions".');
        }
        break;
    }
  });
export type SourcingChatTurnOutputV6 = z.infer<
  typeof sourcingChatTurnOutputSchemaV6
>;

/**
 * The envelope as far as the adapter can check it without knowing the turn:
 * the fixed keys, the model's components, and the kind, with `questions` and
 * `proposal` left for the application to judge. The application knows what the
 * turn grounded and what the thread already holds, so it alone decides whether
 * a question bundle or a proposal is acceptable, and why not, in terms the one
 * repair round can name. Nothing here is a looser shape than the model is asked
 * for; it is the same envelope with two values not yet read.
 */
export const sourcingChatTurnOutputLenientSchemaV6 = z
  .object({
    schemaVersion: z.literal(sourcingChatTurnEnvelopeVersion),
    kind: z.enum(sourcingChatTurnKinds),
    reply: displayTextSchema(maximumReplyLength),
    assumptions: assumptionsSchema,
    components: sourcingChatModelComponentsSchema,
    questions: z.unknown(),
    proposal: z.unknown(),
  })
  .strict();
export type SourcingChatTurnOutputLenientV6 = z.infer<
  typeof sourcingChatTurnOutputLenientSchemaV6
>;

// ---------------------------------------------------------------------------
// Frozen JSON Schemas for the model-facing shapes (OpenAI Structured Outputs:
// `additionalProperties: false` everywhere, every property required, a
// nullable scalar as a `type` array, a nullable array as `anyOf`, no
// `uniqueItems`). The refinements JSON Schema cannot express stay the zod
// schemas' to enforce.
// ---------------------------------------------------------------------------

const slugJsonSchema = {
  maxLength: maximumQuestionIdLength,
  minLength: 1,
  type: "string",
} as const;

function boundedStringJsonSchema(maximum: number) {
  return { maxLength: maximum, minLength: 1, type: "string" } as const;
}

function nullableStringJsonSchema(maximum: number) {
  return {
    maxLength: maximum,
    minLength: 1,
    type: ["string", "null"],
  } as const;
}

export const sourcingChatTextComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    kind: { const: "text", type: "string" },
    paragraphs: {
      items: boundedStringJsonSchema(maximumTextParagraphLength),
      maxItems: maximumTextParagraphs,
      minItems: 1,
      type: "array",
    },
  },
  required: ["kind", "paragraphs"],
  type: "object",
} as const);

export const sourcingChatCompanyListComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    companies: {
      items: {
        additionalProperties: false,
        properties: {
          headcount: { minimum: 0, type: ["integer", "null"] },
          name: boundedStringJsonSchema(maximumCompanyNameLength),
          note: nullableStringJsonSchema(maximumCompanyNoteLength),
          providerCompanyId: boundedStringJsonSchema(
            sourcingProviderCompanyIdMaximumLength,
          ),
        },
        required: ["providerCompanyId", "name", "headcount", "note"],
        type: "object",
      },
      maxItems: maximumCompanyListEntries,
      minItems: 1,
      type: "array",
    },
    kind: { const: "company_list", type: "string" },
    title: nullableStringJsonSchema(maximumListTitleLength),
  },
  required: ["kind", "title", "companies"],
  type: "object",
} as const);

export const sourcingChatFactListComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    facts: {
      items: {
        additionalProperties: false,
        properties: {
          label: boundedStringJsonSchema(maximumFactLabelLength),
          value: boundedStringJsonSchema(maximumFactValueLength),
        },
        required: ["label", "value"],
        type: "object",
      },
      maxItems: maximumFacts,
      minItems: 1,
      type: "array",
    },
    kind: { const: "fact_list", type: "string" },
    title: nullableStringJsonSchema(maximumListTitleLength),
  },
  required: ["kind", "title", "facts"],
  type: "object",
} as const);

export const sourcingChatSuggestedActionsComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    actions: {
      items: {
        additionalProperties: false,
        properties: {
          id: slugJsonSchema,
          label: boundedStringJsonSchema(maximumActionLabelLength),
          message: boundedStringJsonSchema(maximumActionMessageLength),
        },
        required: ["id", "label", "message"],
        type: "object",
      },
      maxItems: maximumSuggestedActions,
      minItems: 1,
      type: "array",
    },
    kind: { const: "suggested_actions", type: "string" },
  },
  required: ["kind", "actions"],
  type: "object",
} as const);

/** The envelope's `components` property: at most six of the four components
 * the agent may write. */
export const sourcingChatModelComponentsJsonSchema = Object.freeze({
  items: {
    anyOf: [
      sourcingChatTextComponentJsonSchema,
      sourcingChatCompanyListComponentJsonSchema,
      sourcingChatFactListComponentJsonSchema,
      sourcingChatSuggestedActionsComponentJsonSchema,
    ],
  },
  maxItems: maximumModelComponents,
  type: "array",
} as const);

/** The questions array itself: the envelope's `questions` property (as
 * `anyOf: [this, null]`) and a `question_options` component's `questions`. */
export const sourcingChatOptionQuestionsJsonSchema = Object.freeze({
  items: {
    additionalProperties: false,
    properties: {
      allowFreeText: { type: "boolean" },
      defaultOptionId: {
        maxLength: maximumQuestionIdLength,
        minLength: 1,
        type: ["string", "null"],
      },
      id: slugJsonSchema,
      options: {
        items: {
          additionalProperties: false,
          properties: {
            id: slugJsonSchema,
            label: boundedStringJsonSchema(maximumQuestionOptionLabelLength),
          },
          required: ["id", "label"],
          type: "object",
        },
        maxItems: maximumQuestionOptions,
        minItems: minimumQuestionOptions,
        type: "array",
      },
      prompt: boundedStringJsonSchema(maximumQuestionPromptLength),
    },
    required: ["id", "prompt", "options", "defaultOptionId", "allowFreeText"],
    type: "object",
  },
  maxItems: maximumQuestions,
  minItems: 1,
  type: "array",
} as const);

export const sourcingChatQuestionOptionsComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    kind: { const: "question_options", type: "string" },
    questions: sourcingChatOptionQuestionsJsonSchema,
  },
  required: ["kind", "questions"],
  type: "object",
} as const);

const promptTextJsonSchema = boundedStringJsonSchema(
  sourcingPromptTextMaximumLength,
);

const proposalAdditionsJsonSchema = {
  items: {
    additionalProperties: false,
    properties: {
      end: { minimum: 0, type: "integer" },
      start: { minimum: 0, type: "integer" },
    },
    required: ["start", "end"],
    type: "object",
  },
  maxItems: sourcingProposalMaximumAdditions,
  type: "array",
} as const;

const assumptionsJsonSchema = {
  items: boundedStringJsonSchema(maximumAssumptionLength),
  maxItems: maximumAssumptions,
  type: "array",
} as const;

export const sourcingChatProposalComponentJsonSchema = Object.freeze({
  additionalProperties: false,
  properties: {
    additions: proposalAdditionsJsonSchema,
    assumptions: assumptionsJsonSchema,
    kind: { const: "proposal", type: "string" },
    promptText: promptTextJsonSchema,
  },
  required: ["kind", "promptText", "additions", "assumptions"],
  type: "object",
} as const);

/**
 * The envelope v6 JSON Schema. The checklist spec v2 `$defs` sit at the root
 * exactly as `sourcingChecklistSpecV2JsonSchema` has them (the drift test
 * re-attaches them to `properties.proposal.anyOf[0].properties.spec` to prove
 * the two agree), and the component and question schemas are inlined, so a
 * stored prompt migration embeds this whole object.
 */
export const sourcingChatTurnOutputJsonSchemaV6 = Object.freeze({
  $defs: sourcingChecklistSpecV2JsonSchema.$defs,
  additionalProperties: false,
  properties: {
    assumptions: assumptionsJsonSchema,
    components: sourcingChatModelComponentsJsonSchema,
    kind: { enum: [...sourcingChatTurnKinds], type: "string" },
    proposal: {
      anyOf: [
        {
          additionalProperties: false,
          properties: {
            additions: proposalAdditionsJsonSchema,
            promptText: promptTextJsonSchema,
            spec: {
              additionalProperties:
                sourcingChecklistSpecV2JsonSchema.additionalProperties,
              properties: sourcingChecklistSpecV2JsonSchema.properties,
              required: sourcingChecklistSpecV2JsonSchema.required,
              type: sourcingChecklistSpecV2JsonSchema.type,
            },
          },
          required: ["promptText", "additions", "spec"],
          type: "object",
        },
        { type: "null" },
      ],
    },
    questions: {
      anyOf: [sourcingChatOptionQuestionsJsonSchema, { type: "null" }],
    },
    reply: boundedStringJsonSchema(maximumReplyLength),
    schemaVersion: { const: sourcingChatTurnEnvelopeVersion, type: "integer" },
  },
  required: [
    "schemaVersion",
    "kind",
    "reply",
    "assumptions",
    "components",
    "questions",
    "proposal",
  ],
  type: "object",
} as const);
