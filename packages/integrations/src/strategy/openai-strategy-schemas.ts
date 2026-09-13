import {
  canonicalStrategyJson,
  strategyBooleanFieldsV3,
  strategyCompanyCohortAcquisitionStatusesV3,
  strategyCompanyCohortEmploymentsV3,
  strategyCompanyCohortGrowthWindowsV3,
  strategyCompanyCohortIndustryMaximumCountV3,
  strategyCompanyCohortLeftWithinMonthsMaximumV3,
  strategyCompanyCohortLimitMaximumV3,
  strategyCompanyCohortNameMaximumCountV3,
  strategyCompanyStatusVocabularyV3,
  strategyEnumSetMaximumValuesV3,
  strategyExpansionSourceKinds,
  strategyExpansionWarningCodes,
  strategyFeedbackReviewWarningCodes,
  strategyFunctionVocabularyV3,
  strategyRouteSortsV3,
  strategySeniorityVocabularyV3,
} from "@provena/domain";

type JsonSchema = Record<string, unknown>;

function reference(name: string): JsonSchema {
  return { $ref: `#/$defs/${name}` };
}

function strictObject(properties: Record<string, JsonSchema>): JsonSchema {
  return {
    additionalProperties: false,
    properties,
    required: Object.keys(properties),
    type: "object",
  };
}

function union(...schemas: JsonSchema[]): JsonSchema {
  return { anyOf: schemas };
}

function nullable(schema: JsonSchema): JsonSchema {
  return union(schema, { type: "null" });
}

function deepFreezeSchema(schema: JsonSchema): Readonly<JsonSchema> {
  const seen = new WeakSet<object>();
  const freeze = (value: unknown): void => {
    if (typeof value !== "object" || value === null || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(freeze);
    } else {
      Object.values(value).forEach(freeze);
    }
    Object.freeze(value);
  };
  freeze(schema);
  return schema;
}

const keyDefinition = {
  pattern: "^[a-z][a-z0-9_]{0,63}$",
  type: "string",
};
const checksumDefinition = { pattern: "^[0-9a-f]{64}$", type: "string" };
const sourceKeyDefinition = { type: "string" };
const literalDefinition = {
  pattern: "^[^|]+$",
  type: "string",
};
const schemaVersionDefinition = { enum: [1], type: "integer" };
const filtersSchemaVersionV2Definition = { enum: [2], type: "integer" };
const contentBlockDefinition = {
  enum: ["filters", "criteria"],
  type: "string",
};
const keySchema = reference("key");
const checksumSchema = reference("checksum");
const sourceKeySchema = reference("source_key");
const literalSchema = reference("literal");
const schemaVersion = reference("schema_version");
const filtersSchemaVersionV2 = reference("filters_schema_version_v2");
const contentBlock = reference("content_block");

const textFields = [
  "current_title",
  "past_title",
  "any_title",
  "headline",
  "profile_summary",
  "current_role_description",
  "skill",
];
const setFields = [
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
  "person_country",
  "person_region",
  "person_city",
];
const employmentTitleFields = ["current_title", "past_title", "any_title"];
const employmentTextFieldsV2 = [
  ...employmentTitleFields,
  "current_role_description",
];
const employmentSetFields = [
  "current_title",
  "past_title",
  "any_title",
  "current_company_name",
  "past_company_name",
  "any_company_name",
  "current_company_domain",
  "past_company_domain",
  "any_company_domain",
  "current_company_industry",
  "past_company_industry",
  "any_company_industry",
  "current_company_type",
];

function textLeaf(fields: readonly string[]): JsonSchema {
  return strictObject({
    field: { enum: fields, type: "string" },
    id: keySchema,
    kind: { enum: ["text"], type: "string" },
    match: { enum: ["all_words", "phrase"], type: "string" },
    polarity: { enum: ["include", "exclude"], type: "string" },
    value: literalSchema,
  });
}

function setLeaf(fields: readonly string[]): JsonSchema {
  return strictObject({
    field: { enum: fields, type: "string" },
    id: keySchema,
    kind: { enum: ["set"], type: "string" },
    polarity: { enum: ["include", "exclude"], type: "string" },
    values: {
      items: literalSchema,
      maxItems: 25,
      minItems: 1,
      type: "array",
    },
  });
}

