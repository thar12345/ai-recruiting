/**
 * Import-inert operator command for PRO-210's recently-left company cohort
 * verification. The default is a no-read, no-call preview; `--execute`
 * requires the exact reviewed source and request checksum, reads the free
 * balance first and refuses every paid call below the acceptance reserve.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5RecentlyLeftCohortCanaryPlan,
  executeA5RecentlyLeftCohortCanary,
} from "./a5-recently-left-cohort-canary-core.ts";

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

async function boundedJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > 256 * 1024) return null;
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

export async function runA5RecentlyLeftCohortCanaryCommand(
  args: readonly string[],
) {
  const plan = a5RecentlyLeftCohortCanaryPlan();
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
          counts: plan.counts.map((item) => ({
            id: item.id,
            purpose: item.purpose,
          })),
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
    kind: "recently-left-cohort",
    expectedSourceSha,
  });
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
    const report = await executeA5RecentlyLeftCohortCanary(
      {
        authorizedRequestChecksum: plan.requestChecksum,
        sourceSha: verified.sourceSha,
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
            correlationId: "a5-recently-left-cohort-canary-balance",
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
        post: async (url, body) => {
          if (url !== "https://api.crustdata.com/person/search")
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
  void runA5RecentlyLeftCohortCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
