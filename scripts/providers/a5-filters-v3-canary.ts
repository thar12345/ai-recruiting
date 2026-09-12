/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5FiltersV3CanaryPlan,
  executeA5FiltersV3Canary,
  type A5FiltersV3CanaryCase,
} from "./a5-filters-v3-canary-core.ts";

const cases: readonly A5FiltersV3CanaryCase[] = [
  "strategy_filters_account_shapes",
  "strategy_filters_vocabulary_follow_up",
  "strategy_filters_mapping_recheck",
];

async function boundedJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > 2 * 1024 * 1024) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function milliCredits(headers: Headers): number | null {
  const raw = headers.get("x-credits-used");
  if (raw === null || !/^\d+(?:\.\d{1,3})?$/u.test(raw)) return null;
  const [whole = "0", fraction = ""] = raw.split(".");
  const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

export async function runA5FiltersV3CanaryCommand(args: readonly string[]) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    const plans = [];
    for (const caseId of cases) plans.push(await a5FiltersV3CanaryPlan(caseId));
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plans,
          requirements: [
            "exact_case",
            "exact_source_sha",
            "exact_request_checksum",
            "authorized_live_verification",
            "isolated_account_confirmed",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          credentialIncludedInPlan: false,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const caseId = cases.find((candidate) => candidate === args[2]);
  const plan =
    caseId === undefined ? null : await a5FiltersV3CanaryPlan(caseId);
  if (
    caseId === undefined ||
    plan === null ||
    args.length !== 8 ||
    args[0] !== "--execute" ||
    args[1] !== "--case" ||
    args[3] !== "--source-sha" ||
    !/^[0-9a-f]{40}$/u.test(args[4] ?? "") ||
    args[5] !== "--request-checksum" ||
    args[6] !== plan.requestChecksum ||
    args[7] !== "--isolated-account-confirmed"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { sourceSha, journalDirectory } = verifyA5CanarySource({
    root,
    kind: "filters-v3",
    expectedSourceSha: args[4] ?? "",
  });
  const journal = createA5CanaryJournal(journalDirectory, process.getuid?.());
  try {
    let apiKey: string | undefined;
    const credential = async () => {
      if (apiKey === undefined) {
        apiKey = (await loadA5SelectedWorkflowsCrustConfig()).apiKey;
        if (!apiKey) throw new Error("Canary configuration unavailable.");
      }
      return apiKey;
    };
    const report = await executeA5FiltersV3Canary(
      {
        caseId,
        authorizedRequestChecksum: args[6],
        expectedSourceSha: args[4] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        sleep: (milliseconds) =>
          new Promise((done) => setTimeout(done, milliseconds)),
        readCredits: async () => {
          const { createCrustCapabilityDiscovery } =
            await import("@provena/integrations/crust");
          const outcome = await createCrustCapabilityDiscovery({
            apiKey: await credential(),
            fetchApi: fetch,
          }).discover({
            correlationId: "a5-filters-v3-canary-balance",
            deadline: new Date(Date.now() + 30_000),
            tokenLimitRpm: null,
          });
          return outcome.outcome === "available"
            ? outcome.value.creditsRemaining
            : null;
        },
        post: async (url, body) => {
          if (
            url !== "https://api.crustdata.com/person/search" &&
            url !== "https://api.crustdata.com/person/search/autocomplete"
          )
            throw new Error("Unreviewed canary origin.");
          const response = await fetch(url, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
            headers: {
              Authorization: `Bearer ${await credential()}`,
              "Content-Type": "application/json",
              Accept: "application/json",
              "x-api-version": "2025-11-01",
            },
            body: JSON.stringify(body),
          });
          return {
            status: response.status,
            creditsMilli: milliCredits(response.headers),
            json: await boundedJson(response),
          };
        },
        createPoolProbe: async () => {
          const { createCrustStrategyPoolProbe } =
            await import("@provena/integrations/crust");
          return createCrustStrategyPoolProbe({
            apiKey: await credential(),
            fetchApi: fetch,
          });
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
  void runA5FiltersV3CanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
