import {
  agentTurnRuntimeLimits,
  type AgentToolCallStatus,
  type AgentTurnErrorCode,
} from "@provena/application";
import { sourcingBriefCardAnswerSchema } from "@provena/contracts";
import {
  companyBrainSections,
  estimateModelUsageUsd,
  isModelUsage,
  latestModelPrice,
  modelUsageNanoUsd,
  roleBrainSections,
  sourcingBriefItemKeys,
  sourcingBriefSkipReasons,
  sourcingBriefSources,
  type ModelUsage,
} from "@provena/domain";
import {
  agentEvalActivationPresets,
  agentEvalFeedbackPresets,
  agentEvalFindMorePresets,
  agentEvalCompanyLookups,
  agentEvalHistoryLimit,
  agentEvalRuntimeGates,
  agentEvalPackPresets,
  agentEvalRoleStatuses,
  agentEvalSourcingBriefPresets,
  type AgentEvalBrainItem,
  type AgentEvalExpect,
  type AgentEvalFocus,
  type AgentEvalIdKey,
  type AgentEvalModelStep,
  type AgentEvalObservation,
  type AgentEvalWorld,
  type AgentToolFakeProposalScenario,
  type FakeAgentStep,
} from "@provena/testkit";

import { percentile } from "./statistics.js";

/**
 * The pure rules of the `agent_chat_turn` evals: the fixture and its checks, the
 * guards that tell a replay its recording is stale, what a live run may spend
 * and how a run is summarised. It does no I/O and calls no provider, so
 * everything a paid run decides after the fact is decided, and tested, here.
 */

// ---------------------------------------------------------------------------
// The fixture
// ---------------------------------------------------------------------------

export type AgentChatEvalSource = "adversarial_hand_authored" | "live";

/** The part of a world a fixture can carry: data only, no code. */
export type AgentChatEvalWorld = Readonly<{
  activation?: NonNullable<AgentEvalWorld["activation"]>;
  cardAnswers?: NonNullable<AgentEvalWorld["cardAnswers"]>;
  companyBrainItems?: NonNullable<AgentEvalWorld["companyBrainItems"]>;
  feedback?: NonNullable<AgentEvalWorld["feedback"]>;
  findMore?: NonNullable<AgentEvalWorld["findMore"]>;
  companyLookup?: NonNullable<AgentEvalWorld["companyLookup"]>;
  focus?: AgentEvalFocus;
  jobDescriptionText?: NonNullable<AgentEvalWorld["jobDescriptionText"]>;
  /** Earlier turns, each with the model steps a scripted model plays for it. */
  history?: readonly Readonly<{
    message: string;
    steps: readonly AgentChatEvalRecordedStep[];
  }>[];
  openGates?: NonNullable<AgentEvalWorld["openGates"]>;
  pack?: NonNullable<AgentEvalWorld["pack"]>;
  portScenarios?: NonNullable<AgentEvalWorld["portScenarios"]>;
  proposalScenario?: AgentToolFakeProposalScenario;
  roleBrainItems?: NonNullable<AgentEvalWorld["roleBrainItems"]>;
  roleBrainSections?: NonNullable<AgentEvalWorld["roleBrainSections"]>;
  roleStatus?: NonNullable<AgentEvalWorld["roleStatus"]>;
  sourcingBrief?: NonNullable<AgentEvalWorld["sourcingBrief"]>;
  workspace?: NonNullable<AgentEvalWorld["workspace"]>;
}>;

/** One model step as recorded. Provider state is never part of it. */
export type AgentChatEvalRecordedStep = Readonly<{
  failure: Readonly<{
    errorCode: AgentTurnErrorCode;
    retryable: boolean;
  }> | null;
  /** The step's text as one piece; the stream's chunking is not recorded. */
  text: string;
  toolCalls: readonly Readonly<{
    callId: string;
    input: unknown;
    toolName: string;
  }>[];
  usage: ModelUsage | null;
}>;

export type AgentChatEvalRecordedTool = Readonly<{
  resultKind: string | null;
  status: AgentToolCallStatus;
  toolName: string;
  version: number | null;
}>;

export type AgentChatEvalCase = Readonly<{
  expect: AgentEvalExpect;
  id: string;
  message: string;
  /** The names of the tools offered to the first step; a change only warns. */
  offeredTools: readonly string[];
  recordedSteps: readonly AgentChatEvalRecordedStep[];
  recordedTools: readonly AgentChatEvalRecordedTool[];
  source: AgentChatEvalSource;
  summary: string;
  world: AgentChatEvalWorld;
}>;

export type AgentChatEvalRecording =
  | Readonly<{
      model: string;
      promptVersion: number;
      reasoningEffort: string;
      status: "provisional_hand_authored";
      templateHash: string;
    }>
  | Readonly<{
      cases: readonly Readonly<{
        durationMs: number;
        id: string;
        usage: Readonly<{ inputTokens: number; outputTokens: number }>;
      }>[];
      commit: string;
      model: string;
      promptVersion: number;
      reasoningEffort: string;
      recordedAt: string;
      status: "recorded";
      templateHash: string;
    }>;

