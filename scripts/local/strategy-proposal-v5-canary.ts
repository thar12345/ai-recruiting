/**
 * PRO-186 company-first expansion and recent-feedback prompt canary.
 * Importing it is inert; the default preview reads no credential and calls
 * nothing. `--execute` makes at most two OpenAI calls through the production
 * adapters and writes only closed-token evidence. `--diagnose` drives the same
 * adapters through a transport that records elapsed time, response status and
 * contract issue codes and paths, never provider content.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadA5SelectedWorkflowsCrustConfig } from "../providers/a5-crustdata-probe.ts";
import {
  executeStrategyProposalV5Canary,
  strategyProposalV5CanaryPlan,
  verifyStrategyProposalV5CanaryPin,
} from "./strategy-proposal-v5-canary-core.ts";

const evidenceDirectory = fileURLToPath(
  new URL(
    "../../docs/plans/a5-crustdata-sourcing/evidence/pro-186/",
    import.meta.url,
  ),
);

/** Every run keeps its own numbered evidence; a later run never overwrites one. */
async function nextEvidencePath(prefix: string): Promise<string> {
  await mkdir(evidenceDirectory, { recursive: true });
  const pattern = new RegExp(`^${prefix}-(\\d+)\\.json$`, "u");
  const runs = (await readdir(evidenceDirectory)).flatMap((name) => {
    const match = pattern.exec(name);
    return match === null ? [] : [Number(match[1])];
  });
  return join(evidenceDirectory, `${prefix}-${Math.max(0, ...runs) + 1}.json`);
}

async function reviewedOutputSchemas() {
  const expansion =
    await import("@provena/integrations/strategy/openai-expansion");
  const feedbackReview =
    await import("@provena/integrations/strategy/openai-feedback-review");
  return {
    expansion: expansion.strategyExpansionOpenAIJsonSchemaV3CohortRoutes,
    feedbackReview:
      feedbackReview.strategyFeedbackReviewOpenAIJsonSchemaV3CohortRoutes,
  };
}

/**
 * A key supplied to this one command as process configuration wins; otherwise
 * the reviewed workflows credential selector owns the key boundary.
 */
async function openAIApiKey(): Promise<string | undefined> {
  const supplied = process.env.OPENAI_API_KEY?.trim();
  if (supplied) return supplied;
  return (
    await loadA5SelectedWorkflowsCrustConfig("OPENAI_API_KEY")
  ).apiKey?.trim();
}

type TransportRecord = {
  elapsedMs: number;
  httpStatus: number | null;
  incompleteReason: string | null;
  outputText: string | null;
  responseStatus: string | null;
  thrown: boolean;
};

const diagnosticDeadlineMs = 180_000;

/**
 * A Responses transport for diagnosis only. It replaces the adapter's
 * thirty-second abort with a longer one so the real completion time can be
 * measured, and keeps the output text in memory for closed issue paths.
 */
function diagnosticSender(apiKey: string, records: TransportRecord[]) {
  return {
    create: async (body: unknown) => {
      const started = Date.now();
      const record: TransportRecord = {
        elapsedMs: 0,
        httpStatus: null,
        incompleteReason: null,
        outputText: null,
        responseStatus: null,
        thrown: false,
      };
      records.push(record);
      try {
        const response = await fetch("https://api.openai.com/v1/responses", {
          body: JSON.stringify(body),
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          method: "POST",
          signal: AbortSignal.timeout(diagnosticDeadlineMs),
        });
        record.httpStatus = response.status;
        const json = (await response.json()) as {
          incomplete_details?: { reason?: string } | null;
          output?: {
            content?: { text?: string; type?: string }[];
            type?: string;
          }[];
          status?: string;
        };
        record.elapsedMs = Date.now() - started;
        if (!response.ok) throw new Error("provider_http_error");
        record.responseStatus = json.status ?? null;
        record.incompleteReason = json.incomplete_details?.reason ?? null;
        record.outputText = (json.output ?? [])
          .filter((item) => item.type === "message")
          .flatMap((item) => item.content ?? [])
          .filter((content) => content.type === "output_text")
          .map((content) => content.text ?? "")
          .join("");
        return { ...json, output_text: record.outputText } as never;
      } catch (error) {
        record.elapsedMs = Date.now() - started;
        record.thrown = true;
        throw error;
      }
    },
  };
}