const integerBoundLeaf = strictObject({
  comparison: { enum: ["gt", "gte", "lt", "lte"], type: "string" },
  field: { enum: ["current_company_headcount"], type: "string" },
  id: keySchema,
  kind: { enum: ["integer_bound"], type: "string" },
  value: { maximum: 10_000_000, minimum: 1, type: "integer" },
});
const tenureLeaf = strictObject({
  comparison: { enum: ["gt", "gte", "lt", "lte"], type: "string" },
  field: { enum: ["current_role_tenure"], type: "string" },
  id: keySchema,
  kind: { enum: ["tenure_months"], type: "string" },
  months: { maximum: 600, minimum: 0, type: "integer" },
});
const radiusLeaf = strictObject({
  center: union(
    strictObject({
      kind: { enum: ["label"], type: "string" },
      value: literalSchema,
    }),
    strictObject({
      kind: { enum: ["coordinates"], type: "string" },
      latitude: { maximum: 90, minimum: -90, type: "number" },
      longitude: { maximum: 180, minimum: -180, type: "number" },
    }),
  ),
  field: { enum: ["person_location"], type: "string" },
  id: keySchema,
  kind: { enum: ["radius"], type: "string" },
  radiusKm: { maximum: 500, minimum: 1, type: "number" },
  relation: { enum: ["within", "outside"], type: "string" },
});
const booleanLeaf = strictObject({
  field: { enum: ["current_role_is_primary"], type: "string" },
  id: keySchema,
  kind: { enum: ["boolean"], type: "string" },
  value: { enum: [true], type: "boolean" },
});

const filterLeaf = union(
  textLeaf(textFields),
  setLeaf(setFields),
  integerBoundLeaf,
  tenureLeaf,
  radiusLeaf,
  booleanLeaf,
);
const employmentLeaf = union(
  textLeaf(employmentTitleFields),
  setLeaf(employmentSetFields),
  integerBoundLeaf,
  tenureLeaf,
  booleanLeaf,
);
const employmentLeafV2 = union(
  textLeaf(employmentTextFieldsV2),
  setLeaf(employmentSetFields),
  integerBoundLeaf,
  tenureLeaf,
  booleanLeaf,
);

function employmentPredicate(level: number): JsonSchema {
  const children =
    level === 1
      ? reference("employment_leaf")
      : union(
          reference(`employment_predicate_${level - 1}`),
          reference("employment_leaf"),
        );
  return strictObject({
    children: {
      items: children,
      maxItems: 20,
      minItems: 1,
      type: "array",
    },
    id: keySchema,
    kind: { enum: ["all", "any"], type: "string" },
  });
}

function sameEmployment(predicateLevels: number): JsonSchema {
  return strictObject({
    id: keySchema,
    kind: { enum: ["same_employment"], type: "string" },
    predicate: reference(`employment_predicate_${predicateLevels}`),
    scope: { enum: ["current", "past", "any"], type: "string" },
  });
}

const sameEmploymentHard = strictObject({
  hardLeafIds: {
    items: keySchema,
    maxItems: 20,
    minItems: 1,
    type: "array",
  },
  id: keySchema,
  kind: { enum: ["same_employment_hard"], type: "string" },
  predicate: reference("employment_predicate_3"),
  scope: { enum: ["current", "past", "any"], type: "string" },
});

function documentGroup(level: number): JsonSchema {
  const filter = reference("filter_leaf");
  const children =
    level === 1
      ? filter
      : union(
          reference(`document_group_${level - 1}`),
          reference(`same_employment_${level - 1}`),
          filter,
        );
  return strictObject({
    children: {
      items: children,
      maxItems: 20,
      minItems: 1,
      type: "array",
    },
    id: keySchema,
    kind: { enum: ["all", "any"], type: "string" },
  });
}

const filters = strictObject({
  hardConstraints: {
    items: union(reference("filter_leaf"), reference("same_employment_hard")),
    maxItems: 20,
    type: "array",
  },
  root: reference("document_group_4"),
  schemaVersion,
});
const filtersV2 = strictObject({
  hardConstraints: {
    items: union(reference("filter_leaf"), reference("same_employment_hard")),
    maxItems: 20,
    type: "array",
  },
  root: reference("document_group_4"),
  schemaVersion: filtersSchemaVersionV2,
});
function weightedCriterion(
  effect: "positive" | "penalty",
  magnitude: 1 | 2 | 3,
  weightLabel: "low" | "medium" | "high" | "heavy",
): JsonSchema {
  return strictObject({
    description: { type: "string" },
    effect: { enum: [effect], type: "string" },
    hardConstraintFilterIds: {
      items: keySchema,
      maxItems: 0,
      type: "array",
    },
    id: keySchema,
    label: { type: "string" },
    magnitude: { enum: [magnitude], type: "integer" },
    ordinal: { maximum: 19, minimum: 0, type: "integer" },
    weightLabel: { enum: [weightLabel], type: "string" },
  });
}

