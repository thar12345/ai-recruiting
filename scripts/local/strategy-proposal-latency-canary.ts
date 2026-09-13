/**
 * PRO-195 Strategy expansion and recent-feedback review latency canary.
 * Importing it is inert; the default preview reads no credential and calls
 * nothing. `--diagnose` measures elapsed time and token usage through a
 * transport with a long deadline and optional reasoning or output-cap
 * overrides; `--execute` calls the production adapters with the limits the
 * prompt's policy pins. Both write only closed tokens, counts, timings and
 * usage under `docs/plans/a5-crustdata-sourcing/evidence/pro-195/`.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadA5SelectedWorkflowsCrustConfig } from "../providers/a5-crustdata-probe.ts";
import {
  buildStrategyExpansionLatencyInput,
  buildStrategyFeedbackReviewLatencyInput,
  distribution,
  reviewStrategyExpansionOutcome,
  reviewStrategyFeedbackReviewOutcome,
  runBounded,
  strategyProposalLatencyCanaryPlan,
  strategyProposalLatencyInvocation,
  verifyStrategyProposalLatencyPin,
  type StrategyProposalLatencyCapability,
  type StrategyProposalLatencyPrompt,
} from "./strategy-proposal-latency-canary-core.ts";

const evidenceDirectory = fileURLToPath(
  new URL(
    "../../docs/plans/a5-crustdata-sourcing/evidence/pro-195/",
    import.meta.url,
  ),
);

async function nextEvidencePath(prefix: string): Promise<string> {
  await mkdir(evidenceDirectory, { recursive: true });
  const pattern = new RegExp(`^${prefix}-(\\d+)\\.json$`, "u");
  const runs = (await readdir(evidenceDirectory)).flatMap((name) => {
    const match = pattern.exec(name);
    return match === null ? [] : [Number(match[1])];
  });
  return join(evidenceDirectory, `${prefix}-${Math.max(0, ...runs) + 1}.json`);
}

async function openAIApiKey(): Promise<string | undefined> {
  return (
    await loadA5SelectedWorkflowsCrustConfig("OPENAI_API_KEY")
  ).apiKey?.trim();
}

type Overrides = Readonly<{
  effort: "low" | "medium" | "minimal" | null;
  maxOutputTokens: number | null;
}>;

type TransportRecord = {
  completeOutputText: string | null;
  elapsedMs: number;
  errorCode: string | null;
  errorParam: string | null;
  httpStatus: number | null;
  incompleteReason: string | null;
  inputTokens: number | null;
  nullBlockCount: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  responseStatus: string | null;
  thrown: boolean;
};

const diagnosticDeadlineMs = 240_000;

/**
 * Diagnosis only: a Responses transport with a long abort that applies the
 * requested measurement overrides. It keeps the output in memory solely to
 * derive closed contract issue paths; a compact answer is restored from the
 * request's own base first, as the adapter does.
 */
function diagnosticSender(
  apiKey: string,
  overrides: Overrides,
  prompt: StrategyProposalLatencyPrompt,
  records: TransportRecord[],
) {
  return {
    create: async (body: Record<string, unknown>) => {
      const started = Date.now();
      const record: TransportRecord = {
        completeOutputText: null,
        elapsedMs: 0,
        errorCode: null,
        errorParam: null,
        httpStatus: null,
        incompleteReason: null,
        inputTokens: null,
        nullBlockCount: null,
        outputTokens: null,
        reasoningTokens: null,
        responseStatus: null,
        thrown: false,
      };
      records.push(record);
      const sent: Record<string, unknown> = { ...body };
      if (overrides.maxOutputTokens !== null)
        sent.max_output_tokens = overrides.maxOutputTokens;
      if (overrides.effort !== null)
        sent.reasoning = { effort: overrides.effort };
      try {
        const response = await fetch("https://api.openai.com/v1/responses", {
          body: JSON.stringify(sent),
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          method: "POST",
          signal: AbortSignal.timeout(diagnosticDeadlineMs),
        });
        record.httpStatus = response.status;
        const json = (await response.json()) as {
          error?: { code?: unknown; param?: unknown };
          incomplete_details?: { reason?: string } | null;
          output?: {
            content?: { text?: string; type?: string }[];
            type?: string;
          }[];
          status?: string;
          usage?: {
            input_tokens?: number;
            output_tokens?: number;
            output_tokens_details?: { reasoning_tokens?: number };
          };
        };
        record.elapsedMs = Date.now() - started;
        if (!response.ok) {
          // Only a closed error code and the request parameter path it names.
          record.errorCode =
            typeof json.error?.code === "string" &&
            /^[a-z_]{1,64}$/u.test(json.error.code)
              ? json.error.code
              : null;
          record.errorParam =
            typeof json.error?.param === "string" &&
            /^[A-Za-z0-9_.[\]$/-]{1,200}$/u.test(json.error.param)
              ? json.error.param
              : null;
          throw new Error("provider_http_error");
        }
        record.responseStatus = json.status ?? null;
        record.incompleteReason = json.incomplete_details?.reason ?? null;
        record.inputTokens = json.usage?.input_tokens ?? null;
        record.outputTokens = json.usage?.output_tokens ?? null;
        record.reasoningTokens =
          json.usage?.output_tokens_details?.reasoning_tokens ?? null;
        const outputText = (json.output ?? [])
          .filter((item) => item.type === "message")
          .flatMap((item) => item.content ?? [])
          .filter((content) => content.type === "output_text")
          .map((content) => content.text ?? "")
          .join("");
        record.completeOutputText = outputText;
        if (prompt === "v6" && outputText !== "") {
          try {
            const compact = JSON.parse(outputText) as {
              afterState?: Record<string, unknown>;
            };
            record.nullBlockCount = ["criteria", "filters"].filter(
              (block) => compact.afterState?.[block] === null,
            ).length;
            const { withUnchangedStrategyBlocks } =
              await import("@provena/integrations/strategy/openai-expansion");
            const { baseContent } = JSON.parse(String(body.input)) as {
              baseContent: { criteria: unknown; filters: unknown };
            };
            record.completeOutputText = JSON.stringify(
              withUnchangedStrategyBlocks(compact, baseContent),
            );
          } catch {
            // Invalid JSON is reported as such by the closed issue check.
          }
        }
        return { ...json, output_text: outputText } as never;
      } catch (error) {
        record.elapsedMs = Date.now() - started;
        record.thrown = true;
        throw error;
      }
    },
  };
}