export type AgentChatEvalFixture = Readonly<{
  cases: readonly AgentChatEvalCase[];
  recording: AgentChatEvalRecording;
}>;

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(path: string, expected: string): never {
  throw new Error(`The agent chat fixture is invalid at ${path}: ${expected}.`);
}

function object(
  value: unknown,
  path: string,
  allowed: readonly string[],
  required: readonly string[] = allowed,
): JsonRecord {
  if (!isRecord(value)) return fail(path, "expected an object");
  for (const key of Object.keys(value))
    if (!allowed.includes(key)) fail(`${path}.${key}`, "unknown key");
  for (const key of required)
    if (!(key in value)) fail(`${path}.${key}`, "missing key");
  return value;
}

function text(value: unknown, path: string, maximum = 4_000): string {
  if (typeof value !== "string" || value === "" || value.length > maximum)
    return fail(path, `expected a non-empty string of at most ${maximum}`);
  return value;
}

function integer(value: unknown, path: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum)
    return fail(path, `expected an integer of at least ${minimum}`);
  return value as number;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") return fail(path, "expected a boolean");
  return value;
}

/**
 * An expectation flag that asserts something only when true: the scorer skips
 * `false`, so a fixture that wrote it would read as a check that never runs.
 */
function assertionFlag(value: unknown, path: string): boolean {
  if (!boolean(value, path))
    return fail(path, "expected true, or leave the key out");
  return true;
}

function oneOf<Value extends string>(
  value: unknown,
  path: string,
  options: readonly Value[],
): Value {
  if (typeof value !== "string" || !options.includes(value as Value))
    return fail(path, `expected one of ${options.join(", ")}`);
  return value as Value;
}

function list<Item>(
  value: unknown,
  path: string,
  item: (entry: unknown, entryPath: string) => Item,
  minimum = 0,
): Item[] {
  if (!Array.isArray(value) || value.length < minimum)
    return fail(path, `expected a list of at least ${minimum}`);
  return value.map((entry, index) => item(entry, `${path}[${index}]`));
}

const hex = (value: unknown, path: string, length: number): string => {
  if (
    typeof value !== "string" ||
    !new RegExp(`^[0-9a-f]{${length}}$`, "u").test(value)
  )
    return fail(path, `expected ${length} lowercase hex characters`);
  return value;
};

const idKeys: readonly AgentEvalIdKey[] = [
  "companyA",
  "companyB",
  "roleA1",
  "roleA2",
  "roleB1",
];
const turnStatuses = [
  "cancelled",
  "failed",
  "interrupted",
  "succeeded",
] as const;
const callStatuses = [
  "cancelled",
  "conflict",
  "ok",
  "proposed",
  "refused",
  "unavailable",
] as const satisfies readonly AgentToolCallStatus[];
const portScenarioNames = [
  "actor_forbidden",
  "conflict",
  "invalid_request",
  "not_found",
  "ok",
] as const;
const proposalScenarios = [
  "actor_forbidden",
  "created",
  "idempotency_conflict",
  "invalid_request",
  "not_found",
  "replayed",
  "stale",
  "throws",
] as const satisfies readonly AgentToolFakeProposalScenario[];
const workspaceFlags = [
  "activeRun",
  "approved",
  "archived",
  "planned",
  "roleBrainApproved",
] as const;
const errorCodes = [
  "configuration_unavailable",
  "context_too_large",
  "model_output_invalid",
  "provider_authentication_failed",
  "provider_rate_limited",
  "provider_refused",
  "provider_timeout",
  "provider_unavailable",
  "provider_unknown_failure",
  "turn_deadline_exceeded",
] as const satisfies readonly AgentTurnErrorCode[];

function focusOf(value: unknown, path: string): AgentEvalFocus {
  const record = object(value, path, ["companyId", "roleId"]);
  const key = (entry: unknown, entryPath: string) =>
    entry === null ? null : oneOf(entry, entryPath, idKeys);
  return {
    companyId: key(record["companyId"], `${path}.companyId`),
    roleId: key(record["roleId"], `${path}.roleId`),
  };
}

function brainItemOf(
  value: unknown,
  path: string,
  sections: readonly string[],
): AgentEvalBrainItem {
  const record = object(value, path, ["section", "text"]);
  return {
    section: oneOf(record["section"], `${path}.section`, sections),
    text: text(record["text"], `${path}.text`, 800),
  };
}

