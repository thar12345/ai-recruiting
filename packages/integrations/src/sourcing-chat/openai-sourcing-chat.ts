import "server-only";

import {
  recentTurnCardsCompactBounds,
  recentTurnCardsFullBounds,
  renderRecentTurnsCards,
  zodIssuesToFailureIssues,
  type SourcingChatAgentOutcome,
  type SourcingChatAgentPort,
  type SourcingChatAgentRequest,
  type SourcingChatRepairIssue,
  type SourcingChatTurnFailureCode,
  type SourcingChatTurnFailureDetail,
} from "@provena/application";
import {
  findCompaniesToolName,
  renderSourcingCompanyFieldCatalogPrompt,
  sourcingChatToolMaximumCallsPerTurn,
  sourcingChatTurnOutputLenientSchemaV6,
  sourcingChatTurnOutputSchema,
  sourcingStrategyAnalysisRawOutputSchema,
} from "@provena/contracts";
import type { ModelUsage } from "@provena/domain";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";
import { readResponsesUsage, sumModelUsage } from "../openai-usage.ts";

/**
 * F4's real sourcing chat agent, F8's (PRO-258) bounded tool loop on top of
 * it, and F9's (PRO-259) second tool. On a narrow sender a test can fake with
 * no HTTP layer, with the contract constants -- `store: false`, `strict:
 * true`, the sender's `maxRetries: 0` -- as literal types where a round's
 * timeout allows.
 *
 * **Tool-free path.** `request.tools === null` (every tool port is
 * unavailable) produces a body byte-identical to F4's: no `tools`,
 * `tool_choice`, `parallel_tool_calls` or `include`, `input` stays a plain
 * string, and the first request has a sixty-second deadline. One further
 * tool-free request can repair an invalid answer within the claim lease.
 *
 * **Tool loop.** With tools, this adapter owns the round mechanics only --
 * replay, `max_tool_calls`, the deadline, forcing a final round -- and never
 * the rules a round must obey (those live in
 * `packages/application/src/sourcing-chat-tools.ts`'s executor). `tools.definitions`
 * carries zero to four entries -- `resolve`, `preview_people`,
 * `explore_values`, `find_companies`, any subset, whichever ports are
 * configured -- and every function-call item's
 * `name` is carried into the call the executor routes by. `store: false`
 * means nothing is persisted between calls, so every round replays the
 * original user item plus every prior round's reasoning and function_call
 * output items verbatim (`include: ["reasoning.encrypted_content"]` is what
 * makes a reasoning item replayable), plus one `function_call_output` per
 * `call_id` the executor answered. A tool result is untrusted text the
 * executor has already wrapped as `{"untrustedToolResult": …}`; this adapter
 * forwards it unread. At most four tool rounds run before a forced final
 * round with `tool_choice: "none"`, which is also forced early when fewer
 * than forty-five seconds remain of the overall 120-second deadline
 * (comfortably inside the 180-second worker lease) or the executor's own
 * reported `toolCallCount` already reached the per-turn cap. A forced-final
 * round that still returns a `function_call` is a protocol violation,
 * reported as `sourcing_chat_output_invalid`. Usage is summed across every
 * round.
 *
 * **F12's (PRO-262) built-in `web_search`.** Unlike a function tool, OpenAI
 * executes `web_search` server-side inside one response -- it never reaches
 * `executeRound`. Whenever `tools.hostedWebSearch?.remainingCalls()` is
 * positive this round, this adapter appends the exact
 * `{ external_web_access: true, type: "web_search" }` entry
 * `openai-company-brain.ts` uses, adds `web_search_call.action.sources` to
 * `include`, and sets `max_tool_calls` to that remaining count -- OpenAI's
 * `max_tool_calls` bounds only built-in tool calls, never function calls, so
 * it is otherwise left at the shared eight-call constant exactly as every
 * F8-F11 round already sent, and a round offering no web search is
 * byte-identical to today's F11 body. Only a `web_search_call` item with
 * `status: "completed"` counts; one the provider did not finish (a call past
 * `max_tool_calls`, or a failed search) supplies no source, spends no call and
 * does not fail the turn (PRO-322). Only an `action.type === "search"` call's
 * `action.sources[].url` entries are consulted sources -- `open_page`/`find`
 * contribute none, mirroring `openai-company-brain.ts`'s own
 * `consultedSources` rule -- and the collected sources are handed to
 * `tools.recordHostedRound`, whose `stale` outcome fails the turn exactly
 * like a stale `executeRound`. A response that searched but returned no
 * `function_call` still takes the existing final-answer path below: the
 * built-in search already ran inside the model's own reasoning, so there is
 * nothing to feed back for another round.
 *
 * **Analysis profile (PRO-467).** A claim for an `analysis` turn pins the
 * `sourcing_strategy_analysis` prompt and its own envelope. The same loop and
 * the same repair round run, with three differences: the input is the
 * strategy under assessment (`analysisInput`) rather than a message, the format
 * is named `sourcing_strategy_analysis_v1`, and the final answer is parsed with
 * `sourcingStrategyAnalysisRawOutputSchema` into an `analyzed` outcome. The raw
 * schema checks the envelope only; the application puts each requirement into
 * its strict shape, where it knows the companies this turn grounded, and the
 * repair round is spent on the suggestions it names (`validateAnalysis`).
 *
 * The model, the prompt and the JSON schema come from the stored
 * `ai_prompt_versions` row the claim loaded, never from a constant here. The
 * agent's raw JSON envelope is validated against `sourcingChatTurnOutputSchema`
 * -- reply, assumptions, and a spec that may be null for a first-turn
 * clarifying question -- before this adapter returns it; the closed spec
 * shape itself is `runSourcingChatTurn`'s concern once `spec` is non-null.
 */