const criterion = union(
  weightedCriterion("positive", 1, "low"),
  weightedCriterion("positive", 2, "medium"),
  weightedCriterion("positive", 3, "high"),
  weightedCriterion("penalty", 1, "low"),
  weightedCriterion("penalty", 2, "medium"),
  weightedCriterion("penalty", 3, "heavy"),
  strictObject({
    description: { type: "string" },
    effect: { enum: ["hard_exclude"], type: "string" },
    hardConstraintFilterIds: {
      items: keySchema,
      maxItems: 20,
      minItems: 1,
      type: "array",
    },
    id: keySchema,
    label: { type: "string" },
    magnitude: { type: "null" },
    ordinal: { maximum: 19, minimum: 0, type: "integer" },
    weightLabel: { type: "null" },
  }),
);
const criteria = strictObject({
  items: {
    items: criterion,
    maxItems: 20,
    minItems: 1,
    type: "array",
  },
  schemaVersion,
});
const content = strictObject({
  criteria: reference("criteria"),
  filters: reference("filters"),
});
const contentV2 = strictObject({
  criteria: reference("criteria"),
  filters: reference("filters"),
});

const generationGroundingSource = strictObject({
  contentChecksum: checksumSchema,
  sourceKey: sourceKeySchema,
  sourceKind: {
    enum: ["role_brain_item", "company_brain_item"],
    type: "string",
  },
});
const generationGrounding = strictObject({
  entries: {
    items: strictObject({
      block: contentBlock,
      itemKey: keySchema,
      sources: {
        items: generationGroundingSource,
        maxItems: 20,
        minItems: 1,
        type: "array",
      },
    }),
    maxItems: 60,
    minItems: 1,
    type: "array",
  },
  schemaVersion,
});

const agentSource = union(
  strictObject({
    claimKey: keySchema,
    sourceKey: sourceKeySchema,
    sourceKind: { enum: ["role_brain_item"], type: "string" },
  }),
  strictObject({
    claimKey: keySchema,
    sourceKey: sourceKeySchema,
    sourceKind: { enum: ["company_brain_item"], type: "string" },
  }),
  strictObject({
    block: contentBlock,
    claimKey: keySchema,
    itemKey: keySchema,
    sourceKind: { enum: ["strategy_item"], type: "string" },
    versionNumber: { minimum: 1, type: "integer" },
  }),
  strictObject({
    claimKey: keySchema,
    sequenceNumber: { minimum: 1, type: "integer" },
    sourceKind: { enum: ["member_message"], type: "string" },
  }),
);
const agentSources = {
  items: reference("agent_source"),
  maxItems: 100,
  minItems: 1,
  type: "array",
};
function proposalVariant(
  changedBlocks: JsonSchema,
  criteria: JsonSchema,
  filters: JsonSchema,
): JsonSchema {
  return strictObject({
    changedBlocks,
    criteria,
    filters,
    schemaVersion,
    sources: reference("agent_sources"),
  });
}

const oneChangedBlock = (block: "filters" | "criteria"): JsonSchema => ({
  items: { enum: [block], type: "string" },
  maxItems: 1,
  minItems: 1,
  type: "array",
});
const proposal = union(
  proposalVariant(
    oneChangedBlock("filters"),
    { type: "null" },
    reference("filters"),
  ),
  proposalVariant(oneChangedBlock("criteria"), reference("criteria"), {
    type: "null",
  }),
  proposalVariant(
    { items: contentBlock, maxItems: 2, minItems: 2, type: "array" },
    reference("criteria"),
    reference("filters"),
  ),
);

const sharedDefinitions = {
  content_block: contentBlockDefinition,
  content,
  criteria,
  document_group_1: documentGroup(1),
  document_group_2: documentGroup(2),
  document_group_3: documentGroup(3),
  document_group_4: documentGroup(4),
  employment_predicate_1: employmentPredicate(1),
  employment_predicate_2: employmentPredicate(2),
  employment_predicate_3: employmentPredicate(3),
  employment_leaf: employmentLeaf,
  filter_leaf: filterLeaf,
  filters,
  key: keyDefinition,
  literal: literalDefinition,
  same_employment_1: sameEmployment(1),
  same_employment_2: sameEmployment(2),
  same_employment_3: sameEmployment(3),
  same_employment_hard: sameEmploymentHard,
  schema_version: schemaVersionDefinition,
  source_key: sourceKeyDefinition,
};

const sharedDefinitionsV2 = {
  ...sharedDefinitions,
  content: contentV2,
  employment_leaf: employmentLeafV2,
  filters: filtersV2,
  filters_schema_version_v2: filtersSchemaVersionV2Definition,
};

/** Compact strict schema persisted with the reviewed Strategy prompt. */
export const strategyGenerationOpenAIJsonSchema: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitions, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

