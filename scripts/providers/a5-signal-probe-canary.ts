/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import {
  loadA5CanaryCrustAccount,
  readA5CanaryCrustBalance,
} from "./a5-crustdata-canary-account.ts";
import {
  a5SignalProbeCanaryPlan,
  executeA5SignalProbeCanary,
  inspectA5SignalProbeRawShape,
  type A5SignalProbeRawShape,
} from "./a5-signal-probe-canary-core.ts";

/**
 * Wrap fetch so each Search response's field names (never values) are kept for
 * the report. The body is read from a clone; the adapter reads the original.
 */
function recordingFetch() {
  let last: A5SignalProbeRawShape | null = null;
  const fetchApi: typeof fetch = async (input, init) => {
    last = null;
    const response = await fetch(input, init);
    try {
      last = inspectA5SignalProbeRawShape(await response.clone().json());
    } catch {
      last = null;
    }
    return response;
  };
  return { fetchApi, readLastRawShape: () => last };
}

/**
 * `signal_probe_in_filter` verifies, under the user's dated live-verification
 * approval, that Search accepts `crustdata_person_id in [...]` beside each
 * retrieval flag and returns identities only.
 */
export async function runA5SignalProbeCanaryCommand(args: readonly string[]) {
  const plan = a5SignalProbeCanaryPlan();
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          freeMetadataCalls: 4,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "live_verification_authorized",
            "credits_reserve_200",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          sourcePiiRetention: "memory_only_no_raw_artifacts",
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
    kind: "signal-probe",
    expectedSourceSha: args[2] ?? "",
  });
  const journal = createA5CanaryJournal(journalDirectory, process.getuid?.());
  try {
    const report = await executeA5SignalProbeCanary(
      {
        authorizedRequestChecksum: args[4],
        caseId: plan.caseId,
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        openAccount: async () => {
          const account = await loadA5CanaryCrustAccount(
            plan.maximumMilliCredits,
            plan.minimumCreditsRemaining,
          );
          const { createCrustProfessionalSearch, createCrustSignalProbe } =
            await import("@provena/integrations/crust");
          const recorder = recordingFetch();
          return {
            creditsRemaining: account.creditsRemaining,
            probe: createCrustSignalProbe({
              apiKey: account.apiKey,
              fetchApi: recorder.fetchApi,
            }),
            readBalanceAfter: () => readA5CanaryCrustBalance(account.apiKey),
            readLastRawShape: recorder.readLastRawShape,
            search: createCrustProfessionalSearch({
              apiKey: account.apiKey,
              fetchApi: fetch,
            }),
          };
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
  void runA5SignalProbeCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