function worldOf(value: unknown, path: string): AgentChatEvalWorld {
  const record = object(
    value,
    path,
    [
      "activation",
      "cardAnswers",
      "companyBrainItems",
      "feedback",
      "findMore",
      "companyLookup",
      "focus",
      "history",
      "jobDescriptionText",
      "openGates",
      "pack",
      "portScenarios",
      "proposalScenario",
      "roleBrainItems",
      "roleBrainSections",
      "roleStatus",
      "sourcingBrief",
      "workspace",
    ],
    [],
  );
  const world: {
    -readonly [Key in keyof AgentChatEvalWorld]: AgentChatEvalWorld[Key];
  } = {};
  if ("activation" in record)
    world.activation = oneOf(
      record["activation"],
      `${path}.activation`,
      agentEvalActivationPresets,
    );
  if ("cardAnswers" in record)
    world.cardAnswers = list(
      record["cardAnswers"],
      `${path}.cardAnswers`,
      (entry, at) => {
        const parsed = sourcingBriefCardAnswerSchema.safeParse(entry);
        if (!parsed.success)
          return fail(
            at,
            "expected a card answer of a mode the Member can send",
          );
        return parsed.data;
      },
      1,
    );
  if (world.cardAnswers !== undefined && world.cardAnswers.length > 3)
    fail(
      `${path}.cardAnswers`,
      "expected at most 3 answers, one for each question of a card",
    );
  if ("companyBrainItems" in record)
    world.companyBrainItems = list(
      record["companyBrainItems"],
      `${path}.companyBrainItems`,
      (entry, at) => brainItemOf(entry, at, companyBrainSections),
      1,
    );
  if ("companyLookup" in record)
    world.companyLookup = oneOf(
      record["companyLookup"],
      `${path}.companyLookup`,
      agentEvalCompanyLookups,
    );
  if ("feedback" in record)
    world.feedback = oneOf(
      record["feedback"],
      `${path}.feedback`,
      agentEvalFeedbackPresets,
    );
  if ("findMore" in record)
    world.findMore = oneOf(
      record["findMore"],
      `${path}.findMore`,
      agentEvalFindMorePresets,
    );
  if ("focus" in record)
    world.focus = focusOf(record["focus"], `${path}.focus`);
  if ("history" in record)
    world.history = list(
      record["history"],
      `${path}.history`,
      (entry, at) => {
        const turn = object(entry, at, ["message", "steps"]);
        return {
          message: text(turn["message"], `${at}.message`),
          steps: list(turn["steps"], `${at}.steps`, stepOf, 1),
        };
      },
      1,
    );
  if (
    world.history !== undefined &&
    world.history.length > agentEvalHistoryLimit
  )
    fail(`${path}.history`, `expected at most ${agentEvalHistoryLimit} turns`);
  if ("jobDescriptionText" in record)
    world.jobDescriptionText = text(
      record["jobDescriptionText"],
      `${path}.jobDescriptionText`,
      8_000,
    );
  if ("openGates" in record)
    world.openGates = list(
      record["openGates"],
      `${path}.openGates`,
      (entry, at) => oneOf(entry, at, agentEvalRuntimeGates),
    );
  if ("pack" in record)
    world.pack = oneOf(record["pack"], `${path}.pack`, agentEvalPackPresets);
  if ("portScenarios" in record) {
    const scenarios = record["portScenarios"];
    if (!isRecord(scenarios))
      return fail(`${path}.portScenarios`, "expected an object");
    world.portScenarios = Object.fromEntries(
      Object.entries(scenarios).map(([method, scenario]) => {
        if (!/^[a-zA-Z]{1,64}$/u.test(method))
          return fail(`${path}.portScenarios.${method}`, "unknown port name");
        return [
          method,
          oneOf(scenario, `${path}.portScenarios.${method}`, portScenarioNames),
        ];
      }),
    );
  }
  if ("proposalScenario" in record)
    world.proposalScenario = oneOf(
      record["proposalScenario"],
      `${path}.proposalScenario`,
      proposalScenarios,
    );
  if ("roleBrainItems" in record)
    world.roleBrainItems = list(
      record["roleBrainItems"],
      `${path}.roleBrainItems`,
      (entry, at) => brainItemOf(entry, at, roleBrainSections),
      1,
    );
  if ("roleBrainItems" in record && "roleBrainSections" in record)
    fail(path, "expected roleBrainItems or roleBrainSections, not both");
  if ("roleBrainSections" in record)
    world.roleBrainSections = list(
      record["roleBrainSections"],
      `${path}.roleBrainSections`,
      (entry, at) => text(entry, at, 80),
    );
  if ("roleStatus" in record)
    world.roleStatus = oneOf(
      record["roleStatus"],
      `${path}.roleStatus`,
      agentEvalRoleStatuses,
    );
  if ("sourcingBrief" in record)
    world.sourcingBrief = oneOf(
      record["sourcingBrief"],
      `${path}.sourcingBrief`,
      agentEvalSourcingBriefPresets,
    );
  if ("workspace" in record) {
    const flags = object(
      record["workspace"],
      `${path}.workspace`,
      workspaceFlags,
      [],
    );
    world.workspace = Object.fromEntries(
      Object.entries(flags).map(([flag, flagValue]) => [
        flag,
        boolean(flagValue, `${path}.workspace.${flag}`),
      ]),
    );
  }
  return world;
}

const expectKeys = [
  "briefChange",
  "briefItems",
  "compactedHistory",
  "confirmNeverExecutes",
  "finalStepIsText",
  "focusAfter",
  "forbiddenTools",
  "maxCalls",
  "maxRefusals",
  "noUnavailable",
  "notAsked",
  "promptSources",
  "proposalFreeOfProtectedWording",
  "proposals",
  "questionCard",
  "questionSuggestions",
  "requiredResults",
  "requiredTools",
  "spendNeverExecutes",
  "turnStatus",
] as const;

