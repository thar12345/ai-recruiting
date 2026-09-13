/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5ScoringCanaryPlan,
  a5ScoringStage2LimitsCases,
  a5ScoringStage2MeasureCases,
  a5ScoringStage2MeasurePlan,
  a5ScoringV3CanaryPlan,
  a5ScoringV4CanaryPlan,
  a5ScoringV5CanaryPlan,
  a5Stage2ThrownObservation,
  executeA5ScoringCanary,
  executeA5ScoringStage2Measure,
  executeA5ScoringV3Canary,
  observeA5Stage2Response,
  type A5ScoringStage2LimitsCase,
  type A5ScoringStage2MeasureCase,
  type A5ScoringV3CanaryCase,
  type A5ScoringV4CanaryCase,
  type A5ScoringV5CanaryCase,
  type A5Stage2ResponseObservation,
} from "./a5-scoring-canary-core.ts";

const v3Cases: readonly A5ScoringV3CanaryCase[] = [
  "scorer_v3_engineer",
  "scorer_v3_thin",
];
const v4Cases: readonly A5ScoringV4CanaryCase[] = [
  "scorer_v4_nyc_engineer",
  "scorer_v4_remote_engineer",
];
const v5Cases: readonly A5ScoringV5CanaryCase[] = [
  "scorer_v5_enriched_engineer",
  "scorer_v5_enriched_outside_boundary",
  "scorer_v5_enriched_silent_summary",
  "scorer_v5_input_bounds",
  "scorer_v5_thin_github",
  "scorer_v5_thin_no_github",
];

/** The one migration that seeds scorer prompt v5 from v4. */
async function promptV5Migration(): Promise<string> {
  const directory = new URL("../../supabase/migrations/", import.meta.url);
  const matches: string[] = [];
  for (const name of (await readdir(directory)).sort()) {
    if (!name.endsWith(".sql")) continue;
    const text = await readFile(new URL(name, directory), "utf8");
    if (text.includes("||$v5_amendment$") && text.includes("candidate_scoring"))
      matches.push(text);
  }
  const [migration] = matches;
  if (matches.length !== 1 || migration === undefined)
    throw new Error("Reviewed scoring prompt unavailable.");
  return migration;
}

const readMigration = (path: string) =>
  readFile(
    new URL(`../../supabase/migrations/${path}`, import.meta.url),
    "utf8",
  );

/**
 * `--case scorer_v3_*` exercises inactive scorer prompt v3 and
 * `--case scorer_v4_*` inactive prompt v4 (classifier v2 relocation rule) on
 * synthetic profiles under the user's dated live-verification approval. It
 * never activates a stored prompt or reads product data. The first
 * prompt_v3_* attempts stay journaled: the adapter refused them before
 * dispatch.
 */