async function closedIssues(
  capability: StrategyProposalLatencyCapability,
  outputText: string | null,
) {
  if (outputText === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(outputText);
  } catch {
    return Object.freeze({ json: "invalid" as const, issues: [] });
  }
  const contracts = await import("@provena/contracts");
  const withoutNull = (value: unknown) => {
    const record = value as { afterState?: { filters?: { routes?: unknown } } };
    if (record?.afterState?.filters?.routes !== null) return value;
    const filters: Record<string, unknown> = { ...record.afterState.filters };
    delete filters.routes;
    return { ...record, afterState: { ...record.afterState, filters } };
  };
  const result = (
    capability === "expansion"
      ? contracts.strategyExpansionProviderOutputSchema
      : contracts.strategyFeedbackReviewProviderOutputSchema
  ).safeParse(withoutNull(parsed));
  return Object.freeze({
    json: "valid" as const,
    issues: result.success
      ? []
      : result.error.issues.slice(0, 20).map((issue) =>
          Object.freeze({
            code: issue.code,
            // Normalizer refusals carry a closed strategy_* code as message.
            message: /^strategy_[a-z_]+$/u.test(issue.message)
              ? issue.message
              : null,
            path: issue.path.map((segment) => String(segment)).join("."),
          }),
        ),
  });
}

type ParsedArguments = Readonly<{
  capability: StrategyProposalLatencyCapability;
  concurrency: number;
  mode: "diagnose" | "execute";
  overrides: Overrides;
  prompt: StrategyProposalLatencyPrompt;
  samples: number;
}>;

export function parseStrategyProposalLatencyArguments(
  args: readonly string[],
): ParsedArguments | null {
  const [modeFlag, ...rest] = args;
  const mode =
    modeFlag === "--diagnose"
      ? "diagnose"
      : modeFlag === "--execute"
        ? "execute"
        : null;
  if (mode === null || rest.length % 2 !== 0) return null;
  const options = new Map<string, string>();
  for (let index = 0; index < rest.length; index += 2) {
    const key = rest[index]!;
    if (options.has(key)) return null;
    options.set(key, rest[index + 1]!);
  }
  const allowed = new Set([
    "--capability",
    "--concurrency",
    "--effort",
    "--max-output-tokens",
    "--prompt",
    "--samples",
  ]);
  if ([...options.keys()].some((key) => !allowed.has(key))) return null;
  const capability = options.get("--capability");
  const prompt = options.get("--prompt") ?? "v6";
  const samples = Number(options.get("--samples") ?? "1");
  const concurrency = Number(options.get("--concurrency") ?? "2");
  const effort = options.get("--effort") ?? null;
  const maxOutput = options.has("--max-output-tokens")
    ? Number(options.get("--max-output-tokens"))
    : null;
  if (
    (capability !== "expansion" && capability !== "feedbackReview") ||
    (prompt !== "v5" && prompt !== "v6") ||
    !Number.isSafeInteger(samples) ||
    samples < 1 ||
    samples > 20 ||
    !Number.isSafeInteger(concurrency) ||
    concurrency < 1 ||
    concurrency > 4 ||
    (effort !== null &&
      effort !== "minimal" &&
      effort !== "low" &&
      effort !== "medium") ||
    (maxOutput !== null &&
      (!Number.isSafeInteger(maxOutput) ||
        maxOutput < 1_000 ||
        maxOutput > 32_000))
  )
    return null;
  // Overrides change what is measured, so production execution refuses them.
  if (mode === "execute" && (effort !== null || maxOutput !== null))
    return null;
  return Object.freeze({
    capability,
    concurrency,
    mode,
    overrides: Object.freeze({
      effort: effort as Overrides["effort"],
      maxOutputTokens: maxOutput,
    }),
    prompt,
    samples,
  });
}

