/**
 * Import-inert operator command for A5-21 Person Enrich. The default is a
 * no-read, no-call preview; execution requires the exact reviewed packet.
 */
import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import {
  a5PersonEnrichCanaryCases,
  a5PersonEnrichCanaryPlan,
  a5PersonEnrichCanaryReserveCredits,
  a5PersonEnrichCanarySourceChecksum,
  executeA5PersonEnrichCanary,
  type A5PersonEnrichCanaryCase,
} from "./a5-person-enrich-canary-core.ts";

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

/** The shared journal lives beside every worktree's git common directory. */
function journalDirectory(root: string): string {
  const common = execFileSync("git", ["rev-parse", "--git-common-dir"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  if (common === "") throw new Error("Canary journal unavailable.");
  return resolve(realpathSync(resolve(root, common)), "provena-a5-canaries");
}

export async function runA5PersonEnrichCanaryCommand(args: readonly string[]) {
  const caseId = a5PersonEnrichCanaryCases.find(
    (item) => item === flag(args, "--case"),
  ) as A5PersonEnrichCanaryCase | undefined;
  if (caseId === undefined) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
  const plan = a5PersonEnrichCanaryPlan(caseId);
  const sourceChecksum = await a5PersonEnrichCanarySourceChecksum(root);
  if (!args.includes("--execute")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          sourceChecksum,
          freeAccountCallsBeforePaid: plan.maximumMilliCredits > 0 ? 2 : 0,
          freeAccountCallsAfterPaid: plan.maximumMilliCredits > 0 ? 2 : 0,
          reserveCredits: a5PersonEnrichCanaryReserveCredits,
          journal: plan.journaled
            ? "<git-common-dir>/provena-a5-canaries/"
            : "none_free_account_reads",
          automaticRetry: false,
          rawResponseRetention: "memory_only_redacted_shape",
          operatorAssessment: "required",
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  if (
    flag(args, "--source-checksum") !== sourceChecksum ||
    flag(args, "--request-checksum") !== plan.requestChecksum ||
    !args.includes("--live-verification-authorized")
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const journal = createA5CanaryJournal(
    journalDirectory(root),
    process.getuid?.(),
  );
  try {
    const report = await executeA5PersonEnrichCanary(
      {
        caseId,
        authorizedRequestChecksum: plan.requestChecksum,
        sourceChecksum,
      },
      {
        claim: journal.claim,
        now: Date.now,
        wait: (milliseconds) =>
          new Promise((done) => setTimeout(done, milliseconds)),
        fetchApi: fetch,
        loadApiKey: async () => {
          const { loadA5SelectedWorkflowsCrustConfig } =
            await import("./a5-crustdata-probe.ts");
          const { apiKey } = await loadA5SelectedWorkflowsCrustConfig();
          if (!apiKey) throw new Error("Canary configuration unavailable.");
          return apiKey;
        },
        createPersonEnrich: async (options) => {
          const { createCrustPersonEnrich } =
            await import("@provena/integrations/crust");
          return createCrustPersonEnrich(options);
        },
        normalizers: async () => {
          const {
            normalizeSourcingDevPlatformEvidence,
            normalizeSourcingEnrichedProfile,
          } = await import("@provena/application");
          return {
            devPlatform: normalizeSourcingDevPlatformEvidence,
            profile: normalizeSourcingEnrichedProfile,
          };
        },
      },
    );
    if (plan.journaled) await journal.finish(report);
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
  void runA5PersonEnrichCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