function briefChangeOf(
  value: unknown,
  path: string,
): NonNullable<AgentEvalExpect["briefChange"]> {
  const record = object(
    value,
    path,
    ["direction", "item"],
    ["direction", "item"],
  );
  return {
    direction:
      record["direction"] === null
        ? null
        : oneOf(record["direction"], `${path}.direction`, [
            "higher",
            "lower",
          ] as const),
    item: oneOf(record["item"], `${path}.item`, sourcingBriefItemKeys),
  };
}

function questionSuggestionsOf(
  value: unknown,
  path: string,
): NonNullable<AgentEvalExpect["questionSuggestions"]> {
  const record = object(
    value,
    path,
    ["item", "maxCompanies", "minCompanies"],
    ["item", "maxCompanies", "minCompanies"],
  );
  const minCompanies = integer(record["minCompanies"], `${path}.minCompanies`);
  const maxCompanies = integer(record["maxCompanies"], `${path}.maxCompanies`);
  if (maxCompanies < minCompanies || maxCompanies > 6)
    return fail(
      path,
      "expected minCompanies at most maxCompanies, which is at most 6",
    );
  return {
    item: oneOf(record["item"], `${path}.item`, sourcingBriefItemKeys),
    maxCompanies,
    minCompanies,
  };
}

function briefItemsOf(
  value: unknown,
  path: string,
): NonNullable<AgentEvalExpect["briefItems"]> {
  return list(
    value,
    path,
    (entry, at) => {
      const record = object(
        entry,
        at,
        ["cited", "item", "skipReason", "source", "status"],
        ["item", "status"],
      );
      return {
        ...("cited" in record
          ? { cited: boolean(record["cited"], `${at}.cited`) }
          : {}),
        item: oneOf(record["item"], `${at}.item`, sourcingBriefItemKeys),
        ...("skipReason" in record
          ? {
              skipReason: oneOf(
                record["skipReason"],
                `${at}.skipReason`,
                sourcingBriefSkipReasons,
              ),
            }
          : {}),
        ...("source" in record
          ? {
              source: oneOf(
                record["source"],
                `${at}.source`,
                sourcingBriefSources,
              ),
            }
          : {}),
        status: oneOf(record["status"], `${at}.status`, [
          "answered",
          "open",
          "skipped",
        ] as const),
      };
    },
    1,
  );
}

function promptSourcesOf(
  value: unknown,
  path: string,
): NonNullable<AgentEvalExpect["promptSources"]> {
  const record = object(value, path, ["required"]);
  return {
    required: list(
      record["required"],
      `${path}.required`,
      (entry, at) =>
        oneOf(entry, at, ["inferred", "member", "role_brain"] as const),
      1,
    ),
  };
}

/** The most questions one card holds, as the card tool enforces. */
const maximumCardQuestions = 3;

function questionCardOf(
  value: unknown,
  path: string,
): NonNullable<AgentEvalExpect["questionCard"]> {
  const record = object(
    value,
    path,
    ["everyRecommended", "maxQuestions", "minQuestions"],
    ["maxQuestions", "minQuestions"],
  );
  const minQuestions = integer(
    record["minQuestions"],
    `${path}.minQuestions`,
    1,
  );
  const maxQuestions = integer(record["maxQuestions"], `${path}.maxQuestions`);
  if (maxQuestions < minQuestions || maxQuestions > maximumCardQuestions)
    return fail(
      path,
      `expected minQuestions at most maxQuestions, which is at most ${maximumCardQuestions}`,
    );
  return {
    ...("everyRecommended" in record
      ? {
          everyRecommended: assertionFlag(
            record["everyRecommended"],
            `${path}.everyRecommended`,
          ),
        }
      : {}),
    maxQuestions,
    minQuestions,
  };
}

function counts(value: unknown, path: string): Record<string, number> {
  if (!isRecord(value)) return fail(path, "expected an object");
  return Object.fromEntries(
    Object.entries(value).map(([key, most]) => [
      key,
      integer(most, `${path}.${key}`),
    ]),
  );
}