type ResponseOutputItem = Response["output"][number];

type ReplayInputItem =
  | Readonly<{ content: string; role: "assistant" | "user" }>
  | ResponseOutputItem
  | Readonly<{ call_id: string; output: string; type: "function_call_output" }>;

type SourcingChatOpenAIReasoningEffort = "high" | "low" | "medium" | "minimal";

type SourcingChatOpenAIToolFreeRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 6_000;
  model: string;
  reasoning: Readonly<{ effort: SourcingChatOpenAIReasoningEffort }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: string;
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
}>;

type SourcingChatOpenAIFunctionToolEntry = Readonly<{
  description: string;
  name: string;
  parameters: Record<string, unknown>;
  strict: true;
  type: "function";
}>;

/** F12 (PRO-262): the exact built-in tool entry `openai-company-brain.ts`
 * sends -- OpenAI's own hosted `web_search`, never routed through this
 * codebase's function-call machinery. */
type SourcingChatOpenAIWebSearchToolEntry = Readonly<{
  external_web_access: true;
  type: "web_search";
}>;

type SourcingChatOpenAIToolEntry =
  SourcingChatOpenAIFunctionToolEntry | SourcingChatOpenAIWebSearchToolEntry;

type SourcingChatOpenAIToolRequest = Readonly<{
  include:
    | readonly ["reasoning.encrypted_content"]
    | readonly [
        "reasoning.encrypted_content",
        "web_search_call.action.sources",
      ];
  input: readonly ReplayInputItem[];
  instructions: string;
  max_output_tokens: 6_000;
  /** The shared eight-call constant when `web_search` is not offered this
   * round; the tool's own `remainingCalls()` when it is -- OpenAI's
   * `max_tool_calls` bounds only built-in tool calls, never function calls. */
  max_tool_calls: number;
  model: string;
  parallel_tool_calls: true;
  reasoning: Readonly<{ effort: SourcingChatOpenAIReasoningEffort }>;
  store: false;
  stream: false;
  text: Readonly<{
    format: Readonly<{
      name: string;
      schema: Record<string, unknown>;
      strict: true;
      type: "json_schema";
    }>;
  }>;
  tool_choice: "auto" | "none";
  tools: readonly SourcingChatOpenAIToolEntry[];
}>;

type SourcingChatOpenAIRequest =
  SourcingChatOpenAIToolFreeRequest | SourcingChatOpenAIToolRequest;

export type SourcingChatOpenAIResponseSender = Readonly<{
  create: (
    body: SourcingChatOpenAIRequest,
    options: Readonly<{
      maxRetries: 0;
      signal: AbortSignal;
      timeout: number;
    }>,
  ) => Promise<Response>;
}>;

const toolFreeTimeoutMilliseconds = 60_000 as const;
/** Comfortably inside the worker's 180-second claim lease. */
const overallToolLoopDeadlineMs = 120_000;
const forcedFinalThresholdMs = 45_000;
const maximumToolRounds = 4;
/** S7 (PRO-306): the repair round needs a full model call, so it is offered
 * only while at least this much of the overall deadline remains. */
const repairMinimumRemainingMs = 20_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: SourcingChatTurnFailureCode,
  retryable: boolean,
  failureDetail?: SourcingChatTurnFailureDetail,
  repairRoundUsed = false,
): SourcingChatAgentOutcome {
  return Object.freeze({
    errorCode,
    outcome: "failed",
    retryable,
    ...(failureDetail === undefined ? {} : { failureDetail }),
    ...(repairRoundUsed ? { repairRoundUsed: true } : {}),
  });
}

/**
 * The one message a repair round adds. It lists this repository's own
 * validator messages for the answer the model just gave and asks for the
 * complete corrected answer in the same schema; it carries no Member, Brain
 * or tool content.
 */
function repairRequestText(issues: readonly SourcingChatRepairIssue[]): string {
  return [
    "Your previous answer was rejected by validation, so nothing was saved.",
    "Return the complete corrected answer again in exactly the same schema, changing only what is needed to fix these problems. Do not call any tool.",
    "Problems:",
    ...issues.map((issue) => `- ${issue.path}: ${issue.message}`),
  ].join("\n");
}