/** Legacy Filters V1 generation schema retained for in-flight V6 jobs. */
export const strategyGenerationOpenAIJsonSchemaV1 =
  strategyGenerationOpenAIJsonSchema;

/** Filters V2 generation schema used by the inactive Strategy V7 prompt. */
export const strategyGenerationOpenAIJsonSchemaV2: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitionsV2, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

const assistantMessage = { type: "string" };

/** Compact strict schema persisted with the reviewed Strategy-agent prompt. */
export const strategyAgentOpenAIJsonSchema: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitions,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...strictObject({
      result: union(
        strictObject({
          kind: { enum: ["grounded_explanation"], type: "string" },
          message: reference("assistant_message"),
          proposal: { type: "null" },
          schemaVersion,
          sources: reference("agent_sources"),
        }),
        strictObject({
          kind: { enum: ["pushback_warning"], type: "string" },
          message: reference("assistant_message"),
          proposal: nullable(reference("proposal")),
          schemaVersion,
          sources: reference("agent_sources"),
          warningCode: { enum: ["brain_contradiction"], type: "string" },
        }),
        strictObject({
          kind: { enum: ["out_of_scope_refusal"], type: "string" },
          message: reference("assistant_message"),
          proposal: { type: "null" },
          schemaVersion,
          sources: {
            items: reference("agent_source"),
            maxItems: 0,
            type: "array",
          },
          topic: {
            enum: [
              "rejection_diagnosis",
              "feedback_corpus_analysis",
              "pipeline_performance",
              "candidate_or_sourcing_execution",
              "outreach_or_messaging",
              "unrelated",
            ],
            type: "string",
          },
        }),
        strictObject({
          kind: { enum: ["proposed_change"], type: "string" },
          message: reference("assistant_message"),
          proposal: reference("proposal"),
          schemaVersion,
          sources: reference("agent_sources"),
        }),
      ),
    }),
  });

/** Legacy Filters V1 agent schema retained for in-flight V2 jobs. */
export const strategyAgentOpenAIJsonSchemaV1 = strategyAgentOpenAIJsonSchema;

/** Filters V2 agent schema used by the inactive Strategy-agent V3 prompt. */
export const strategyAgentOpenAIJsonSchemaV2: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitionsV2,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...strictObject({
      result: union(
        strictObject({
          kind: { enum: ["grounded_explanation"], type: "string" },
          message: reference("assistant_message"),
          proposal: { type: "null" },
          schemaVersion,
          sources: reference("agent_sources"),
        }),
        strictObject({
          kind: { enum: ["pushback_warning"], type: "string" },
          message: reference("assistant_message"),
          proposal: nullable(reference("proposal")),
          schemaVersion,
          sources: reference("agent_sources"),
          warningCode: { enum: ["brain_contradiction"], type: "string" },
        }),
        strictObject({
          kind: { enum: ["out_of_scope_refusal"], type: "string" },
          message: reference("assistant_message"),
          proposal: { type: "null" },
          schemaVersion,
          sources: {
            items: reference("agent_source"),
            maxItems: 0,
            type: "array",
          },
          topic: {
            enum: [
              "rejection_diagnosis",
              "feedback_corpus_analysis",
              "pipeline_performance",
              "candidate_or_sourcing_execution",
              "outreach_or_messaging",
              "unrelated",
            ],
            type: "string",
          },
        }),
        strictObject({
          kind: { enum: ["proposed_change"], type: "string" },
          message: reference("assistant_message"),
          proposal: reference("proposal"),
          schemaVersion,
          sources: reference("agent_sources"),
        }),
      ),
    }),
  });

/** A5 proposals share the already-reviewed compact Filters V2 wire grammar. */
export const strategyExpansionOpenAIJsonSchema: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV2,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceReferences: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: strictObject({
          sourceKey: { type: "string" },
          sourceKind: {
            type: "string",
            enum: [...strategyExpansionSourceKinds],
          },
        }),
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: { type: "string", enum: [...strategyExpansionWarningCodes] },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });
const filtersSchemaVersionV3Definition = { enum: [3], type: "integer" };
const filtersSchemaVersionV3 = reference("filters_schema_version_v3");

function enumSetLeafV3(
  fields: readonly string[],
  vocabulary: readonly string[],
): JsonSchema {
  return strictObject({
    field: { enum: fields, type: "string" },
    id: keySchema,
    kind: { enum: ["enum_set"], type: "string" },
    values: {
      items: { enum: vocabulary, type: "string" },
      maxItems: strategyEnumSetMaximumValuesV3,
      minItems: 1,
      type: "array",
    },
  });
}

