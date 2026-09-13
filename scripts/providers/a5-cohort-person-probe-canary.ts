/**
 * Import-inert operator command for PRO-203's company cohort person-pool
 * probe. The default is a no-read, no-call preview; `--execute` requires the
 * exact reviewed request checksum and spends at most the planned ceiling.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5CohortPersonProbeCanaryPlan,
  executeA5CohortPersonProbeCanary,
} from "./a5-cohort-person-probe-canary-core.ts";

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

export async function runA5CohortPersonProbeCanaryCommand(
  args: readonly string[],
) {
  const plan = await a5CohortPersonProbeCanaryPlan();
  if (!args.includes("--execute")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          caseId: plan.caseId,
          requestChecksum: plan.requestChecksum,
          estimatedMaximumMilliCredits: plan.estimatedMaximumMilliCredits,
          cumulativeMilliCreditCeiling: plan.cumulativeMilliCreditCeiling,
          reserveCredits: plan.reserveCredits,
          companySearchLimit: plan.companySearchRequest.limit,
          probeCount: plan.templates.length,
          credentialRead: false,
          providerCalls: 0,
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const expectedSourceSha = flag(args, "--source-sha") ?? "";
  if (
    !/^[0-9a-f]{40}$/u.test(expectedSourceSha) ||
    flag(args, "--request-checksum") !== plan.requestChecksum
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const verified = verifyA5CanarySource({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    kind: "cohort-person-probe",
    expectedSourceSha,
  });
  const sourceSha = verified.sourceSha;
  const journal = createA5CanaryJournal(
    verified.journalDirectory,
    process.getuid?.(),
  );
  try {
    let apiKey: string | undefined;
    const credential = async () => {
      if (apiKey === undefined) {
        apiKey = (await loadA5SelectedWorkflowsCrustConfig()).apiKey;
        if (!apiKey) throw new Error("Canary configuration unavailable.");
      }
      return apiKey;
    };
    const report = await executeA5CohortPersonProbeCanary(
      { authorizedRequestChecksum: plan.requestChecksum, sourceSha },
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
            correlationId: "a5-cohort-person-probe-canary-balance",
            deadline: new Date(Date.now() + 30_000),
            tokenLimitRpm: null,
          });
          return outcome.outcome === "available"
            ? outcome.value.creditsRemaining
            : null;
        },
        createCompanySearch: async () => {
          const { createCrustCompanyCohortSearch } =
            await import("@provena/integrations/crust");
          return createCrustCompanyCohortSearch({
            apiKey: await credential(),
            fetchApi: fetch,
          });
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
  void runA5CohortPersonProbeCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
