/**
 * Import-inert operator command for A5-24 company-first routes. The default is
 * a no-read, no-call preview; execution requires the exact reviewed packet.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import {
  a5CompanyCohortCanaryCases,
  a5CompanyCohortCanaryPlan,
  a5CompanyCohortCanaryReserveCredits,
  executeA5CompanyCohortCanary,
  type A5CompanyCohortCanaryCase,
  type A5CompanyCohortCanaryInputs,
} from "./a5-company-cohort-canary-core.ts";

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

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

/** The production compiler and condition builder supply every paid request. */
async function productionInputs(
  caseId: A5CompanyCohortCanaryCase,
): Promise<A5CompanyCohortCanaryInputs> {
  if (
    caseId === "cohort_filter_inventory" ||
    caseId === "cohort_company_columns" ||
    caseId === "cohort_identify"
  )
    return {
      companySearchRequests: [],
      personBaseFilter: null,
      personConditions: () => ({ current: null, recentlyLeft: null }),
    };
  const {
    a5CompanyCohortCanaryInputs,
  } = await import("./a5-company-cohort-canary-inputs.ts");
  return a5CompanyCohortCanaryInputs();
}

export async function runA5CompanyCohortCanaryCommand(args: readonly string[]) {
  const caseId = a5CompanyCohortCanaryCases.find(
    (candidate) => candidate === flag(args, "--case"),
  );
  const idsFlag = flag(args, "--company-ids");
  if (
    caseId === undefined ||
    (idsFlag !== null && !/^\d{1,15}(?:,\d{1,15}){0,4}$/u.test(idsFlag))
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const providerCompanyIds =
    idsFlag === null ? [] : idsFlag.split(",").map(Number);
  const plan = a5CompanyCohortCanaryPlan(
    caseId,
    await productionInputs(caseId),
    providerCompanyIds,
  );
  if (plan === null) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  if (!args.includes("--execute")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan: {
            ...plan,
            calls: plan.calls.map((call) => ({
              ...call,
              body: JSON.parse(
                JSON.stringify(call.body).replace(/\b\d{5,}\b/gu, "0"),
              ) as unknown,
            })),
          },
          reserveCredits: a5CompanyCohortCanaryReserveCredits,
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          operatorAssessment: "required",
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const sourceSha = flag(args, "--source-sha") ?? "";
  if (
    !/^[0-9a-f]{40}$/u.test(sourceSha) ||
    flag(args, "--request-checksum") !== plan.requestChecksum ||
    !args.includes("--isolated-account-confirmed")
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const verified = verifyA5CanarySource({
    root,
    kind: "company-cohort",
    expectedSourceSha: sourceSha,
  });
  const journal = createA5CanaryJournal(
    verified.journalDirectory,
    process.getuid?.(),
  );
  try {
    let apiKey: string | undefined;
    const credential = async () => {
      if (apiKey === undefined) {
        const { loadA5SelectedWorkflowsCrustConfig } =
          await import("./a5-crustdata-probe.ts");
        apiKey = (await loadA5SelectedWorkflowsCrustConfig()).apiKey;
        if (!apiKey) throw new Error("Canary configuration unavailable.");
      }
      return apiKey;
    };
    const report = await executeA5CompanyCohortCanary(
      {
        plan,
        authorizedRequestChecksum: plan.requestChecksum,
        expectedSourceSha: sourceSha,
        sourceSha: verified.sourceSha,
        providerCompanyIds,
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
            correlationId: "a5-company-cohort-canary-balance",
            deadline: new Date(Date.now() + 30_000),
            tokenLimitRpm: null,
          });
          return outcome.outcome === "available"
            ? outcome.value.creditsRemaining
            : null;
        },
        post: async (url, body) => {
          if (!plan.calls.some((call) => call.url === url))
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
    return 2;
  } finally {
    await journal.close();
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runA5CompanyCohortCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