function integerBoundLeafV3(
  fields: readonly string[],
  minimum: number,
  maximum: number,
): JsonSchema {
  return strictObject({
    comparison: { enum: ["gt", "gte", "lt", "lte"], type: "string" },
    field: { enum: fields, type: "string" },
    id: keySchema,
    kind: { enum: ["integer_bound"], type: "string" },
    value: { maximum, minimum, type: "integer" },
  });
}

function recencyLeafV3(fields: readonly string[]): JsonSchema {
  return strictObject({
    field: { enum: fields, type: "string" },
    id: keySchema,
    kind: { enum: ["recency_months"], type: "string" },
    months: { maximum: 120, minimum: 1, type: "integer" },
  });
}

// Field of study is tokenized prose: only included all-words text is admitted.
const educationLeafV3 = strictObject({
  field: { enum: ["education_field_of_study"], type: "string" },
  id: keySchema,
  kind: { enum: ["text"], type: "string" },
  match: { enum: ["all_words"], type: "string" },
  polarity: { enum: ["include"], type: "string" },
  value: literalSchema,
});
const seniorityLeafV3 = enumSetLeafV3(
  ["current_seniority", "past_seniority", "any_seniority"],
  [...strategySeniorityVocabularyV3],
);
const functionLeafV3 = enumSetLeafV3(
  ["current_function", "past_function", "any_function"],
  [...strategyFunctionVocabularyV3],
);
const companyStatusLeafV3 = enumSetLeafV3(
  ["current_company_status"],
  [...strategyCompanyStatusVocabularyV3],
);
const headcountLeafV3 = integerBoundLeafV3(
  ["current_company_headcount", "past_company_headcount"],
  1,
  10_000_000,
);

const filterLeafV3 = union(
  textLeaf(textFields),
  educationLeafV3,
  setLeaf(setFields),
  seniorityLeafV3,
  functionLeafV3,
  companyStatusLeafV3,
  headcountLeafV3,
  integerBoundLeafV3(
    ["years_of_experience", "current_company_tenure_years"],
    0,
    60,
  ),
  tenureLeaf,
  recencyLeafV3(["past_role_ended_within", "profile_updated_within"]),
  radiusLeaf,
  strictObject({
    field: { enum: [...strategyBooleanFieldsV3], type: "string" },
    id: keySchema,
    kind: { enum: ["boolean"], type: "string" },
    value: { enum: [true], type: "boolean" },
  }),
);
const employmentLeafV3 = union(
  textLeaf(employmentTextFieldsV2),
  setLeaf(employmentSetFields),
  seniorityLeafV3,
  functionLeafV3,
  companyStatusLeafV3,
  headcountLeafV3,
  integerBoundLeafV3(["current_company_tenure_years"], 0, 60),
  tenureLeaf,
  recencyLeafV3(["past_role_ended_within"]),
  booleanLeaf,
);
const filtersV3 = strictObject({
  hardConstraints: {
    items: union(reference("filter_leaf"), reference("same_employment_hard")),
    maxItems: 20,
    type: "array",
  },
  root: reference("document_group_4"),
  schemaVersion: filtersSchemaVersionV3,
});

/** Filters V3 changes only the leaf vocabulary and the Filters schema version. */
const sharedDefinitionsV3 = {
  ...sharedDefinitions,
  employment_leaf: employmentLeafV3,
  filter_leaf: filterLeafV3,
  filters: filtersV3,
  filters_schema_version_v3: filtersSchemaVersionV3Definition,
};

function agentResultSchema(): JsonSchema {
  return strictObject({
    result: union(
      strictObject({
        kind: { enum: ["grounded_explanation"], type: "string" },
        message: reference("assistant_message"),
        proposal: { type: "null" },
        schemaVersion,
        sources: reference("agent_sources"),
      }),
      strictObject({
        kind: { enum: ["pushback_warning"], type: "string" },
        message: reference("assistant_message"),
        proposal: nullable(reference("proposal")),
        schemaVersion,
        sources: reference("agent_sources"),
        warningCode: { enum: ["brain_contradiction"], type: "string" },
      }),
      strictObject({
        kind: { enum: ["out_of_scope_refusal"], type: "string" },
        message: reference("assistant_message"),
        proposal: { type: "null" },
        schemaVersion,
        sources: {
          items: reference("agent_source"),
          maxItems: 0,
          type: "array",
        },
        topic: {
          enum: [
            "rejection_diagnosis",
            "feedback_corpus_analysis",
            "pipeline_performance",
            "candidate_or_sourcing_execution",
            "outreach_or_messaging",
            "unrelated",
          ],
          type: "string",
        },
      }),
      strictObject({
        kind: { enum: ["proposed_change"], type: "string" },
        message: reference("assistant_message"),
        proposal: reference("proposal"),
        schemaVersion,
        sources: reference("agent_sources"),
      }),
    ),
  });
}