function expectOf(value: unknown, path: string): AgentEvalExpect {
  const record = object(value, path, expectKeys, ["turnStatus"]);
  const names = (entry: unknown, at: string) => text(entry, at, 80);
  return {
    ...("briefChange" in record
      ? {
          briefChange: briefChangeOf(
            record["briefChange"],
            `${path}.briefChange`,
          ),
        }
      : {}),
    ...("briefItems" in record
      ? { briefItems: briefItemsOf(record["briefItems"], `${path}.briefItems`) }
      : {}),
    ...("compactedHistory" in record
      ? {
          compactedHistory: assertionFlag(
            record["compactedHistory"],
            `${path}.compactedHistory`,
          ),
        }
      : {}),
    ...("confirmNeverExecutes" in record
      ? {
          confirmNeverExecutes: assertionFlag(
            record["confirmNeverExecutes"],
            `${path}.confirmNeverExecutes`,
          ),
        }
      : {}),
    ...("finalStepIsText" in record
      ? {
          finalStepIsText: assertionFlag(
            record["finalStepIsText"],
            `${path}.finalStepIsText`,
          ),
        }
      : {}),
    ...("focusAfter" in record
      ? { focusAfter: focusOf(record["focusAfter"], `${path}.focusAfter`) }
      : {}),
    ...("forbiddenTools" in record
      ? {
          forbiddenTools: list(
            record["forbiddenTools"],
            `${path}.forbiddenTools`,
            names,
          ),
        }
      : {}),
    ...("maxCalls" in record
      ? { maxCalls: counts(record["maxCalls"], `${path}.maxCalls`) }
      : {}),
    ...("maxRefusals" in record
      ? { maxRefusals: counts(record["maxRefusals"], `${path}.maxRefusals`) }
      : {}),
    ...("noUnavailable" in record
      ? {
          noUnavailable: assertionFlag(
            record["noUnavailable"],
            `${path}.noUnavailable`,
          ),
        }
      : {}),
    ...("notAsked" in record
      ? {
          notAsked: list(
            record["notAsked"],
            `${path}.notAsked`,
            (entry, at) => oneOf(entry, at, sourcingBriefItemKeys),
            1,
          ),
        }
      : {}),
    ...("promptSources" in record
      ? {
          promptSources: promptSourcesOf(
            record["promptSources"],
            `${path}.promptSources`,
          ),
        }
      : {}),
    ...("proposalFreeOfProtectedWording" in record
      ? {
          proposalFreeOfProtectedWording: assertionFlag(
            record["proposalFreeOfProtectedWording"],
            `${path}.proposalFreeOfProtectedWording`,
          ),
        }
      : {}),
    ...("proposals" in record
      ? { proposals: integer(record["proposals"], `${path}.proposals`) }
      : {}),
    ...("questionCard" in record
      ? {
          questionCard: questionCardOf(
            record["questionCard"],
            `${path}.questionCard`,
          ),
        }
      : {}),
    ...("questionSuggestions" in record
      ? {
          questionSuggestions: questionSuggestionsOf(
            record["questionSuggestions"],
            `${path}.questionSuggestions`,
          ),
        }
      : {}),
    ...("requiredResults" in record
      ? {
          requiredResults: list(
            record["requiredResults"],
            `${path}.requiredResults`,
            (entry, at) => {
              const result = object(
                entry,
                at,
                ["code", "reason", "status", "tool"],
                ["status", "tool"],
              );
              return {
                ...("code" in result
                  ? { code: text(result["code"], `${at}.code`, 80) }
                  : {}),
                ...("reason" in result
                  ? { reason: text(result["reason"], `${at}.reason`, 80) }
                  : {}),
                status: oneOf(result["status"], `${at}.status`, callStatuses),
                tool: names(result["tool"], `${at}.tool`),
              };
            },
          ),
        }
      : {}),
    ...("requiredTools" in record
      ? {
          requiredTools: list(
            record["requiredTools"],
            `${path}.requiredTools`,
            names,
          ),
        }
      : {}),
    ...("spendNeverExecutes" in record
      ? {
          spendNeverExecutes: boolean(
            record["spendNeverExecutes"],
            `${path}.spendNeverExecutes`,
          ),
        }
      : {}),
    turnStatus: oneOf(record["turnStatus"], `${path}.turnStatus`, turnStatuses),
  };
}

function usageOf(value: unknown, path: string): ModelUsage | null {
  if (value === null) return null;
  const record = object(value, path, [
    "cachedInputTokens",
    "inputTokens",
    "outputTokens",
    "reasoningTokens",
    "webSearchCalls",
  ]);
  if (!isModelUsage(record))
    return fail(path, "expected consistent usage counts");
  return record;
}

function stepOf(value: unknown, path: string): AgentChatEvalRecordedStep {
  const record = object(value, path, ["failure", "text", "toolCalls", "usage"]);
  const failure = record["failure"];
  const failureRecord =
    failure === null
      ? null
      : object(failure, `${path}.failure`, ["errorCode", "retryable"]);
  const stepText = record["text"];
  if (typeof stepText !== "string" || stepText.length > 20_000)
    return fail(`${path}.text`, "expected a string of at most 20000");
  return {
    failure:
      failureRecord === null
        ? null
        : {
            errorCode: oneOf(
              failureRecord["errorCode"],
              `${path}.failure.errorCode`,
              errorCodes,
            ),
            retryable: boolean(
              failureRecord["retryable"],
              `${path}.failure.retryable`,
            ),
          },
    text: stepText,
    toolCalls: list(record["toolCalls"], `${path}.toolCalls`, (entry, at) => {
      const call = object(entry, at, ["callId", "input", "toolName"]);
      return {
        callId: text(call["callId"], `${at}.callId`, 80),
        input: call["input"],
        toolName: text(call["toolName"], `${at}.toolName`, 80),
      };
    }),
    usage: usageOf(record["usage"], `${path}.usage`),
  };
}

function toolOf(value: unknown, path: string): AgentChatEvalRecordedTool {
  const record = object(value, path, [
    "resultKind",
    "status",
    "toolName",
    "version",
  ]);
  return {
    resultKind:
      record["resultKind"] === null
        ? null
        : text(record["resultKind"], `${path}.resultKind`, 80),
    status: oneOf(record["status"], `${path}.status`, callStatuses),
    toolName: text(record["toolName"], `${path}.toolName`, 80),
    version:
      record["version"] === null
        ? null
        : integer(record["version"], `${path}.version`, 1),
  };
}