async function closedIssues(
  kind: "expansion" | "feedbackReview",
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
  // The adapters map a null route list to an absent key before parsing.
  const withoutNull = (value: unknown) => {
    const record = value as { afterState?: { filters?: { routes?: unknown } } };
    if (record?.afterState?.filters?.routes !== null) return value;
    const filters: Record<string, unknown> = { ...record.afterState.filters };
    delete filters.routes;
    return { ...record, afterState: { ...record.afterState, filters } };
  };
  const result = (
    kind === "expansion"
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
            path: issue.path.map((segment) => String(segment)).join("."),
          }),
        ),
  });
}

export async function runStrategyProposalV5CanaryCommand(
  args: readonly string[],
): Promise<number> {
  const schemas = await reviewedOutputSchemas();
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    const expansion = verifyStrategyProposalV5CanaryPin(
      "expansion",
      schemas.expansion,
    );
    const feedbackReview = verifyStrategyProposalV5CanaryPin(
      "feedbackReview",
      schemas.feedbackReview,
    );
    const matched = [expansion, feedbackReview].every(
      (pin) => pin.schemaHashMatched && pin.templateHashMatched,
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          credentialRead: false,
          providerCalls: 0,
          plan: strategyProposalV5CanaryPlan(),
          pins: {
            expansion: {
              schemaHashMatched: expansion.schemaHashMatched,
              templateHashMatched: expansion.templateHashMatched,
            },
            feedbackReview: {
              schemaHashMatched: feedbackReview.schemaHashMatched,
              templateHashMatched: feedbackReview.templateHashMatched,
            },
          },
          evidence: "docs/plans/a5-crustdata-sourcing/evidence/pro-186/",
        },
        null,
        2,
      )}\n`,
    );
    return matched ? 0 : 1;
  }
  const mode =
    args.length === 1 && args[0] === "--execute"
      ? "execute"
      : args.length === 1 && args[0] === "--diagnose"
        ? "diagnose"
        : null;
  if (mode === null) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const apiKey = await openAIApiKey();
  if (!apiKey) {
    process.stdout.write('{"code":"configuration_unavailable_no_requests"}\n');
    return 2;
  }
  const expansionModule =
    await import("@provena/integrations/strategy/openai-expansion");
  const feedbackModule =
    await import("@provena/integrations/strategy/openai-feedback-review");
  const expansionRecords: TransportRecord[] = [];
  const feedbackRecords: TransportRecord[] = [];
  const report = await executeStrategyProposalV5Canary({
    createExpansionAgent: async () =>
      mode === "execute"
        ? expansionModule.createOpenAIStrategyExpansionAgent(apiKey)
        : expansionModule.createOpenAIStrategyExpansionAgentFromSender(
            diagnosticSender(apiKey, expansionRecords),
          ),
    createFeedbackReviewAgent: async () =>
      mode === "execute"
        ? feedbackModule.createOpenAIStrategyFeedbackReviewAgent(apiKey)
        : feedbackModule.createOpenAIStrategyFeedbackReviewAgentFromSender(
            diagnosticSender(apiKey, feedbackRecords),
          ),
    expansionOutputSchema: schemas.expansion,
    feedbackReviewOutputSchema: schemas.feedbackReview,
    now: Date.now,
  });
  const transport = async (
    kind: "expansion" | "feedbackReview",
    records: readonly TransportRecord[],
  ) =>
    Promise.all(
      records.map(async (record) =>
        Object.freeze({
          elapsedMs: record.elapsedMs,
          exceededProductionDeadline: record.elapsedMs > 30_000,
          httpStatus: record.httpStatus,
          incompleteReason: record.incompleteReason,
          responseStatus: record.responseStatus,
          thrown: record.thrown,
          contract: await closedIssues(kind, record.outputText),
        }),
      ),
    );
  const evidence =
    mode === "execute"
      ? report
      : Object.freeze({
          ...report,
          mode: "diagnose",
          transportDeadlineMs: diagnosticDeadlineMs,
          transport: Object.freeze({
            expansion: await transport("expansion", expansionRecords),
            feedbackReview: await transport("feedbackReview", feedbackRecords),
          }),
        });
  const serialized = `${JSON.stringify(evidence, null, 2)}\n`;
  await writeFile(
    await nextEvidencePath(
      mode === "execute"
        ? "strategy-proposal-v5-canary-run"
        : "strategy-proposal-v5-diagnostic-run",
    ),
    serialized,
    { flag: "wx" },
  );
  process.stdout.write(serialized);
  return report.outcome === "under_test_passed" ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runStrategyProposalV5CanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      // Never serialize the exception: provider errors may echo request data.
      process.stdout.write('{"code":"canary_failed_no_evidence"}\n');
      process.exitCode = 3;
    });
}