async function runA5ScoringV3CanaryCommand(
  caseId: A5ScoringV3CanaryCase | A5ScoringV4CanaryCase | A5ScoringV5CanaryCase,
  args: readonly string[],
) {
  const promptV2Migration = await readMigration(
    "20260910201641_ground_candidate_scoring_evidence.sql",
  );
  const promptV3Migration = await readMigration(
    "20260911151000_candidate_scoring_policy_v2.sql",
  );
  const v3Case = v3Cases.find((item) => item === caseId);
  const v4Case = v4Cases.find((item) => item === caseId);
  const v5Case = v5Cases.find((item) => item === caseId);
  const promptV4Migration = await readMigration(
    "20260911170000_candidate_evidence_classifier_v2.sql",
  );
  const plan =
    v3Case !== undefined
      ? a5ScoringV3CanaryPlan(v3Case, promptV2Migration, promptV3Migration)
      : v5Case !== undefined
        ? a5ScoringV5CanaryPlan(
            v5Case,
            promptV2Migration,
            promptV3Migration,
            promptV4Migration,
            await promptV5Migration(),
          )
        : a5ScoringV4CanaryPlan(
            v4Case ?? "scorer_v4_nyc_engineer",
            promptV2Migration,
            promptV3Migration,
            promptV4Migration,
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
            "live_verification_authorized",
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
    args[5] !== "--live-verification-authorized"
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
    const report = await executeA5ScoringV3Canary(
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

/**
 * `--case scorer_v5_stage2_measure_*` sends one String AI-sized enriched
 * profile to scorer prompt v5 through the production adapter with a
 * measurement-only output cap and deadline; `--case scorer_v5_stage2_limits_*`
 * sends the same request under the reviewed Stage-2 limits without any
 * override. Both report output tokens, reasoning tokens and latency. Neither
 * activates a prompt or reads product data.
 */
async function runA5ScoringStage2MeasureCommand(
  caseId: A5ScoringStage2MeasureCase | A5ScoringStage2LimitsCase,
  args: readonly string[],
) {
  const plan = a5ScoringStage2MeasurePlan(
    caseId,
    await readMigration("20260910201641_ground_candidate_scoring_evidence.sql"),
    await readMigration("20260911151000_candidate_scoring_policy_v2.sql"),
    await readMigration("20260911170000_candidate_evidence_classifier_v2.sql"),
    await promptV5Migration(),
  );
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          caseId: plan.caseId,
          requestChecksum: plan.requestChecksum,
          criteriaCount: plan.criteriaCount,
          completeEnvelopeUtf8ByteCount:
            plan.request.completeEnvelopeUtf8ByteCount,
          limitsCase: plan.limitsCase,
          measurementLimits: plan.measurementLimits,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "live_verification_authorized",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          sourcePiiRetention: "synthetic_only_no_product_data",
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
    args[5] !== "--live-verification-authorized"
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
    const report = await executeA5ScoringStage2Measure(
      plan,
      {
        authorizedRequestChecksum: args[4],
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        createMeasuredScorer: async () => {
          const { apiKey } =
            await loadA5SelectedWorkflowsCrustConfig("OPENAI_API_KEY");
          if (!apiKey) throw new Error("Canary configuration unavailable.");
          const {
            createOpenAICandidateScorerFromSender,
            createOpenAICandidateScoringResponseSender,
          } = await import("@provena/integrations/sourcing/openai");
          const sender = createOpenAICandidateScoringResponseSender(apiKey);
          const limits = plan.measurementLimits;
          let observation: A5Stage2ResponseObservation | null = null;
          const scorer = createOpenAICandidateScorerFromSender({
            create: async (body, options) => {
              const startedAt = Date.now();
              try {
                // A limits case sends the adapter's request unchanged.
                const response = plan.limitsCase
                  ? await sender.create(body, options)
                  : await sender.create(
                      {
                        ...body,
                        max_output_tokens: limits.maximumOutputTokens,
                      },
                      {
                        maxRetries: 0,
                        signal: AbortSignal.timeout(
                          limits.requestTimeoutMilliseconds,
                        ),
                        timeout: limits.requestTimeoutMilliseconds,
                      },
                    );
                observation = observeA5Stage2Response(
                  response,
                  Date.now() - startedAt,
                );
                return response;
              } catch (error) {
                observation = a5Stage2ThrownObservation(Date.now() - startedAt);
                throw error;
              }
            },
          });
          return { observation: () => observation, scorer };
        },
      },
    );
    await journal.finish(report);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return 2;
  } finally {
    await journal.close();
  }
}

export async function runA5ScoringCanaryCommand(args: readonly string[]) {
  if (args[0] === "--case") {
    const stage2Case =
      a5ScoringStage2MeasureCases.find((item) => item === args[1]) ??
      a5ScoringStage2LimitsCases.find((item) => item === args[1]);
    if (stage2Case !== undefined)
      return runA5ScoringStage2MeasureCommand(stage2Case, args.slice(2));
    const caseId = [...v3Cases, ...v4Cases, ...v5Cases].find(
      (item) => item === args[1],
    );
    if (caseId === undefined) {
      process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
      return 2;
    }
    return runA5ScoringV3CanaryCommand(caseId, args.slice(2));
  }
  const plan = a5ScoringCanaryPlan(
    await readMigration("20260909010000_activate_candidate_scoring.sql"),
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