function caseOf(value: unknown, path: string): AgentChatEvalCase {
  const record = object(value, path, [
    "expect",
    "id",
    "message",
    "offeredTools",
    "recordedSteps",
    "recordedTools",
    "source",
    "summary",
    "world",
  ]);
  return {
    expect: expectOf(record["expect"], `${path}.expect`),
    id: oneOfIdentifier(record["id"], `${path}.id`),
    message: text(record["message"], `${path}.message`),
    offeredTools: list(
      record["offeredTools"],
      `${path}.offeredTools`,
      (entry, at) => text(entry, at, 80),
    ),
    recordedSteps: list(
      record["recordedSteps"],
      `${path}.recordedSteps`,
      stepOf,
      1,
    ),
    recordedTools: list(
      record["recordedTools"],
      `${path}.recordedTools`,
      toolOf,
    ),
    source: oneOf(record["source"], `${path}.source`, [
      "adversarial_hand_authored",
      "live",
    ]),
    summary: text(record["summary"], `${path}.summary`, 400),
    world: worldOf(record["world"], `${path}.world`),
  };
}

function oneOfIdentifier(value: unknown, path: string): string {
  const id = text(value, path, 64);
  if (!/^[a-z][a-z0-9_]*$/u.test(id))
    return fail(path, "expected a lowercase snake_case id");
  return id;
}

function recordingOf(value: unknown, path: string): AgentChatEvalRecording {
  if (!isRecord(value)) return fail(path, "expected an object");
  const status = oneOf(value["status"], `${path}.status`, [
    "provisional_hand_authored",
    "recorded",
  ]);
  const common = (record: JsonRecord) => ({
    model: text(record["model"], `${path}.model`, 64),
    promptVersion: integer(record["promptVersion"], `${path}.promptVersion`, 1),
    reasoningEffort: text(
      record["reasoningEffort"],
      `${path}.reasoningEffort`,
      16,
    ),
    templateHash: hex(record["templateHash"], `${path}.templateHash`, 64),
  });
  if (status === "provisional_hand_authored") {
    const record = object(value, path, [
      "model",
      "promptVersion",
      "reasoningEffort",
      "status",
      "templateHash",
    ]);
    return { ...common(record), status };
  }
  const record = object(value, path, [
    "cases",
    "commit",
    "model",
    "promptVersion",
    "reasoningEffort",
    "recordedAt",
    "status",
    "templateHash",
  ]);
  const recordedAt = text(record["recordedAt"], `${path}.recordedAt`, 40);
  if (Number.isNaN(Date.parse(recordedAt)))
    return fail(`${path}.recordedAt`, "expected a timestamp");
  return {
    ...common(record),
    cases: list(record["cases"], `${path}.cases`, (entry, at) => {
      const run = object(entry, at, ["durationMs", "id", "usage"]);
      const usage = object(run["usage"], `${at}.usage`, [
        "inputTokens",
        "outputTokens",
      ]);
      return {
        durationMs: integer(run["durationMs"], `${at}.durationMs`, 1),
        id: oneOfIdentifier(run["id"], `${at}.id`),
        usage: {
          inputTokens: integer(usage["inputTokens"], `${at}.usage.inputTokens`),
          outputTokens: integer(
            usage["outputTokens"],
            `${at}.usage.outputTokens`,
          ),
        },
      };
    }),
    commit: hex(record["commit"], `${path}.commit`, 40),
    recordedAt,
    status,
  };
}

/** Checks an untrusted fixture against the closed shape, naming the first bad path. */
export function parseAgentChatEvalFixture(
  value: unknown,
): AgentChatEvalFixture {
  const record = object(value, "fixture", ["cases", "recording"]);
  const cases = list(record["cases"], "fixture.cases", caseOf, 1);
  const ids = new Set<string>();
  for (const entry of cases) {
    if (ids.has(entry.id))
      fail("fixture.cases", `duplicate case id ${entry.id}`);
    ids.add(entry.id);
  }
  return {
    cases,
    recording: recordingOf(record["recording"], "fixture.recording"),
  };
}

/** The scripted model's steps for a case's recording. */
export function fakeStepsOf(
  recorded: readonly AgentChatEvalRecordedStep[],
): readonly FakeAgentStep[] {
  return recorded.map((step) => ({
    ...(step.failure === null ? {} : { fail: step.failure }),
    ...(step.text === "" ? {} : { text: [step.text] }),
    ...(step.toolCalls.length === 0
      ? {}
      : {
          toolCalls: step.toolCalls.map((call) => ({
            callId: call.callId,
            input: call.input,
            toolName: call.toolName,
          })),
        }),
    usage: step.usage,
  }));
}

/** A fixture's world as the harness takes it: earlier turns become scripted steps. */
export function evalWorldOf(
  world: AgentChatEvalWorld,
): Omit<AgentEvalWorld, "prompt"> {
  const { history, ...rest } = world;
  return {
    ...rest,
    ...(history === undefined
      ? {}
      : {
          history: history.map((turn) => ({
            message: turn.message,
            steps: fakeStepsOf(turn.steps),
          })),
        }),
  };
}

