/**
 * PRO-203 anti-pattern coverage and broad cohort template generation prompt
 * canary. Importing it is inert; the default preview reads no credential and
 * calls nothing. `--execute` makes at most three OpenAI calls and writes only
 * closed-token evidence.
 */
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadA5SelectedWorkflowsCrustConfig } from "../providers/a5-crustdata-probe.ts";
import {
  executeStrategyGenerationV14Canary,
  strategyGenerationV14CanaryPlan,
  verifyStrategyGenerationV14CanaryPins,
} from "./strategy-generation-v14-canary-core.ts";

const evidenceDirectory = fileURLToPath(
  new URL(
    "../../docs/plans/a5-crustdata-sourcing/evidence/pro-203/",
    import.meta.url,
  ),
);
const evidencePattern = /^strategy-generation-v14-canary-run-(\d+)\.json$/u;

/** Every run keeps its own numbered evidence; a later run never overwrites one. */
async function nextEvidencePath(): Promise<string> {
  await mkdir(evidenceDirectory, { recursive: true });
  const runs = (await readdir(evidenceDirectory)).flatMap((name) => {
    const match = evidencePattern.exec(name);
    return match === null ? [] : [Number(match[1])];
  });
  const next = Math.max(0, ...runs) + 1;
  return join(
    evidenceDirectory,
    `strategy-generation-v14-canary-run-${next}.json`,
  );
}

async function reviewedOutputSchema() {
  const module = await import("@provena/integrations/strategy/openai");
  return module.strategyGenerationOpenAIJsonSchemaV3CohortRoutes;
}

/**
 * A key supplied to this one command as process configuration wins; otherwise
 * the reviewed workflows credential selector owns the key boundary.
 */
async function openAIApiKey(): Promise<string | undefined> {
  return (
    await loadA5SelectedWorkflowsCrustConfig("OPENAI_API_KEY")
  ).apiKey?.trim();
}

export async function runStrategyGenerationV14CanaryCommand(
  args: readonly string[],
): Promise<number> {
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    const pins = verifyStrategyGenerationV14CanaryPins(
      await reviewedOutputSchema(),
    );
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          credentialRead: false,
          providerCalls: 0,
          plan: strategyGenerationV14CanaryPlan(),
          pins: {
            schemaHashMatched: pins.schemaHashMatched,
            templateHashMatched: pins.templateHashMatched,
          },
          evidence: "docs/plans/a5-crustdata-sourcing/evidence/pro-203/",
        },
        null,
        2,
      )}\n`,
    );
    return pins.schemaHashMatched && pins.templateHashMatched ? 0 : 1;
  }
  if (args.length !== 1 || args[0] !== "--execute") {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const apiKey = await openAIApiKey();
  if (!apiKey) {
    process.stdout.write('{"code":"configuration_unavailable_no_requests"}\n');
    return 2;
  }
  const report = await executeStrategyGenerationV14Canary({
    createGenerator: async () =>
      (
        await import("@provena/integrations/strategy/openai")
      ).createOpenAIStrategyGenerator(apiKey),
    now: Date.now,
    outputSchema: await reviewedOutputSchema(),
  });
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  await writeFile(await nextEvidencePath(), serialized, { flag: "wx" });
  process.stdout.write(serialized);
  return report.outcome === "under_test_passed" ? 0 : 1;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runStrategyGenerationV14CanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      // Never serialize the exception: provider errors may echo request data.
      process.stdout.write('{"code":"canary_failed_no_evidence"}\n');
      process.exitCode = 3;
    });
}
