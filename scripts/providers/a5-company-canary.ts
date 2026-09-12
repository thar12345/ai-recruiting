/**
 * Import-inert operator command for A5-19 employer facts. The default is a
 * no-read, no-call preview; execution requires the exact reviewed packet.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import {
  a5CompanyCanaryPlan,
  a5CompanyCanaryReserveCredits,
  executeA5CompanyCanary,
  type A5CompanyCanaryTarget,
} from "./a5-company-canary-core.ts";

function flag(args: readonly string[], name: string): string | null {
  const index = args.indexOf(name);
  return index === -1 ? null : (args[index + 1] ?? null);
}

export function parseA5CompanyCanaryTarget(
  args: readonly string[],
): A5CompanyCanaryTarget | null {
  const caseId = flag(args, "--case");
  switch (caseId) {
    case "company_account":
      return { caseId };
    case "company_identify": {
      const domains = flag(args, "--domains");
      return domains === null ? null : { caseId, domains: domains.split(",") };
    }
    case "company_search": {
      const ids = flag(args, "--company-ids");
      if (ids === null || !/^\d{1,15}(?:,\d{1,15}){0,2}$/u.test(ids))
        return null;
      return { caseId, providerCompanyIds: ids.split(",").map(Number) };
    }
    case "company_enrich": {
      const id = flag(args, "--company-id");
      if (id === null || !/^\d{1,15}$/u.test(id)) return null;
      return { caseId, providerCompanyId: Number(id) };
    }
    default:
      return null;
  }
}

async function parsers() {
  const { parseCrustCompanyEnrichRequest, parseCrustCompanySearchRequest } =
    await import("@provena/integrations/crust");
  return {
    search: parseCrustCompanySearchRequest,
    enrich: parseCrustCompanyEnrichRequest,
  };
}

export async function runA5CompanyCanaryCommand(args: readonly string[]) {
  const target = parseA5CompanyCanaryTarget(args);
  const requestParsers = await parsers();
  const reviewed =
    target === null ? null : a5CompanyCanaryPlan(target, requestParsers);
  if (reviewed === null) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  if (!args.includes("--execute")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan: reviewed,
          freeAccountCallsBeforePaid: reviewed.maximumMilliCredits > 0 ? 2 : 0,
          reserveCredits: a5CompanyCanaryReserveCredits,
          journal: reviewed.journaled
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
  const sourceSha = flag(args, "--source-sha") ?? "";
  const requestChecksum = flag(args, "--request-checksum") ?? "";
  if (
    !/^[0-9a-f]{40}$/u.test(sourceSha) ||
    requestChecksum !== reviewed.requestChecksum ||
    target === null
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const verified = verifyA5CanarySource({
    root,
    kind: "company",
    expectedSourceSha: sourceSha,
  });
  const journal = createA5CanaryJournal(
    verified.journalDirectory,
    process.getuid?.(),
  );
  const { createCrustEmployerFacts } =
    await import("@provena/integrations/crust");
  try {
    const report = await executeA5CompanyCanary(
      {
        target,
        authorizedRequestChecksum: requestChecksum,
        expectedSourceSha: sourceSha,
        sourceSha: verified.sourceSha,
      },
      requestParsers,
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
        createEmployerFacts: (options) => createCrustEmployerFacts(options),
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
  void runA5CompanyCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
