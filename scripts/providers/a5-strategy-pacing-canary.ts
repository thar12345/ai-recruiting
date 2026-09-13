/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5StrategyPacingCanaryCases,
  a5StrategyPacingCanaryPlan,
  executeA5StrategyPacingCanary,
  observeHttp,
  type ObservedHttp,
} from "./a5-strategy-pacing-canary-core.ts";

const allowedOrigins = new Set([
  "https://api.crustdata.com/person/search",
  "https://api.crustdata.com/person/search/autocomplete",
]);

/** Fetch for the reviewed adapters that reports closed rate headers only. */
function observedFetch(observe: (http: ObservedHttp) => void): typeof fetch {
  return async (input, init) => {
    const url =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.href
          : input.url;
    if (!allowedOrigins.has(url)) throw new Error("Unreviewed canary origin.");
    const response = await fetch(input, init);
    observe(observeHttp(response.status, response.headers));
    return response;
  };
}

export async function runA5StrategyPacingCanaryCommand(
  args: readonly string[],
) {
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    const plans = [];
    for (const caseId of a5StrategyPacingCanaryCases)
      plans.push(await a5StrategyPacingCanaryPlan(caseId));
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plans,
          requirements: [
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
  const caseId = a5StrategyPacingCanaryCases.find(
    (candidate) => candidate === args[2],
  );
  const plan =
    caseId === undefined ? null : await a5StrategyPacingCanaryPlan(caseId);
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
    kind: "strategy-pacing",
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
    const report = await executeA5StrategyPacingCanary(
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
            correlationId: "a5-strategy-pacing-canary-balance",
            deadline: new Date(Date.now() + 30_000),
            tokenLimitRpm: null,
          });
          return outcome.outcome === "available"
            ? outcome.value.creditsRemaining
            : null;
        },
        createPoolProbe: async (observe) => {
          const { createCrustStrategyPoolProbe } =
            await import("@provena/integrations/crust");
          return createCrustStrategyPoolProbe({
            apiKey: await credential(),
            fetchApi: observedFetch(observe),
          });
        },
        createAutocomplete: async (observe) => {
          const { createCrustStrategyAutocomplete } =
            await import("@provena/integrations/crust");
          return createCrustStrategyAutocomplete({
            apiKey: await credential(),
            fetchApi: observedFetch(observe),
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
  void runA5StrategyPacingCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
