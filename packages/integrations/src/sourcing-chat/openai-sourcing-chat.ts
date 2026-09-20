import "server-only";

import type {
  SourcingChatAgentOutcome,
  SourcingChatAgentPort,
  SourcingChatAgentRequest,
  SourcingChatTurnFailureCode,
} from "@provena/application";
import {
  findCompaniesToolName,
  renderSourcingCompanyFieldCatalogPrompt,
  sourcingChatToolMaximumCallsPerTurn,
  sourcingChatTurnOutputSchema,
} from "@provena/contracts";
import OpenAI from "openai";
import type {
  Response,
  ResponseCreateParamsNonStreaming,
} from "openai/resources/responses/responses";

import {
  classifyOpenAIResponseError,
  classifyOpenAIThrownError,
} from "../openai-provider-failure.ts";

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
 * string, and the deadline stays a flat sixty seconds. This is the exact
 * case `openai-sourcing-chat.test.ts`'s original "no tools" assertion still
 * covers.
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
 * The model, the prompt and the JSON schema come from the stored
 * `ai_prompt_versions` row the claim loaded, never from a constant here. The
 * agent's raw JSON envelope is validated against `sourcingChatTurnOutputSchema`
 * -- reply, assumptions, and a spec that may be null for a first-turn
 * clarifying question -- before this adapter returns it; the closed spec
 * shape itself is `runSourcingChatTurn`'s concern once `spec` is non-null.
 */

type ResponseOutputItem = Response["output"][number];

type ReplayInputItem =
  | Readonly<{ content: string; role: "user" }>
  | ResponseOutputItem
  | Readonly<{ call_id: string; output: string; type: "function_call_output" }>;

type SourcingChatOpenAIToolFreeRequest = Readonly<{
  input: string;
  instructions: string;
  max_output_tokens: 6_000;
  model: string;
  reasoning: Readonly<{ effort: "low" }>;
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

type SourcingChatOpenAIToolRequest = Readonly<{
  include: readonly ["reasoning.encrypted_content"];
  input: readonly ReplayInputItem[];
  instructions: string;
  max_output_tokens: 6_000;
  max_tool_calls: typeof sourcingChatToolMaximumCallsPerTurn;
  model: string;
  parallel_tool_calls: true;
  reasoning: Readonly<{ effort: "low" }>;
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
  tools: readonly Readonly<{
    name: string;
    parameters: Record<string, unknown>;
    strict: true;
    type: "function";
  }>[];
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(
  errorCode: SourcingChatTurnFailureCode,
  retryable: boolean,
): SourcingChatAgentOutcome {
  return Object.freeze({ errorCode, outcome: "failed", retryable });
}

function containsRefusal(response: Response): boolean {
  return response.output.some(
    (item) =>
      item.type === "message" &&
      item.content.some((content) => content.type === "refusal"),
  );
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
        memberMessage: turn.memberMessage,
      })),
      newMessage: request.memberMessage,
    },
  });
}

/** Parses and validates the model's final JSON envelope. `inputTokenCount`
 * and `outputTokenCount` are the caller's own running totals across every
 * round, not just this one -- usage is summed across the whole tool loop. */
function parsedOutcome(
  response: Response,
  inputTokenCount: number,
  outputTokenCount: number,
): SourcingChatAgentOutcome {
  let rawOutput: unknown;
  try {
    rawOutput = JSON.parse(response.output_text);
  } catch {
    return failure("sourcing_chat_output_invalid", false);
  }
  const parsed = sourcingChatTurnOutputSchema.safeParse(rawOutput);
  if (!parsed.success) {
    return failure("sourcing_chat_output_invalid", false);
  }
  return Object.freeze({
    assumptions: parsed.data.assumptions,
    // Cost is priced from usage by the operations lane, as every OpenAI
    // adapter here leaves it.
    costMinor: 0,
    inputTokenCount,
    outcome: "drafted" as const,
    outputTokenCount,
    reply: parsed.data.reply,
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
        `sourcing_chat_turn_v${request.schemaVersion}`,
        request.outputSchema,
      );

      if (request.tools === null) {
        let response: Response;
        try {
          response = await sender.create(
            {
              input: chatInput(request),
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              model: request.model,
              reasoning: { effort: "low" },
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
        return parsedOutcome(
          response,
          response.usage?.input_tokens ?? 0,
          response.usage?.output_tokens ?? 0,
        );
      }

      // --- The bounded tool loop -------------------------------------------
      const tools = request.tools;
      if (tools.definitions.length === 0) {
        return failure("configuration_unavailable", false);
      }
      const toolDefinitions = tools.definitions.map((definition) =>
        Object.freeze({
          name: definition.name,
          parameters: definition.parameters,
          strict: true as const,
          type: "function" as const,
        }),
      );

      const startedAt = Date.now();
      let totalInputTokens = 0;
      let totalOutputTokens = 0;
      let replayItems: readonly ReplayInputItem[] = Object.freeze([
        Object.freeze({ content: chatInput(request), role: "user" as const }),
      ]);
      let capsReached = false;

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

        let response: Response;
        try {
          response = await sender.create(
            {
              include: ["reasoning.encrypted_content"],
              input: replayItems,
              instructions: request.promptTemplate,
              max_output_tokens: 6_000,
              max_tool_calls: sourcingChatToolMaximumCallsPerTurn,
              model: request.model,
              parallel_tool_calls: true,
              reasoning: { effort: "low" },
              store: false,
              stream: false,
              text: textFormatValue,
              tool_choice: forceFinal ? "none" : "auto",
              tools: toolDefinitions,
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

        const functionCalls = response.output.filter(
          (item): item is ResponseOutputItem & { type: "function_call" } =>
            item.type === "function_call",
        );

        if (functionCalls.length === 0) {
          return parsedOutcome(response, totalInputTokens, totalOutputTokens);
        }

        // A forced-final round that still calls a tool is a protocol
        // violation: nothing decided the spec, and no result exists to
        // relay back, so the attempt cannot continue.
        if (forceFinal) {
          return failure("sourcing_chat_output_invalid", false);
        }

        const replayableOutputItems = response.output.filter(
          (item) => item.type === "reasoning" || item.type === "function_call",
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
        if (result.toolCallCount >= sourcingChatToolMaximumCallsPerTurn) {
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

export function createOpenAISourcingChatAgent(
  apiKey: string,
): SourcingChatAgentPort {
  const client = new OpenAI({
    apiKey,
    maxRetries: 0,
    timeout: toolFreeTimeoutMilliseconds,
  });
  return createOpenAISourcingChatAgentFromSender({
    create: (body, options) =>
      client.responses.create(
        body as unknown as ResponseCreateParamsNonStreaming,
        options,
      ),
  });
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