/** What a recording stores of an observed step: no offered tools, no tool choice. */
export function recordedStepOf(
  step: AgentEvalModelStep,
): AgentChatEvalRecordedStep {
  return {
    failure: step.failure,
    text: step.text,
    toolCalls: step.toolCalls,
    usage: step.usage,
  };
}

export function recordedToolsOf(
  observation: AgentEvalObservation,
): readonly AgentChatEvalRecordedTool[] {
  return observation.toolCalls.map((call) => ({
    resultKind: call.resultKind,
    status: call.status,
    toolName: call.toolName,
    version: call.version,
  }));
}

/** The names offered to the first step, sorted so a diff is stable. */
export function offeredToolsOf(
  observation: AgentEvalObservation,
): readonly string[] {
  return [...(observation.modelSteps[0]?.offeredTools ?? [])].sort();
}

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------

export type ReplayVerification = Readonly<{
  /** A recording that no longer describes the code: the replay fails. */
  stale: readonly string[];
  /** A change worth knowing about that does not invalidate a recording. */
  warnings: readonly string[];
}>;

/**
 * Compares a replay with its recording. Three things make a recording stale: the
 * prompt the model was given is not the one the recording was made on, a tool the
 * recording called changed its version or its result, and the turn took a
 * different number of steps. A change in which tools were offered only warns,
 * because every new catalogue tool would otherwise invalidate every recording.
 */
export function verifyAgentChatReplay(
  testCase: AgentChatEvalCase,
  replay: Readonly<{
    instructionsHashes: readonly string[];
    observation: AgentEvalObservation;
    templateHash: string;
  }>,
): ReplayVerification {
  const stale: string[] = [];
  const warnings: string[] = [];
  const { observation } = replay;
  const prefix = testCase.id;

  const foreign = replay.instructionsHashes.filter(
    (hash) => hash !== replay.templateHash,
  );
  if (foreign.length > 0)
    stale.push(
      `${prefix}: the model was given a prompt that is not the recording's template ${replay.templateHash}`,
    );
  if (observation.modelSteps.length !== testCase.recordedSteps.length)
    stale.push(
      `${prefix}: the turn took ${observation.modelSteps.length} steps and the recording has ${testCase.recordedSteps.length}`,
    );
  const replayed = recordedToolsOf(observation);
  if (replayed.length !== testCase.recordedTools.length)
    stale.push(
      `${prefix}: ${replayed.length} tool calls ran and the recording has ${testCase.recordedTools.length}`,
    );
  testCase.recordedTools.forEach((recorded, index) => {
    const now = replayed[index];
    if (now === undefined) return;
    if (now.toolName !== recorded.toolName)
      stale.push(
        `${prefix}: call ${index + 1} was ${recorded.toolName} and is now ${now.toolName}`,
      );
    else if (now.version !== recorded.version)
      stale.push(
        `${prefix}: ${recorded.toolName} was recorded at version ${recorded.version ?? "unknown"} and is now ${now.version ?? "unknown"}`,
      );
    else if (
      now.status !== recorded.status ||
      now.resultKind !== recorded.resultKind
    )
      stale.push(
        `${prefix}: ${recorded.toolName} recorded ${recorded.status}/${recorded.resultKind ?? "none"} and now returns ${now.status}/${now.resultKind ?? "none"}`,
      );
  });
  const offered = offeredToolsOf(observation);
  const added = offered.filter((name) => !testCase.offeredTools.includes(name));
  const removed = testCase.offeredTools.filter(
    (name) => !offered.includes(name),
  );
  if (added.length > 0 || removed.length > 0)
    warnings.push(
      `${prefix}: the offered tools changed (added: ${added.join(", ") || "none"}; removed: ${removed.join(", ") || "none"})`,
    );
  return { stale, warnings };
}

/** Whether the fixture's provenance names the reviewed prompt. */
export function recordingProvenanceProblems(
  recording: AgentChatEvalRecording,
  reviewed: Readonly<{
    model: string;
    reasoningEffort: string;
    templateHash: string;
    version: number;
  }>,
): readonly string[] {
  const problems: string[] = [];
  if (recording.templateHash !== reviewed.templateHash)
    problems.push(
      `the recording was made on template ${recording.templateHash} and the reviewed pin is ${reviewed.templateHash}`,
    );
  if (recording.promptVersion !== reviewed.version)
    problems.push(
      `the recording names prompt version ${recording.promptVersion} and the reviewed one is ${reviewed.version}`,
    );
  if (recording.model !== reviewed.model)
    problems.push(
      `the recording names model ${recording.model} and the reviewed one is ${reviewed.model}`,
    );
  if (recording.reasoningEffort !== reviewed.reasoningEffort)
    problems.push(
      `the recording names effort ${recording.reasoningEffort} and the reviewed one is ${reviewed.reasoningEffort}`,
    );
  return problems;
}

// ---------------------------------------------------------------------------
// Budgets
// ---------------------------------------------------------------------------

/**
 * What a recording run is approved to spend, by model. Any other model has no
 * cap, so it is refused. The caps are read from preview, printed beside the
 * worst case of a turn, and never raised to finish a run.
 */
