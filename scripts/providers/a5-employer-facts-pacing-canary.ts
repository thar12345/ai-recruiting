/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5EmployerFactsPacingCanaryCases,
  a5EmployerFactsPacingCanaryPlan,
  executeA5EmployerFactsPacingCanary,
} from "./a5-employer-facts-pacing-canary-core.ts";
import {
  observeHttp,
  type ObservedHttp,
} from "./a5-strategy-pacing-canary-core.ts";

const allowedOrigins = new Set([
  "https://api.crustdata.com/company/enrich",
  "https://api.crustdata.com/account/endpoints",
  "https://api.crustdata.com/account/credits",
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

function companyIds(value: string | undefined): readonly number[] | null {
  return value !== undefined && /^\d{1,15},\d{1,15}$/u.test(value)
    ? value.split(",").map(Number)
    : null;
}

async function enrichParser() {
  const { parseCrustCompanyEnrichRequest } =
    await import("@provena/integrations/crust");
  return parseCrustCompanyEnrichRequest;
}

export async function runA5EmployerFactsPacingCanaryCommand(
  args: readonly string[],
) {
  const caseId = a5EmployerFactsPacingCanaryCases[0];
  const parseEnrich = await enrichParser();
  if (
    args.length === 3 &&
    args[0] === "--preview" &&
    args[1] === "--company-ids"
  ) {
    const ids = companyIds(args[2]);
    const plan =
      ids === null || caseId === undefined
        ? null
        : a5EmployerFactsPacingCanaryPlan(caseId, ids, parseEnrich);
    if (plan === null) {
      process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
      return 2;
    }
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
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
  const ids = companyIds(args[4]);
  const plan =
    ids === null || caseId === undefined
      ? null
      : a5EmployerFactsPacingCanaryPlan(caseId, ids, parseEnrich);
  if (
    caseId === undefined ||
    ids === null ||
    plan === null ||
    args.length !== 10 ||
    args[0] !== "--execute" ||
    args[1] !== "--case" ||
    args[2] !== caseId ||
    args[3] !== "--company-ids" ||
    args[5] !== "--source-sha" ||
    !/^[0-9a-f]{40}$/u.test(args[6] ?? "") ||
    args[7] !== "--request-checksum" ||
    args[8] !== plan.requestChecksum ||
    args[9] !== "--isolated-account-confirmed"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { sourceSha, journalDirectory } = verifyA5CanarySource({
    root,
    kind: "employer-facts-pacing",
    expectedSourceSha: args[6] ?? "",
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
    const report = await executeA5EmployerFactsPacingCanary(
      {
        caseId,
        providerCompanyIds: ids,
        authorizedRequestChecksum: args[8] ?? "",
        expectedSourceSha: args[6] ?? "",
        sourceSha,
      },
      parseEnrich,
      {
        claim: journal.claim,
        now: Date.now,
        readAccount: async () => {
          const http: ObservedHttp[] = [];
          const { createCrustCapabilityDiscovery } =
            await import("@provena/integrations/crust");
          const outcome = await createCrustCapabilityDiscovery({
            apiKey: await credential(),
            fetchApi: observedFetch((observed) => http.push(observed)),
          }).discover({
            correlationId: "a5-employer-facts-pacing-canary-balance",
            deadline: new Date(Date.now() + 30_000),
            tokenLimitRpm: null,
          });
          return {
            credits:
              outcome.outcome === "available"
                ? outcome.value.creditsRemaining
                : null,
            http,
          };
        },
        createEmployerFacts: async (observe) => {
          const { createCrustEmployerFacts } =
            await import("@provena/integrations/crust");
          return createCrustEmployerFacts({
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
  void runA5EmployerFactsPacingCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