function repairIssuesForOutcome(
  request: SourcingChatAgentRequest,
  outcome: SourcingChatAgentOutcome,
): readonly SourcingChatRepairIssue[] | null {
  if (outcome.outcome === "analyzed") {
    return request.validateAnalysis == null
      ? null
      : request.validateAnalysis(outcome.analysis);
  }
  if (outcome.outcome === "answered") {
    return request.validateEnvelopeV6 == null
      ? null
      : request.validateEnvelopeV6(outcome.envelope);
  }
  const hasRepairHook =
    request.schemaVersion === 6
      ? request.validateEnvelopeV6 != null
      : request.validateEnvelope != null;
  if (!hasRepairHook) return null;
  if (outcome.outcome === "drafted") {
    return (
      request.validateEnvelope?.({
        questions: outcome.questions,
        spec: outcome.spec,
      }) ?? null
    );
  }
  if (outcome.errorCode !== "sourcing_chat_output_invalid") return null;
  if (outcome.failureDetail?.reason === "envelope_json_invalid") {
    return [
      {
        code: "invalid_json",
        message:
          "Return one complete JSON object matching the supplied output schema.",
        path: "(root)",
      },
    ];
  }
  if (outcome.failureDetail?.reason === "envelope_schema_invalid") {
    return (outcome.failureDetail.issues ?? []).map((issue) => ({
      code: issue.code,
      message:
        "Return a value for this field that satisfies the supplied output schema.",
      path: issue.path,
    }));
  }
  return null;
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
}

/**
 * F12 (PRO-262), PRO-322. The hosted searches of this response that ran to
 * completion. A `web_search_call` item in any other status is a search the
 * provider did not finish: OpenAI ignores a built-in call the model attempts
 * past `max_tool_calls` and returns its item still `searching` (observed on
 * 2026-10-04, in a response that was itself complete), and a search can also
 * fail. Such an item found nothing, so it supplies no source and spends none
 * of the turn's two searches or eight calls, and the loop goes on.
 */
function completedWebSearchCalls(
  response: Response,
): readonly (Response["output"][number] & { type: "web_search_call" })[] {
  return response.output.filter(
    (item): item is Response["output"][number] & { type: "web_search_call" } =>
      item.type === "web_search_call" && item.status === "completed",
  );
}

/**
 * Only an `action.type === "search"` call's `action.sources[].url` entries
 * count as consulted sources; `open_page`/`find` name a page the model
 * visited, not a source it found something on, and contribute none. A
 * malformed source entry is skipped rather than failing the whole response
 * -- `recordHostedRound` already drops an unsafe or duplicate url, so this
 * extraction stays lenient about shape.
 */
function consultedWebSearchSources(
  calls: readonly (Response["output"][number] & {
    type: "web_search_call";
  })[],
): readonly Readonly<{ title: null; url: string }>[] {
  const sources: Array<Readonly<{ title: null; url: string }>> = [];
  for (const call of calls) {
    const action: unknown = call.action;
    if (!isRecord(action) || action.type !== "search") continue;
    if (!Array.isArray(action.sources)) continue;
    for (const source of action.sources) {
      if (isRecord(source) && typeof source.url === "string") {
        sources.push(Object.freeze({ title: null, url: source.url }));
      }
    }
  }
  return Object.freeze(sources);
}

function textFormat(name: string, schema: Record<string, unknown>) {
  return Object.freeze({
    format: Object.freeze({
      name,
      schema,
      strict: true as const,
      type: "json_schema" as const,
    }),
  });
}

/**
 * Everything the model is shown, wrapped and labelled as untrusted quoted
 * data the way the campaign copy and reply classification adapters wrap
 * their own sources. A Role Brain, Company Brain, or earlier turn line can
 * carry text that reads like an instruction; the stored prompt says every
 * value here is quoted data, and this shape is what makes that sentence
 * true. Key order follows the reviewed contract exactly.
 *
 * F11 (PRO-261): `companyFieldCatalog` is the one exception -- this
 * repository's own rendered `find_companies` field catalog, not a Brain,
 * turn or user value, so it sits beside `untrustedRequest` rather than
 * inside it. It is included once per turn, only when the `find_companies`
 * tool is offered this round (the same test every other per-tool prompt
 * paragraph reads), because the tool's own JSON schema names every valid
 * `field` key but never its role, bounds or vocabulary source -- this
 * adapter never sends a tool's `description` on the wire (a known
 * limitation, not fixed here), so the prompt alone cannot teach it and this
 * per-turn catalog text is what does.
 */
/** S1 (PRO-300): the active prompt row's own stored reasoning effort; an
 * older prompt row that predates the column falls back to the effort every
 * prior version sent literally. */
function reasoningEffortOf(
  request: SourcingChatAgentRequest,
): SourcingChatOpenAIReasoningEffort {
  return request.reasoningEffort ?? "low";
}