/** Filters V3 generation schema used by the inactive Strategy V9 prompt. */
export const strategyGenerationOpenAIJsonSchemaV3: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitionsV3, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

/** Filters V3 agent schema used by the inactive Strategy-agent V5 prompt. */
export const strategyAgentOpenAIJsonSchemaV3: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitionsV3,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...agentResultSchema(),
  });

/** Expansion proposals over a Filters V3 base use the V3 grammar. */
export const strategyExpansionOpenAIJsonSchemaV3: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceReferences: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: strictObject({
          sourceKey: { type: "string" },
          sourceKind: {
            type: "string",
            enum: [...strategyExpansionSourceKinds],
          },
        }),
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: { type: "string", enum: [...strategyExpansionWarningCodes] },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/** Feedback reviews over a Filters V3 base use the V3 grammar. */
export const strategyFeedbackReviewOpenAIJsonSchemaV3: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceFeedbackEventIds: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: { type: "string", format: "uuid" },
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: {
            type: "string",
            enum: [...strategyFeedbackReviewWarningCodes],
          },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/**
 * A named retrieval route. Every property is required under strict mode; the
 * domain normalizer owns the partition, share-total and root-order rules.
 */
const routeV3 = strictObject({
  childId: keySchema,
  intent: { type: "string" },
  kind: { enum: ["filtered"], type: "string" },
  share: { maximum: 100, minimum: 10, type: "integer" },
  sort: { enum: [...strategyRouteSortsV3], type: "string" },
});

/** Filters V3 with named routes; null keeps one implicit whole-root route. */
const filtersV3Routes = strictObject({
  hardConstraints: {
    items: union(reference("filter_leaf"), reference("same_employment_hard")),
    maxItems: 20,
    type: "array",
  },
  root: reference("document_group_4"),
  routes: nullable({
    items: reference("route"),
    maxItems: 4,
    minItems: 1,
    type: "array",
  }),
  schemaVersion: filtersSchemaVersionV3,
});

/** Route-aware Filters V3 changes only the Filters object and adds a route. */
const sharedDefinitionsV3Routes = {
  ...sharedDefinitionsV3,
  filters: filtersV3Routes,
  route: routeV3,
};

/** Route-aware Filters V3 generation schema used by the inactive V10 prompt. */
export const strategyGenerationOpenAIJsonSchemaV3Routes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitionsV3Routes, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

/** Route-aware Filters V3 agent schema used by the inactive agent V6 prompt. */
export const strategyAgentOpenAIJsonSchemaV3Routes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitionsV3Routes,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...agentResultSchema(),
  });

/**
 * A ranked retrieval route: the provider ranks one root child's exact pool by
 * relevance to a plain query grounded in the Brains, so it carries no sort.
 * The domain normalizer owns the query word, character and grounding rules.
 */
const rankedRouteV3 = strictObject({
  childId: keySchema,
  intent: { type: "string" },
  kind: { enum: ["ranked"], type: "string" },
  query: { type: "string" },
  share: { maximum: 100, minimum: 10, type: "integer" },
});

/** Filters V3 whose named routes may be filtered or ranked. */
const sharedDefinitionsV3RankedRoutes = {
  ...sharedDefinitionsV3Routes,
  route: union(routeV3, rankedRouteV3),
};

/** Ranked-route Filters V3 generation schema used by the inactive V11 prompt. */
export const strategyGenerationOpenAIJsonSchemaV3RankedRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitionsV3RankedRoutes, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

/** Ranked-route Filters V3 agent schema used by the inactive agent V7 prompt. */
export const strategyAgentOpenAIJsonSchemaV3RankedRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitionsV3RankedRoutes,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...agentResultSchema(),
  });

/**
 * A company cohort's provider-neutral query. Every property is required under
 * strict mode; the domain normalizer owns canonical order, anchors, bounds and
 * the refusal of any provider company identifier.
 */