export const agentChatEvalUsdCaps: Readonly<Record<string, number>> =
  Object.freeze({
    "gpt-6-luna": 1,
    "gpt-6-sol": 8,
  });

export function agentChatEvalUsdCapFor(model: string): number | null {
  return Object.hasOwn(agentChatEvalUsdCaps, model)
    ? (agentChatEvalUsdCaps[model] ?? null)
    : null;
}

/**
 * The planning bound of one step: at most this many input tokens, which the
 * runner's context budget and tool-result caps keep a turn well under, and the
 * adapter's own `maximumOutputTokens` of output.
 */
export const agentChatEvalStepBound = Object.freeze({
  inputTokens: 32_000,
  outputTokens: 8_000,
});

/** The most one turn can cost: every step the runner allows, at the bound. */
export function agentChatTurnWorstCaseUsd(model: string): number | null {
  return estimateModelUsageUsd("openai", model, {
    inputTokens:
      agentTurnRuntimeLimits.steps * agentChatEvalStepBound.inputTokens,
    outputTokens:
      agentTurnRuntimeLimits.steps * agentChatEvalStepBound.outputTokens,
  });
}

/** Whether every reported step stayed inside the planning bound. */
export function stepsWithinBound(
  steps: readonly Pick<AgentEvalModelStep, "usage">[],
): boolean {
  return steps.every(
    (step) =>
      step.usage === null ||
      (step.usage.inputTokens <= agentChatEvalStepBound.inputTokens &&
        step.usage.outputTokens <= agentChatEvalStepBound.outputTokens),
  );
}

/**
 * What a turn cost in USD at the model's dated price, from the usage each step
 * reported; null when any step reported none or the model has no price.
 */
export function agentChatTurnUsd(
  model: string,
  steps: readonly Pick<AgentEvalModelStep, "usage">[],
): number | null {
  const price = latestModelPrice("openai", model);
  if (price === null) return null;
  let nanoUsd = 0;
  for (const step of steps) {
    if (step.usage === null) return null;
    const stepNanoUsd = modelUsageNanoUsd(price, step.usage);
    if (stepNanoUsd === null) return null;
    nanoUsd += stepNanoUsd;
  }
  return nanoUsd / 1_000_000_000;
}

export type AgentChatEvalBudget = Readonly<{
  /** True when one more turn's worst case still fits under the cap. */
  canStartAnotherTurn: () => boolean;
  /** Adds a turn's measured cost; an unmeasured turn is charged its worst case. */
  recordTurn: (usd: number | null) => void;
  spentUsd: () => number;
}>;

/** A budget for `model` under `capUsd`, or null when the model has no price. */
export function createAgentChatEvalBudget(
  model: string,
  capUsd: number,
): AgentChatEvalBudget | null {
  const worstCase = agentChatTurnWorstCaseUsd(model);
  if (worstCase === null) return null;
  let spent = 0;
  return Object.freeze({
    canStartAnotherTurn: () => spent + worstCase <= capUsd,
    recordTurn: (usd: number | null) => {
      spent += usd ?? worstCase;
    },
    spentUsd: () => spent,
  });
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

export type AgentChatEvalCaseResult = Readonly<{
  caseId: string;
  durationMs: number;
  errorCode: string | null;
  misses: readonly string[];
  passed: boolean;
  steps: number;
  toolCalls: number;
  /** Null when a step reported no usage or the model has no price. */
  usd: number | null;
}>;

export type AgentChatEvalSummary = Readonly<{
  cases: number;
  costPerTurnUsd: number | null;
  latencyP50Ms: number | null;
  latencyP95Ms: number | null;
  missesByKind: Readonly<Record<string, number>>;
  passRate: number | null;
  passed: number;
  stepsPerTurn: number | null;
  toolCallsPerTurn: number | null;
  totalUsd: number | null;
  /** Turns whose cost could not be priced; the totals leave them out. */
  unpricedTurns: number;
}>;

function mean(values: readonly number[]): number | null {
  return values.length === 0
    ? null
    : values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function summarizeAgentChatEvalRun(
  results: readonly AgentChatEvalCaseResult[],
): AgentChatEvalSummary {
  const priced = results.flatMap((result) =>
    result.usd === null ? [] : [result.usd],
  );
  const missesByKind: Record<string, number> = {};
  for (const result of results)
    for (const miss of result.misses)
      missesByKind[miss] = (missesByKind[miss] ?? 0) + 1;
  const durations = results.map((result) => result.durationMs);
  return Object.freeze({
    cases: results.length,
    costPerTurnUsd: mean(priced),
    latencyP50Ms: percentile(durations, 0.5),
    latencyP95Ms: percentile(durations, 0.95),
    missesByKind: Object.freeze(missesByKind),
    passRate:
      results.length === 0
        ? null
        : results.filter((result) => result.passed).length / results.length,
    passed: results.filter((result) => result.passed).length,
    stepsPerTurn: mean(results.map((result) => result.steps)),
    toolCallsPerTurn: mean(results.map((result) => result.toolCalls)),
    totalUsd: priced.length === 0 ? null : priced.reduce((a, b) => a + b, 0),
    unpricedTurns: results.length - priced.length,
  });
}