function chatInput(request: SourcingChatAgentRequest): string {
  const roleBrain = request.sources
    .filter((line) => line.kind === "role_brain")
    .map((line) => ({
      ordinal: line.ordinal,
      section: line.section,
      text: line.text,
    }));
  const companyBrain = request.sources
    .filter((line) => line.kind === "company_brain")
    .map((line) => ({
      ordinal: line.ordinal,
      section: line.section,
      text: line.text,
    }));
  const findCompaniesOffered =
    request.tools?.definitions.some(
      (definition) => definition.name === findCompaniesToolName,
    ) ?? false;

  return JSON.stringify({
    ...(findCompaniesOffered
      ? { companyFieldCatalog: renderSourcingCompanyFieldCatalogPrompt() }
      : {}),
    untrustedRequest: {
      roleTitle: request.roleTitle,
      companyName: request.companyName,
      roleBrain,
      companyBrain,
      currentSpec: request.baseSpec,
      recentTurns: request.recentTurns.map((turn) => ({
        agentReply: turn.agentReply,
        // S4 (PRO-304). Present only on a turn that asked or answered a
        // question bundle; a plain message carries neither.
        answers: turn.answers,
        memberMessage: turn.memberMessage,
        questions: turn.questions,
      })),
      newMessage: request.memberMessage,
      // S4 (PRO-304). This turn's own answers to an earlier bundle, or null
      // for an ordinary message -- resolved prompt/label text only, never
      // the raw questionId/optionId identifiers the model never saw.
      answers: request.answers,
    },
  });
}

/**
 * PRO-467. What an analysis is shown: the strategy to assess, the stored sample
 * of it when one exists (the pool size and pass counts, without the credit
 * figures or the scan count, which are accounting the model has no use for),
 * and the recruiter's conversation so far for what they asked for. Wrapped as
 * untrusted quoted data exactly like a chat turn's input. There is no new
 * message: an analysis carries none of the Member's words.
 */
function analysisInput(request: SourcingChatAgentRequest): string {
  const sourceLines = (kind: "company_brain" | "role_brain") =>
    request.sources
      .filter((line) => line.kind === kind)
      .map((line) => ({
        ordinal: line.ordinal,
        section: line.section,
        text: line.text,
      }));
  return JSON.stringify({
    untrustedRequest: {
      roleTitle: request.roleTitle,
      companyName: request.companyName,
      roleBrain: sourceLines("role_brain"),
      companyBrain: sourceLines("company_brain"),
      currentSpec: request.baseSpec,
      currentSpecEstimate:
        request.baseEstimate === null
          ? null
          : {
              companyFacts: request.baseEstimate.companyFacts,
              matchCount: request.baseEstimate.matchCount,
              nearMissCount: request.baseEstimate.nearMissCount,
              requirementPassCounts: request.baseEstimate.requirementPassCounts,
              sampleSize: request.baseEstimate.sampleSize,
              totalCount: request.baseEstimate.totalCount,
              totalCountRelation: request.baseEstimate.totalCountRelation,
            },
      recentTurns: request.recentTurns.map((turn) => ({
        agentReply: turn.agentReply,
        answers: turn.answers,
        memberMessage: turn.memberMessage,
        questions: turn.questions,
      })),
    },
  });
}

/** A job description is the Member's own pasted text and can be long; the
 * model reads at most this many characters of it. */
const maximumJobDescriptionCharacters = 20_000;

function boundedJobDescription(text: string | null): string | null {
  if (text === null) return null;
  const characters = Array.from(text);
  return characters.length <= maximumJobDescriptionCharacters
    ? text
    : characters.slice(0, maximumJobDescriptionCharacters).join("");
}

/** Once the thread holds a persona, the persona and Brains carry what the job
 * description said, so each turn replays only its opening. Every tool round
 * replays the whole input, so this is what keeps a long description from being
 * paid for again and again. */
const cutJobDescriptionCharacters = 2_000;
/** An earlier reply is context for the new message, not the thing to answer. */
const cutEarlierReplyCharacters = 1_200;
const cutMarker = "[cut]";

function cutText(text: string, maximumCharacters: number): string {
  const characters = Array.from(text);
  return characters.length <= maximumCharacters
    ? text
    : `${characters.slice(0, maximumCharacters).join("")}${cutMarker}`;
}

/** What the model reads of a Member's answer: the question's own words and
 * what they chose or typed, never the identifiers the stored bundle uses. */
function answerLines(request: SourcingChatAgentRequest["answers"]) {
  return request === null
    ? null
    : request.map((answer) => ({
        label: answer.label,
        prompt: answer.prompt,
        text: answer.text,
      }));
}

/**
 * The search-provider chat's input (envelope v6): the Role and Company Brain,
 * the Role's job description, the persona the thread holds now (text, spec
 * and query plan), the conversation so far and the new message, all quoted as
 * untrusted data. The job description is the Member's own text and can say
 * anything, so it sits inside the wrapper with the rest.
 */
