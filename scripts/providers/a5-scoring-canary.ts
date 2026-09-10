/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5ScoringCanaryPlan,
  executeA5ScoringCanary,
} from "./a5-scoring-canary-core.ts";

export async function runA5ScoringCanaryCommand(args: readonly string[]) {
  const plan = a5ScoringCanaryPlan(
    await readFile(
      new URL(
        "../../supabase/migrations/20260909010000_activate_candidate_scoring.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          freeMetadataCalls: 0,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "separate_spend_authorization",
            "isolated_account_confirmed",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          sourcePiiRetention: "synthetic_only_no_product_data",
          operatorAssessment: "required",
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  if (
    args.length !== 6 ||
    args[0] !== "--execute" ||
    args[1] !== "--source-sha" ||
    !/^[0-9a-f]{40}$/u.test(args[2] ?? "") ||
    args[3] !== "--request-checksum" ||
    args[4] !== plan.requestChecksum ||
    args[5] !== "--isolated-account-confirmed"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { sourceSha, journalDirectory } = verifyA5CanarySource({
    root,
    kind: "scoring",
    expectedSourceSha: args[2] ?? "",
  });
  const journal = createA5CanaryJournal(journalDirectory, process.getuid?.());
  try {
    const report = await executeA5ScoringCanary(
      plan,
      {
        authorizedRequestChecksum: args[4],
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        createScorer: async () => {
          const { apiKey } =
            await loadA5SelectedWorkflowsCrustConfig("OPENAI_API_KEY");
          if (!apiKey) throw new Error("Canary configuration unavailable.");
          const { createOpenAICandidateScorer } =
            await import("@provena/integrations/sourcing/openai");
          return createOpenAICandidateScorer(apiKey);
        },
      },
    );
    await journal.finish(report);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    // A machine result never stands in for the required operator assessment.
    return 2;
  } finally {
    await journal.close();
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runA5ScoringCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
