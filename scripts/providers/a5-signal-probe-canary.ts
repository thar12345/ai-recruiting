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
  a5SignalProbeCanaryCases,
  a5SignalProbeCanaryPlan,
  executeA5SignalProbeCanary,
  inspectA5SignalProbeRawShape,
  type A5SignalProbeCanaryCase,
  type A5SignalProbeMatchingSeedRequest,
  type A5SignalProbeRawShape,
  type A5SignalProbeSeedIdentities,
} from "./a5-signal-probe-canary-core.ts";

function creditsMilli(header: string | null): number | null {
  if (header === null || !/^\d+(?:\.\d{1,3})?$/u.test(header)) return null;
  const [whole = "0", fraction = ""] = header.split(".");
  const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * One fixed raw seed body with a 30-second deadline and no retry. Only integer
 * identities and usage are kept; the response body is otherwise discarded.
 */
async function seedMatchingIdentities(
  apiKey: string,
  fetchApi: typeof fetch,
  request: A5SignalProbeMatchingSeedRequest,
): Promise<A5SignalProbeSeedIdentities> {
  const { crustProfessionalSearchApiVersion, crustProfessionalSearchUrl } =
    await import("@provena/integrations/crust");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetchApi(crustProfessionalSearchUrl, {
      body: JSON.stringify(request),
      cache: "no-store",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "x-api-version": crustProfessionalSearchApiVersion,
      },
      method: "POST",
      redirect: "error",
      signal: controller.signal,
    });
    const creditsUsedMilli = creditsMilli(
      response.headers.get("x-credits-used"),
    );
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      return { creditsUsedMilli, dispatched: true, outcome: "failed" };
    }
    const body: unknown = await response.json();
    const profiles =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as { profiles?: unknown }).profiles
        : undefined;
    if (!Array.isArray(profiles) || profiles.length > request.limit)
      return { creditsUsedMilli, dispatched: true, outcome: "failed" };
    const identities = profiles.flatMap((profile: unknown) => {
      const id =
        typeof profile === "object" && profile !== null
          ? (profile as { crustdata_person_id?: unknown }).crustdata_person_id
          : undefined;
      return Number.isSafeInteger(id) && (id as number) > 0
        ? [id as number]
        : [];
    });
    return identities.length === profiles.length
      ? {
          creditsUsedMilli,
          dispatched: true,
          identities,
          outcome: "accepted",
          returned: profiles.length,
        }
      : { creditsUsedMilli, dispatched: true, outcome: "failed" };
  } catch {
    return { creditsUsedMilli: null, dispatched: true, outcome: "failed" };
  } finally {
    clearTimeout(timer);
  }
}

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
export async function runA5SignalProbeCanaryCommand(
  commandArgs: readonly string[],
) {
  let caseId: A5SignalProbeCanaryCase = "signal_probe_in_filter";
  let args = commandArgs;
  if (commandArgs[0] === "--case") {
    const selected = a5SignalProbeCanaryCases.find(
      (item) => item === commandArgs[1],
    );
    if (selected === undefined) {
      process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
      return 2;
    }
    caseId = selected;
    args = commandArgs.slice(2);
  }
  const plan = a5SignalProbeCanaryPlan(caseId);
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
            seedIdentities: (request: A5SignalProbeMatchingSeedRequest) =>
              seedMatchingIdentities(account.apiKey, fetch, request),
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