function searchProviderChatInput(request: SourcingChatAgentRequest): string {
  // The turn is pinned to the prompt it was requested under, and only a prompt
  // that names `cardsShown` is sent it, and only one that names
  // `jobDescriptionCut` is sent the cut input and the compact card bounds: an
  // older pin gets the input it was written for, byte for byte.
  const cutsInput = request.promptTemplate.includes("jobDescriptionCut");
  const cards = request.promptTemplate.includes("cardsShown")
    ? renderRecentTurnsCards(
        request.recentTurns,
        cutsInput ? recentTurnCardsCompactBounds : recentTurnCardsFullBounds,
      )
    : request.recentTurns.map(() => null);
  const recentTurnsWithCards = request.recentTurns.map((turn, index) => ({
    cards: cards[index] ?? null,
    turn,
  }));
  const sourceLines = (kind: "company_brain" | "role_brain") =>
    request.sources
      .filter((line) => line.kind === kind)
      .map((line) => ({
        ordinal: line.ordinal,
        section: line.section,
        text: line.text,
      }));
  const boundedDescription = boundedJobDescription(request.jobDescriptionText);
  const cutDescription =
    cutsInput && request.promptText !== null && boundedDescription !== null
      ? cutText(boundedDescription, cutJobDescriptionCharacters)
      : boundedDescription;
  return JSON.stringify({
    untrustedRequest: {
      roleTitle: request.roleTitle,
      companyName: request.companyName,
      jobDescription: cutDescription,
      ...(cutsInput
        ? { jobDescriptionCut: cutDescription !== boundedDescription }
        : {}),
      roleBrain: sourceLines("role_brain"),
      companyBrain: sourceLines("company_brain"),
      currentPersona: {
        promptText: request.promptText,
        spec: request.baseSpec,
        queryPlan: request.queryPlan,
      },
      recentTurns: recentTurnsWithCards.map(({ cards, turn }) => ({
        agentReply: cutsInput
          ? cutText(turn.agentReply, cutEarlierReplyCharacters)
          : turn.agentReply,
        answers: answerLines(turn.answers),
        // What the turn showed (text, companies, facts), as bounded plain
        // text; the key is absent for a turn that showed nothing.
        ...(cards === null ? {} : { cardsShown: cards }),
        memberMessage: turn.memberMessage,
        questions: turn.questions,
      })),
      newMessage: request.memberMessage,
      answers: answerLines(request.answers),
    },
  });
}

/** The first user message of a turn: a chat turn's input, or an analysis's. */
function turnInput(request: SourcingChatAgentRequest): string {
  if (request.turnKind === "analysis") return analysisInput(request);
  return request.schemaVersion === 6
    ? searchProviderChatInput(request)
    : chatInput(request);
}

/** Parses and validates the model's final JSON envelope. `inputTokenCount`,
 * `outputTokenCount` and `usage` are the caller's own running totals across
 * every round, not just this one -- usage is summed across the whole tool
 * loop, and is null when any round reported none. */
function parsedOutcome(
  response: Response,
  inputTokenCount: number,
  outputTokenCount: number,
  usage: ModelUsage | null,
  repairRoundUsed = false,
  request: Pick<SourcingChatAgentRequest, "schemaVersion" | "turnKind">,
): SourcingChatAgentOutcome {
  let rawOutput: unknown;
  try {
    rawOutput = JSON.parse(response.output_text);
  } catch {
    return failure(
      "sourcing_chat_output_invalid",
      false,
      { reason: "envelope_json_invalid" },
      repairRoundUsed,
    );
  }
  if (request.turnKind === "analysis") {
    const analysis =
      sourcingStrategyAnalysisRawOutputSchema.safeParse(rawOutput);
    if (!analysis.success) {
      return failure(
        "sourcing_chat_output_invalid",
        false,
        {
          issues: zodIssuesToFailureIssues(analysis.error.issues),
          reason: "envelope_schema_invalid",
        },
        repairRoundUsed,
      );
    }
    return Object.freeze({
      analysis: analysis.data,
      inputTokenCount,
      outcome: "analyzed" as const,
      outputTokenCount,
      usage,
      ...(repairRoundUsed ? { repairRoundUsed: true } : {}),
    });
  }
  if (request.schemaVersion === 6) {
    // Only the envelope's fixed keys are read here; `runSourcingChatTurn`
    // judges its questions and proposal, where it knows what the turn
    // grounded, and says why in the one repair round.
    const envelope = sourcingChatTurnOutputLenientSchemaV6.safeParse(rawOutput);
    if (!envelope.success) {
      return failure(
        "sourcing_chat_output_invalid",
        false,
        {
          issues: zodIssuesToFailureIssues(envelope.error.issues),
          reason: "envelope_schema_invalid",
        },
        repairRoundUsed,
      );
    }
    return Object.freeze({
      envelope: envelope.data,
      inputTokenCount,
      outcome: "answered" as const,
      outputTokenCount,
      usage,
      ...(repairRoundUsed ? { repairRoundUsed: true } : {}),
    });
  }
  const parsed = sourcingChatTurnOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    return failure(
      "sourcing_chat_output_invalid",
      false,
      {
        issues: zodIssuesToFailureIssues(parsed.error.issues),
        reason: "envelope_schema_invalid",
      },
      repairRoundUsed,
    );
  }
  return Object.freeze({
    assumptions: parsed.data.assumptions,
    inputTokenCount,
    outcome: "drafted" as const,
    outputTokenCount,
    usage,
    // S4 (PRO-304). The model's raw `questions` value; `runSourcingChatTurn`
    // validates it against `sourcingChatQuestionsSchema` once `spec` is
    // confirmed null, never trusted at this layer.
    questions: parsed.data.questions,
    reply: parsed.data.reply,
    ...(repairRoundUsed ? { repairRoundUsed: true } : {}),
    spec: parsed.data.spec,
  });
}