async function reviewedOutputSchema(
  capability: StrategyProposalLatencyCapability,
  prompt: StrategyProposalLatencyPrompt,
) {
  if (capability === "expansion") {
    const module =
      await import("@provena/integrations/strategy/openai-expansion");
    return prompt === "v6"
      ? module.strategyExpansionOpenAIJsonSchemaV3CompactCohortRoutes
      : module.strategyExpansionOpenAIJsonSchemaV3CohortRoutes;
  }
  const module =
    await import("@provena/integrations/strategy/openai-feedback-review");
  return prompt === "v6"
    ? module.strategyFeedbackReviewOpenAIJsonSchemaV3CompactCohortRoutes
    : module.strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes;
}

export async function runStrategyProposalLatencyCanaryCommand(
  args: readonly string[],
): Promise<number> {
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    const pins = await Promise.all(
      (["expansion", "feedbackReview"] as const).flatMap((capability) =>
        (["v5", "v6"] as const).map(async (prompt) => {
          const pin = verifyStrategyProposalLatencyPin(
            capability,
            prompt,
            await reviewedOutputSchema(capability, prompt),
          );
          return [
            `${capability}.${prompt}`,
            {
              schemaHashMatched: pin.schemaHashMatched,
              templateHashMatched: pin.templateHashMatched,
            },
          ] as const;
        }),
      ),
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          credentialRead: false,
          providerCalls: 0,
          plan: strategyProposalLatencyCanaryPlan(),
          pins: Object.fromEntries(pins),
          evidence: "docs/plans/a5-crustdata-sourcing/evidence/pro-195/",
        },
        null,
        2,
      )}\n`,
    );
    return pins.every(
      ([, pin]) => pin.schemaHashMatched && pin.templateHashMatched,
    )
      ? 0
      : 1;
  }
  const parsed = parseStrategyProposalLatencyArguments(args);
  if (parsed === null) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const pin = verifyStrategyProposalLatencyPin(
    parsed.capability,
    parsed.prompt,
    await reviewedOutputSchema(parsed.capability, parsed.prompt),
  );
  if (!pin.schemaHashMatched || !pin.templateHashMatched) {
    process.stdout.write('{"code":"hash_pin_mismatch_no_requests"}\n');
    return 1;
  }
  // Local diagnosis only: raw synthetic outputs go to a directory outside the
  // repository and never into committed evidence.
  const debugDirectory = process.env.STRATEGY_PROPOSAL_CANARY_DEBUG_DIR;
  if (
    debugDirectory !== undefined &&
    (parsed.mode !== "diagnose" ||
      resolve(debugDirectory).startsWith(
        fileURLToPath(new URL("../../", import.meta.url)),
      ))
  ) {
    process.stdout.write('{"code":"invalid_debug_directory_no_requests"}\n');
    return 2;
  }
  const apiKey = await openAIApiKey();
  if (!apiKey) {
    process.stdout.write('{"code":"configuration_unavailable_no_requests"}\n');
    return 2;
  }
  const invocation = strategyProposalLatencyInvocation(
    parsed.capability,
    parsed.prompt,
  );
  const metadata = Object.freeze({
    maximumOutputTokens: invocation.maximumOutputTokens,
    model: invocation.model,
    promptSchemaHash: pin.schemaHash,
    promptTemplate: pin.template!,
    timeoutMilliseconds: invocation.timeoutMilliseconds,
  });
  const started = new Date().toISOString();
  const samples = await runBounded(
    parsed.samples,
    parsed.concurrency,
    async (index) => {
      const records: TransportRecord[] = [];
      const sender =
        parsed.mode === "diagnose"
          ? diagnosticSender(apiKey, parsed.overrides, parsed.prompt, records)
          : null;
      const wallStarted = Date.now();
      let review;
      if (parsed.capability === "expansion") {
        const module =
          await import("@provena/integrations/strategy/openai-expansion");
        const agent =
          sender === null
            ? module.createOpenAIStrategyExpansionAgent(apiKey)
            : module.createOpenAIStrategyExpansionAgentFromSender(
                sender as never,
              );
        const input = buildStrategyExpansionLatencyInput();
        review = reviewStrategyExpansionOutcome(
          input,
          await agent.generate(input, metadata),
        );
      } else {
        const module =
          await import("@provena/integrations/strategy/openai-feedback-review");
        const agent =
          sender === null
            ? module.createOpenAIStrategyFeedbackReviewAgent(apiKey)
            : module.createOpenAIStrategyFeedbackReviewAgentFromSender(
                sender as never,
              );
        const input = buildStrategyFeedbackReviewLatencyInput();
        review = reviewStrategyFeedbackReviewOutcome(
          input,
          await agent.generate(input, metadata),
        );
      }
      const wallElapsedMs = Date.now() - wallStarted;
      const record = records[0];
      if (debugDirectory !== undefined && record?.completeOutputText) {
        await mkdir(debugDirectory, { recursive: true });
        await writeFile(
          join(
            debugDirectory,
            `${parsed.capability}-${Date.now()}-${index + 1}.json`,
          ),
          record.completeOutputText,
          { flag: "wx" },
        );
      }
      return Object.freeze({
        sample: index + 1,
        wallElapsedMs,
        ...review,
        transport:
          record === undefined
            ? null
            : Object.freeze({
                elapsedMs: record.elapsedMs,
                httpStatus: record.httpStatus,
                errorCode: record.errorCode,
                errorParam: record.errorParam,
                responseStatus: record.responseStatus,
                incompleteReason: record.incompleteReason,
                inputTokens: record.inputTokens,
                outputTokens: record.outputTokens,
                reasoningTokens: record.reasoningTokens,
                nullBlockCount: record.nullBlockCount,
                thrown: record.thrown,
                contract: await closedIssues(
                  parsed.capability,
                  record.completeOutputText,
                ),
              }),
      });
    },
  );
  const completedTransport = samples.flatMap((sample) =>
    sample.transport !== null && sample.transport.responseStatus !== null
      ? [sample.transport]
      : [],
  );
  const numbers = (values: readonly (number | null)[]) =>
    values.filter((value): value is number => value !== null);
  const evidence = Object.freeze({
    schemaVersion: 1,
    observedAt: started,
    provider: "openai",
    mode: parsed.mode,
    capability: parsed.capability,
    prompt: parsed.prompt,
    promptId: pin.promptId,
    promptTemplateSha256: pin.templateSha256,
    model: invocation.model,
    automaticRetry: false,
    concurrency: parsed.concurrency,
    adapterLimits: Object.freeze({
      maximumOutputTokens: invocation.maximumOutputTokens,
      timeoutMilliseconds: invocation.timeoutMilliseconds,
    }),
    overrides: parsed.mode === "diagnose" ? parsed.overrides : null,
    transportDeadlineMs:
      parsed.mode === "diagnose" ? diagnosticDeadlineMs : null,
    providerCalls: samples.length,
    passedCount: samples.filter((sample) => sample.passed).length,
    summary: Object.freeze({
      wallElapsedMs: distribution(
        samples.map((sample) => sample.wallElapsedMs),
      ),
      completedElapsedMs: distribution(
        completedTransport.map((transport) => transport.elapsedMs),
      ),
      inputTokens: distribution(
        numbers(
          samples.map(
            (sample) =>
              sample.transport?.inputTokens ??
              sample.usage?.inputTokens ??
              null,
          ),
        ),
      ),
      outputTokens: distribution(
        numbers(
          samples.map(
            (sample) =>
              sample.transport?.outputTokens ??
              sample.usage?.outputTokens ??
              null,
          ),
        ),
      ),
      reasoningTokens: distribution(
        numbers(
          completedTransport.map((transport) => transport.reasoningTokens),
        ),
      ),
    }),
    samples,
  });
  const serialized = `${JSON.stringify(evidence, null, 2)}\n`;
  const capabilityName =
    parsed.capability === "expansion" ? "expansion" : "feedback-review";
  await writeFile(
    await nextEvidencePath(
      `strategy-proposal-latency-${parsed.mode}-${capabilityName}-${parsed.prompt}-run`,
    ),
    serialized,
    { flag: "wx" },
  );
  process.stdout.write(
    `${JSON.stringify({
      capability: parsed.capability,
      mode: parsed.mode,
      prompt: parsed.prompt,
      passedCount: evidence.passedCount,
      providerCalls: evidence.providerCalls,
      summary: evidence.summary,
      outcomes: samples.map((sample) => [
        sample.outcome,
        sample.providerErrorCode,
        sample.failingChecks.join("|"),
      ]),
    })}\n`,
  );
  return evidence.passedCount === samples.length ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runStrategyProposalLatencyCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      // Never serialize the exception: provider errors may echo request data.
      process.stdout.write('{"code":"canary_failed_no_evidence"}\n');
      process.exitCode = 3;
    });
}
