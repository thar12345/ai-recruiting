/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import {
  loadA5CanaryCrustAccount,
  readA5CanaryCrustBalance,
} from "./a5-crustdata-canary-account.ts";
import { loadA5SelectedWorkflowsCrustConfig } from "./a5-crustdata-probe.ts";
import {
  a5RankedSearchCanaryCases,
  a5RankedSearchCanaryPlan,
  a5SearchCanaryPlan,
  a5SearchProjectionV2CanaryPlan,
  executeA5RankedSearchCanary,
  executeA5SearchCanary,
  executeA5SearchProjectionV2Canary,
  type A5SearchProjectionV2CanaryCase,
} from "./a5-search-canary-core.ts";

const crustOrigin = "https://api.crustdata.com";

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

/**
 * `--ranked` verifies the hybrid ranked-route request shape under the user's
 * dated live-verification approval: one free account inventory and at most
 * five bounded Search samples, journaled before any credential is read.
 */
async function runA5RankedSearchCanaryCommand(commandArgs: readonly string[]) {
  const caseId =
    commandArgs[0] === "--case"
      ? a5RankedSearchCanaryCases.find(
          (candidate) => candidate === commandArgs[1],
        )
      : "ranked_route_shape";
  if (caseId === undefined) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const args = commandArgs[0] === "--case" ? commandArgs.slice(2) : commandArgs;
  const plan = await a5RankedSearchCanaryPlan(caseId);
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "live_verification_authorized",
            "credits_reserve_200",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          credentialIncludedInPlan: false,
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
    kind: "search",
    expectedSourceSha: args[2] ?? "",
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
    const headers = async () => ({
      Authorization: `Bearer ${await credential()}`,
      Accept: "application/json",
      "x-api-version": "2025-11-01",
    });
    const report = await executeA5RankedSearchCanary(
      {
        authorizedRequestChecksum: args[4],
        caseId,
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        sleep: (milliseconds) =>
          new Promise((done) => setTimeout(done, milliseconds)),
        readCredits: async () => readA5CanaryCrustBalance(await credential()),
        readAccountEndpoints: async () => {
          const response = await fetch(`${crustOrigin}/account/endpoints`, {
            method: "GET",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
            headers: await headers(),
          });
          return {
            status: response.status,
            json: await boundedJson(response),
          };
        },
        post: async (body) => {
          const response = await fetch(`${crustOrigin}/person/search`, {
            method: "POST",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(30_000),
            headers: {
              ...(await headers()),
              "Content-Type": "application/json",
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

const projectionV2Cases: readonly A5SearchProjectionV2CanaryCase[] = [
  "projection_v2_shape",
  "projection_v2_rows",
  "projection_v2_title",
];

/**
 * `--case projection_v2_*` verifies the V2 projection under the user's dated
 * live-verification approval. It never asserts account isolation, so it takes
 * its own explicit authorization flag instead.
 */
async function runA5SearchProjectionV2CanaryCommand(
  caseId: A5SearchProjectionV2CanaryCase,
  args: readonly string[],
) {
  const plan = await a5SearchProjectionV2CanaryPlan(caseId);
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
    kind: "search",
    expectedSourceSha: args[2] ?? "",
  });
  const journal = createA5CanaryJournal(journalDirectory, process.getuid?.());
  try {
    const report = await executeA5SearchProjectionV2Canary(
      {
        authorizedRequestChecksum: args[4],
        caseId,
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        openAccount: async () => {
          const account = await loadA5CanaryCrustAccount(
            90,
            plan.minimumCreditsRemaining,
          );
          const { createCrustProfessionalSearch } =
            await import("@provena/integrations/crust");
          return {
            creditsRemaining: account.creditsRemaining,
            entitledSearchFields: account.searchFields
              .map((field) => `${field.field}:${field.availability}`)
              .sort(),
            readBalanceAfter: () => readA5CanaryCrustBalance(account.apiKey),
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

export async function runA5SearchCanaryCommand(args: readonly string[]) {
  if (args[0] === "--ranked")
    return runA5RankedSearchCanaryCommand(args.slice(1));
  if (args[0] === "--case") {
    const caseId = projectionV2Cases.find((item) => item === args[1]);
    if (caseId === undefined) {
      process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
      return 2;
    }
    return runA5SearchProjectionV2CanaryCommand(caseId, args.slice(2));
  }
  const plan = a5SearchCanaryPlan("search_semantics");
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          freeMetadataCalls: 2,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "separate_spend_authorization",
            "isolated_account_confirmed",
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
    args[5] !== "--isolated-account-confirmed"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const { sourceSha, journalDirectory } = verifyA5CanarySource({
    root,
    kind: "search",
    expectedSourceSha: args[2] ?? "",
  });
  const journal = createA5CanaryJournal(journalDirectory, process.getuid?.());
  try {
    const report = await executeA5SearchCanary(
      {
        authorizedRequestChecksum: args[4],
        caseId: "search_semantics",
        expectedSourceSha: args[2] ?? "",
        sourceSha,
      },
      {
        claim: journal.claim,
        now: Date.now,
        createSearch: async () => {
          const { apiKey } = await loadA5CanaryCrustAccount(150);
          const { createCrustProfessionalSearch } =
            await import("@provena/integrations/crust");
          return createCrustProfessionalSearch({ apiKey, fetchApi: fetch });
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
  void runA5SearchCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