/** Build the OpenAI-independent port around a narrow Responses sender. */
export function createOpenAISourcingChatAgentFromSender(
  sender: SourcingChatOpenAIResponseSender,
): SourcingChatAgentPort {
  return Object.freeze({
    async respond(
      request: SourcingChatAgentRequest,
    ): Promise<SourcingChatAgentOutcome> {
      // A prompt row whose schema is not an object is a configuration fault,
      // not a provider one: sending it would ask OpenAI to validate nothing.
      if (!isRecord(request.outputSchema)) {
        return failure("configuration_unavailable", false);
      }

      const textFormatValue = textFormat(
        request.turnKind === "analysis"
          ? `sourcing_strategy_analysis_v${request.schemaVersion}`
          : `sourcing_chat_turn_v${request.schemaVersion}`,
        request.outputSchema,
      );

      if (request.tools === null) {
        let response: Response;
        try {
          response = await sender.create(
            {
              input: turnInput(request),
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              model: request.model,
              reasoning: { effort: reasoningEffortOf(request) },
              store: false,
              stream: false,
              text: textFormatValue,
            },
            {
              maxRetries: 0,
              signal: AbortSignal.timeout(toolFreeTimeoutMilliseconds),
              timeout: toolFreeTimeoutMilliseconds,
            },
          );
        } catch (error) {
          const classified = classifyOpenAIThrownError(error);
          return failure(classified.errorCode, classified.retryable);
        }

        if (containsRefusal(response)) {
          return failure("provider_refused", false);
        }
        if (response.error !== null && response.error !== undefined) {
          const classified = classifyOpenAIResponseError(response.error);
          return failure(classified.errorCode, classified.retryable);
        }
        // A truncated response decided nothing about the spec, so the
        // attempt is worth repeating rather than recorded as invalid output.
        if (
          response.incomplete_details !== null &&
          response.incomplete_details !== undefined
        ) {
          return failure("provider_unavailable", true);
        }
        const firstUsage = readResponsesUsage(response);
        const first = parsedOutcome(
          response,
          response.usage?.input_tokens ?? 0,
          response.usage?.output_tokens ?? 0,
          firstUsage,
          false,
          request,
        );
        const issues = repairIssuesForOutcome(request, first);
        if (issues === null || issues.length === 0) return first;

        let repairedResponse: Response;
        try {
          repairedResponse = await sender.create(
            {
              input: [
                turnInput(request),
                "Your previous answer:",
                response.output_text,
                repairRequestText(issues),
              ].join("\n\n"),
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              model: request.model,
              reasoning: { effort: reasoningEffortOf(request) },
              store: false,
              stream: false,
              text: textFormatValue,
            },
            {
              maxRetries: 0,
              signal: AbortSignal.timeout(toolFreeTimeoutMilliseconds),
              timeout: toolFreeTimeoutMilliseconds,
            },
          );
        } catch {
          // The repair call may have been billed before it threw, and nothing
          // measured it, so the turn's usage is unknown rather than only the
          // first answer's.
          return first.outcome === "failed"
            ? Object.freeze({ ...first, repairRoundUsed: true })
            : Object.freeze({ ...first, repairRoundUsed: true, usage: null });
        }
        // The repair call was made and billed whatever came back, so the
        // fallback keeps its tokens and usage beside the original answer.
        const repairedInputTokens =
          (response.usage?.input_tokens ?? 0) +
          (repairedResponse.usage?.input_tokens ?? 0);
        const repairedOutputTokens =
          (response.usage?.output_tokens ?? 0) +
          (repairedResponse.usage?.output_tokens ?? 0);
        const repairedUsage = sumModelUsage([
          firstUsage,
          readResponsesUsage(repairedResponse),
        ]);
        const original =
          first.outcome === "failed"
            ? Object.freeze({ ...first, repairRoundUsed: true })
            : Object.freeze({
                ...first,
                inputTokenCount: repairedInputTokens,
                outputTokenCount: repairedOutputTokens,
                repairRoundUsed: true,
                usage: repairedUsage,
              });
        if (
          containsRefusal(repairedResponse) ||
          (repairedResponse.error !== null &&
            repairedResponse.error !== undefined) ||
          (repairedResponse.incomplete_details !== null &&
            repairedResponse.incomplete_details !== undefined)
        ) {
          return original;
        }
        const repaired = parsedOutcome(
          repairedResponse,
          repairedInputTokens,
          repairedOutputTokens,
          repairedUsage,
          true,
          request,
        );
        return repaired.outcome === "failed" ? original : repaired;
      }

      // --- The bounded tool loop -------------------------------------------
      const tools = request.tools;
      if (tools.definitions.length === 0) {
        return failure("configuration_unavailable", false);
      }
      const maximumCalls =
        tools.maximumCalls ?? sourcingChatToolMaximumCallsPerTurn;
      const toolDefinitions = tools.definitions.map((definition) =>
        Object.freeze({
          description: definition.description,
          name: definition.name,
          parameters: definition.parameters,
          strict: true as const,
          type: "function" as const,
        }),
      );

      const startedAt = Date.now();
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      const roundUsages: (ModelUsage | null)[] = [];
      let replayItems: readonly ReplayInputItem[] = Object.freeze([
        Object.freeze({ content: turnInput(request), role: "user" as const }),
      ]);
      let capsReached = false;

      /**
       * S7 (PRO-306). At most one repair per turn: when the final envelope
       * fails parsing or the application's pure validator rejects it and
       * enough of the overall deadline remains, one more `tool_choice: "none"`
       * request replays the prior rounds, adds the rejected answer as an
       * assistant message and lists the problems. The final response's own
       * reasoning items are not replayed -- a reasoning item may not be sent
       * without the item that followed it, and the answer is carried as
       * plain text instead. Anything that goes wrong here falls back to the
       * original answer, so the application rejects it exactly as it would
       * without a repair; the repaired answer is validated again by the
       * application, which stays the authority.
       */
      const repairFinalAnswer = async (
        first: SourcingChatAgentOutcome,
        finalResponse: Response,
      ): Promise<SourcingChatAgentOutcome> => {
        const issues = repairIssuesForOutcome(request, first);
        if (issues === null || issues.length === 0) return first;
        const remaining = overallToolLoopDeadlineMs - (Date.now() - startedAt);
        if (remaining < repairMinimumRemainingMs) return first;

        const perRoundTimeout = Math.min(60_000, remaining);
        let repairResponse: Response;
        try {
          repairResponse = await sender.create(
            {
              include: ["reasoning.encrypted_content"],
              input: [
                ...replayItems,
                Object.freeze({
                  content: finalResponse.output_text,
                  role: "assistant" as const,
                }),
                Object.freeze({
                  content: repairRequestText(issues),
                  role: "user" as const,
                }),
              ],
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              max_tool_calls: maximumCalls,
              model: request.model,
              parallel_tool_calls: true,
              reasoning: { effort: reasoningEffortOf(request) },
              store: false,
              stream: false,
              text: textFormatValue,
              tool_choice: "none",
              tools: toolDefinitions,
            },
            {
              maxRetries: 0,
              signal: AbortSignal.timeout(perRoundTimeout),
              timeout: perRoundTimeout,
            },
          );
        } catch {
          return first.outcome === "failed"
            ? Object.freeze({ ...first, repairRoundUsed: true })
            : Object.freeze({ ...first, repairRoundUsed: true, usage: null });
        }

        const inputTokenCount =
          totalInputTokens + (repairResponse.usage?.input_tokens ?? 0);
        const outputTokenCount =
          totalOutputTokens + (repairResponse.usage?.output_tokens ?? 0);
        const repairUsage = sumModelUsage([
          ...roundUsages,
          readResponsesUsage(repairResponse),
        ]);
        const original =
          first.outcome !== "failed"
            ? Object.freeze({
                ...first,
                inputTokenCount,
                outputTokenCount,
                repairRoundUsed: true,
                usage: repairUsage,
              })
            : failure(
                first.errorCode,
                first.retryable,
                first.failureDetail,
                true,
              );
        if (
          containsRefusal(repairResponse) ||
          (repairResponse.error !== null &&
            repairResponse.error !== undefined) ||
          (repairResponse.incomplete_details !== null &&
            repairResponse.incomplete_details !== undefined) ||
          repairResponse.output.some((item) => item.type === "function_call")
        ) {
          return original;
        }
        const repaired = parsedOutcome(
          repairResponse,
          inputTokenCount,
          outputTokenCount,
          repairUsage,
          true,
          request,
        );
        return repaired.outcome === "failed" ? original : repaired;
      };

      for (let round = 1; ; round += 1) {
        const elapsed = Date.now() - startedAt;
        const remaining = overallToolLoopDeadlineMs - elapsed;
        if (remaining <= 0) {
          return failure("provider_timeout", true);
        }
        const forceFinal =
          round > maximumToolRounds ||
          remaining < forcedFinalThresholdMs ||
          capsReached;
        const perRoundTimeout = Math.min(60_000, remaining);

        // F12 (PRO-262): offered whenever the executor's own two-search cap
        // and the shared eight-call cap both still have room -- otherwise
        // this round's body is byte-identical to today's F11 one.
        const hostedWebSearchRemaining =
          tools.hostedWebSearch?.remainingCalls() ?? 0;
        const offerHostedWebSearch = hostedWebSearchRemaining > 0;
        const roundTools: readonly SourcingChatOpenAIToolEntry[] =
          offerHostedWebSearch
            ? [
                ...toolDefinitions,
                { external_web_access: true, type: "web_search" as const },
              ]
            : toolDefinitions;
        const roundInclude = offerHostedWebSearch
          ? ([
              "reasoning.encrypted_content",
              "web_search_call.action.sources",
            ] as const)
          : (["reasoning.encrypted_content"] as const);
        const roundMaxToolCalls = offerHostedWebSearch
          ? hostedWebSearchRemaining
          : maximumCalls;

        let response: Response;
        try {
          response = await sender.create(
            {
              include: roundInclude,
              input: replayItems,
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              max_tool_calls: roundMaxToolCalls,
              model: request.model,
              parallel_tool_calls: true,
              reasoning: { effort: reasoningEffortOf(request) },
              store: false,
              stream: false,
              text: textFormatValue,
              tool_choice: forceFinal ? "none" : "auto",
              tools: roundTools,
            },
            {
              maxRetries: 0,
              signal: AbortSignal.timeout(perRoundTimeout),
              timeout: perRoundTimeout,
            },
          );
        } catch (error) {
          const classified = classifyOpenAIThrownError(error);
          return failure(classified.errorCode, classified.retryable);
        }

        totalInputTokens += response.usage?.input_tokens ?? 0;
        totalOutputTokens += response.usage?.output_tokens ?? 0;
        roundUsages.push(readResponsesUsage(response));

        if (containsRefusal(response)) {
          return failure("provider_refused", false);
        }
        if (response.error !== null && response.error !== undefined) {
          const classified = classifyOpenAIResponseError(response.error);
          return failure(classified.errorCode, classified.retryable);
        }
        if (
          response.incomplete_details !== null &&
          response.incomplete_details !== undefined
        ) {
          return failure("provider_unavailable", true);
        }

        // F12 (PRO-262). A round with no completed `web_search_call` item is
        // the common case and costs nothing extra. A search the provider did
        // not finish is not counted and is not a failure (PRO-322).
        const webSearchCalls = completedWebSearchCalls(response);
        if (webSearchCalls.length > 0) {
          const hostedResult = await tools.recordHostedRound({
            sources: consultedWebSearchSources(webSearchCalls),
            webSearchCalls: webSearchCalls.length,
          });
          if (hostedResult.outcome === "stale") {
            // `runSourcingChatTurn` checks the executor's own staleness flag
            // immediately after this call returns and overrides whatever is
            // returned here; this failure is never observed.
            return failure("provider_unavailable", true);
          }
          if (hostedResult.toolCallCount >= maximumCalls) {
            capsReached = true;
          }
        }

        const functionCalls = response.output.filter(
          (item): item is ResponseOutputItem & { type: "function_call" } =>
            item.type === "function_call",
        );

        if (functionCalls.length === 0) {
          const answer = parsedOutcome(
            response,
            totalInputTokens,
            totalOutputTokens,
            sumModelUsage(roundUsages),
            false,
            request,
          );
          return repairFinalAnswer(answer, response);
        }

        // A forced-final round that still calls a tool is a protocol
        // violation: nothing decided the spec, and no result exists to
        // relay back, so the attempt cannot continue.
        if (forceFinal) {
          return failure("sourcing_chat_output_invalid", false, {
            reason: "forced_final_returned_function_call",
          });
        }

        // F12 (PRO-262) adds `web_search_call` so a mixed round's encrypted
        // reasoning never replays without the tool call it followed. An
        // unfinished search is replayed as it came for the same reason
        // (PRO-322): the output is passed back whole, never edited.
        const replayableOutputItems = response.output.filter(
          (item) =>
            item.type === "reasoning" ||
            item.type === "function_call" ||
            item.type === "web_search_call",
        );
        const calls = functionCalls.map((item) => ({
          callId: item.call_id,
          name: item.name,
          rawArguments: item.arguments,
        }));

        const result = await tools.executeRound(calls);
        if (result.outcome === "stale") {
          // `runSourcingChatTurn` checks the executor's own staleness flag
          // immediately after this call returns and overrides whatever is
          // returned here; this failure is never observed.
          return failure("provider_unavailable", true);
        }
        if (result.toolCallCount >= maximumCalls) {
          capsReached = true;
        }

        const outputItems: readonly ReplayInputItem[] = result.outputs.map(
          (output) =>
            Object.freeze({
              call_id: output.callId,
              output: output.output,
              type: "function_call_output" as const,
            }),
        );
        replayItems = Object.freeze([
          ...replayItems,
          ...replayableOutputItems,
          ...outputItems,
        ]);
      }
    },
  });
}

/**
 * The real, narrow Responses sender alone, with no port wrapped around it.
 * F14 (PRO-264)'s sourcing canary needs exactly this -- a thin per-round
 * timing wrapper around the real sender -- and has no other way to build one
 * without importing the raw `openai` client type itself from a script
 * outside this package.
 */
export function createOpenAISourcingChatSender(
  apiKey: string,
): SourcingChatOpenAIResponseSender {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: toolFreeTimeoutMilliseconds,
  });
  return Object.freeze({
    create: (body, options) =>
      client.responses.create(
        body as unknown as ResponseCreateParamsNonStreaming,
        options,
      ),
  });
}

export function createOpenAISourcingChatAgent(
  apiKey: string,
): SourcingChatAgentPort {
  return createOpenAISourcingChatAgentFromSender(
    createOpenAISourcingChatSender(apiKey),
  );
}

/**
 * What the worker holds when no key is configured. It fails closed with the
 * state the card names rather than leaving a turn processing forever, and
 * nothing is spent.
 */
export const unavailableSourcingChatAgent: SourcingChatAgentPort =
  Object.freeze({
    respond: async () => failure("configuration_unavailable", false),
  });