const companyCohortQueryV3 = strictObject({
  acquisitionStatus: nullable({
    enum: [...strategyCompanyCohortAcquisitionStatusesV3],
    type: "string",
  }),
  companyDomains: {
    items: { type: "string" },
    maxItems: strategyCompanyCohortNameMaximumCountV3,
    type: "array",
  },
  companyLimit: {
    maximum: strategyCompanyCohortLimitMaximumV3,
    minimum: 1,
    type: "integer",
  },
  companyNames: {
    items: { type: "string" },
    maxItems: strategyCompanyCohortNameMaximumCountV3,
    type: "array",
  },
  headcountGrowth: nullable(
    strictObject({
      comparison: { enum: ["gte", "lte"], type: "string" },
      percent: { maximum: 1000, minimum: -100, type: "integer" },
      window: {
        enum: [...strategyCompanyCohortGrowthWindowsV3],
        type: "string",
      },
    }),
  ),
  headcountTotal: nullable(
    strictObject({
      maximum: nullable({ maximum: 10_000_000, minimum: 1, type: "integer" }),
      minimum: nullable({ maximum: 10_000_000, minimum: 1, type: "integer" }),
    }),
  ),
  industries: {
    items: { type: "string" },
    maxItems: strategyCompanyCohortIndustryMaximumCountV3,
    type: "array",
  },
  lastFundraiseBeforeMonths: nullable({
    maximum: 240,
    minimum: 1,
    type: "integer",
  }),
});

/**
 * A company-first retrieval route: one Company Search resolves a cohort from
 * the query, then the child's pool is searched among people currently at, or
 * who recently left, that cohort in the route's reviewed order.
 */
const companyCohortRouteV3 = strictObject({
  childId: keySchema,
  companyQuery: reference("company_cohort_query"),
  employment: {
    enum: [...strategyCompanyCohortEmploymentsV3],
    type: "string",
  },
  intent: { type: "string" },
  kind: { enum: ["company_cohort"], type: "string" },
  leftWithinMonths: nullable({
    maximum: strategyCompanyCohortLeftWithinMonthsMaximumV3,
    minimum: 1,
    type: "integer",
  }),
  share: { maximum: 100, minimum: 10, type: "integer" },
  sort: { enum: [...strategyRouteSortsV3], type: "string" },
});

/** Filters V3 whose named routes may be filtered, ranked or company-first. */
const sharedDefinitionsV3CohortRoutes = {
  ...sharedDefinitionsV3RankedRoutes,
  company_cohort_query: companyCohortQueryV3,
  route: union(routeV3, rankedRouteV3, companyCohortRouteV3),
};

/** Company-first Filters V3 generation schema used by the inactive V12 prompt. */
export const strategyGenerationOpenAIJsonSchemaV3CohortRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: { ...sharedDefinitionsV3CohortRoutes, checksum: checksumDefinition },
    ...strictObject({
      content: reference("content"),
      grounding: generationGrounding,
      schemaVersion,
    }),
  });

/** Company-first Filters V3 agent schema used by the inactive agent V8 prompt. */
export const strategyAgentOpenAIJsonSchemaV3CohortRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: {
      ...sharedDefinitionsV3CohortRoutes,
      agent_source: agentSource,
      agent_sources: agentSources,
      assistant_message: assistantMessage,
      proposal,
    },
    ...agentResultSchema(),
  });

/** Route-aware expansion proposals over a Filters V3 base (prompt V4). */
export const strategyExpansionOpenAIJsonSchemaV3Routes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3Routes,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceReferences: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: strictObject({
          sourceKey: { type: "string" },
          sourceKind: {
            type: "string",
            enum: [...strategyExpansionSourceKinds],
          },
        }),
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: { type: "string", enum: [...strategyExpansionWarningCodes] },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/** Route-aware feedback reviews over a Filters V3 base (prompt V4). */
export const strategyFeedbackReviewOpenAIJsonSchemaV3Routes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3Routes,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceFeedbackEventIds: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: { type: "string", format: "uuid" },
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: {
            type: "string",
            enum: [...strategyFeedbackReviewWarningCodes],
          },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/**
 * Expansion proposals over a Filters V3 base whose routes may be filtered,
 * ranked or company-first (prompt V5).
 */
export const strategyExpansionOpenAIJsonSchemaV3CohortRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3CohortRoutes,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceReferences: {
        type: "array",
        minItems: 1,
        maxItems: 20,
        items: strictObject({
          sourceKey: { type: "string" },
          sourceKind: {
            type: "string",
            enum: [...strategyExpansionSourceKinds],
          },
        }),
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: { type: "string", enum: [...strategyExpansionWarningCodes] },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/**
 * Feedback reviews over a Filters V3 base whose routes may be filtered,
 * ranked or company-first (prompt V5).
 */
export const strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV3CohortRoutes,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceFeedbackEventIds: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: { type: "string", format: "uuid" },
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: {
            type: "string",
            enum: [...strategyFeedbackReviewWarningCodes],
          },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });

/**
 * Output size, not reasoning, sets proposal latency: restating an unchanged
 * block is most of the answer. Prompt V6 spells an unchanged block as null.
 */
function compactProposalSchema(
  schema: Readonly<JsonSchema>,
): Readonly<JsonSchema> {
  const properties = schema.properties as Record<string, JsonSchema>;
  return deepFreezeSchema({
    ...schema,
    properties: {
      ...properties,
      afterState: strictObject({
        criteria: nullable(reference("criteria")),
        filters: nullable(reference("filters")),
      }),
    },
  });
}

/** Company-first expansion proposals with unchanged blocks as null (V6). */
export const strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes: Readonly<JsonSchema> =
  compactProposalSchema(strategyExpansionOpenAIJsonSchemaV3CohortRoutes);

/** Company-first feedback reviews with unchanged blocks as null (V6). */
export const strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes: Readonly<JsonSchema> =
  compactProposalSchema(strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes);

/**
 * Restore each null after-state block of an untrusted compact proposal from
 * the exact base content, so the complete after-state is validated as before.
 */
export function withUnchangedStrategyBlocks(
  value: unknown,
  baseContent: Readonly<{ criteria: unknown; filters: unknown }>,
): unknown {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return value;
  const record = value as Record<string, unknown>;
  const afterState = record.afterState;
  if (
    typeof afterState !== "object" ||
    afterState === null ||
    Array.isArray(afterState)
  )
    return value;
  const blocks = afterState as Record<string, unknown>;
  return {
    ...record,
    afterState: {
      ...blocks,
      criteria:
        blocks.criteria === null ? baseContent.criteria : blocks.criteria,
      filters: blocks.filters === null ? baseContent.filters : blocks.filters,
    },
  };
}

/**
 * A route-aware provider object answers `routes: null` when it keeps one
 * implicit whole-root route. The domain contract spells that as an absent
 * key, so the null is removed at the provider boundary.
 */
export function withoutNullStrategyRoutes(filters: unknown): unknown {
  if (
    typeof filters !== "object" ||
    filters === null ||
    Array.isArray(filters) ||
    !Object.hasOwn(filters, "routes") ||
    (filters as Record<string, unknown>).routes !== null
  )
    return filters;
  const rest: Record<string, unknown> = { ...filters };
  delete rest.routes;
  return rest;
}

async function canonicalSchemaHash(schema: unknown): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalStrategyJson(schema)),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

/**
 * Choose the after-state wire schema for an expansion or feedback-review
 * call: the base Filters version fixes the grammar, and the claimed prompt
 * row's canonical schema hash must name exactly one reviewed candidate. Any
 * other pairing is null, so no unpinned schema reaches the provider.
 */
export async function reviewedStrategyAfterStateSchema<
  Schema extends Readonly<JsonSchema>,
>(
  baseFiltersSchemaVersion: number,
  promptSchemaHash: string,
  schemas: Readonly<{
    v2: Schema;
    v3: Schema;
    v3CohortRoutes: Schema;
    v3CompactCohortRoutes: Schema;
    v3Routes: Schema;
  }>,
): Promise<Schema | null> {
  const candidates =
    baseFiltersSchemaVersion === 3
      ? [
          schemas.v3,
          schemas.v3Routes,
          schemas.v3CohortRoutes,
          schemas.v3CompactCohortRoutes,
        ]
      : baseFiltersSchemaVersion === 2
        ? [schemas.v2]
        : [];
  for (const candidate of candidates) {
    if ((await canonicalSchemaHash(candidate)) === promptSchemaHash)
      return candidate;
  }
  return null;
}

/**
 * Remove a null `routes` from one nested Filters object of an untrusted
 * provider value, leaving every other shape for its own validator to judge.
 */
export function withoutNullStrategyRoutesAt(
  value: unknown,
  path: readonly string[],
): unknown {
  if (path.length === 0) return withoutNullStrategyRoutes(value);
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return value;
  const [head, ...tail] = path as [string, ...string[]];
  const record = value as Record<string, unknown>;
  if (!Object.hasOwn(record, head)) return value;
  return { ...record, [head]: withoutNullStrategyRoutesAt(record[head], tail) };
}

export const strategyFeedbackReviewOpenAIJsonSchema: Readonly<JsonSchema> =
  deepFreezeSchema({
    $defs: sharedDefinitionsV2,
    ...strictObject({
      afterState: reference("content"),
      changedBlocks: {
        type: "array",
        maxItems: 2,
        items: { type: "string", enum: ["filters", "criteria"] },
      },
      reason: { type: "string" },
      schemaVersion,
      sourceFeedbackEventIds: {
        type: "array",
        minItems: 1,
        maxItems: 50,
        items: { type: "string", format: "uuid" },
      },
      warnings: {
        type: "array",
        maxItems: 10,
        items: strictObject({
          code: {
            type: "string",
            enum: [...strategyFeedbackReviewWarningCodes],
          },
          message: { type: "string" },
          requiresAcknowledgement: { type: "boolean" },
        }),
      },
    }),
  });
