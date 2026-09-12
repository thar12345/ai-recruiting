/** Import-inert operator command. Execution requires the exact reviewed packet. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import {
  loadA5CanaryCrustAccount,
  readA5CanaryCrustBalance,
} from "./a5-crustdata-canary-account.ts";
import {
  a5ProfileUpdatedCanaryPlan,
  executeA5ProfileUpdatedCanary,
  type A5ProfileUpdatedSearchAnswer,
  type A5ProfileUpdatedSearchRequest,
} from "./a5-profile-updated-canary-core.ts";

function creditsMilli(header: string | null): number | null {
  if (header === null || !/^\d+(?:\.\d{1,3})?$/u.test(header)) return null;
  const [whole = "0", fraction = ""] = header.split(".");
  const parsed = Number(`${whole}${fraction.padEnd(3, "0")}`);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/**
 * The reviewed packet pins the entry and core bytes rather than a commit, so a
 * canary can be reviewed and run from a worktree with unrelated edits.
 */
function sourceChecksum(): string {
  const hash = createHash("sha256");
  for (const name of [
    "a5-profile-updated-canary.ts",
    "a5-profile-updated-canary-core.ts",
    "a5-canary-journal.ts",
    "a5-crustdata-canary-account.ts",
  ])
    hash.update(readFileSync(new URL(`./${name}`, import.meta.url)));
  return hash.digest("hex");
}

/** One fixed raw Search body with a 30-second deadline and no retry. */
async function searchRaw(
  apiKey: string,
  request: A5ProfileUpdatedSearchRequest,
): Promise<A5ProfileUpdatedSearchAnswer> {
  const { crustProfessionalSearchApiVersion, crustProfessionalSearchUrl } =
    await import("@provena/integrations/crust");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const response = await fetch(crustProfessionalSearchUrl, {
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
      return {
        creditsUsedMilli,
        dispatched: true,
        httpStatus: response.status,
        outcome: "failed",
      };
    }
    return {
      body: await response.json(),
      creditsUsedMilli,
      dispatched: true,
      outcome: "accepted",
    };
  } catch {
    return {
      creditsUsedMilli: null,
      dispatched: true,
      httpStatus: null,
      outcome: "failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runA5ProfileUpdatedCanaryCommand(
  args: readonly string[],
) {
  const plan = a5ProfileUpdatedCanaryPlan();
  const checksum = sourceChecksum();
  if (args.length === 0 || (args.length === 1 && args[0] === "--preview")) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          plan,
          sourceChecksum: checksum,
          freeMetadataCalls: 4,
          requirements: [
            "exact_source_checksum",
            "exact_request_checksum",
            "live_verification_authorized",
            "credits_reserve_200",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          automaticRetry: false,
          sourcePiiRetention: "memory_only_dates_and_counts_reported",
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
    args[1] !== "--source-checksum" ||
    !/^[0-9a-f]{64}$/u.test(args[2] ?? "") ||
    args[3] !== "--request-checksum" ||
    args[4] !== plan.requestChecksum ||
    args[5] !== "--live-verification-authorized"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const root = realpathSync(fileURLToPath(new URL("../../", import.meta.url)));
  const commonDirectory = execFileSync(
    "git",
    ["rev-parse", "--git-common-dir"],
    {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  ).trim();
  const journal = createA5CanaryJournal(
    resolve(
      realpathSync(resolve(root, commonDirectory)),
      "provena-a5-canaries",
    ),
    process.getuid?.(),
  );
  try {
    const report = await executeA5ProfileUpdatedCanary(
      {
        authorizedRequestChecksum: args[4],
        expectedSourceChecksum: args[2] ?? "",
        sourceChecksum: checksum,
      },
      {
        claim: journal.claim,
        now: Date.now,
        openAccount: async () => {
          const account = await loadA5CanaryCrustAccount(
            450,
            plan.minimumCreditsRemaining,
          );
          return {
            creditsRemaining: account.creditsRemaining,
            readBalanceAfter: () => readA5CanaryCrustBalance(account.apiKey),
            search: (request: A5ProfileUpdatedSearchRequest) =>
              searchRaw(account.apiKey, request),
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
  void runA5ProfileUpdatedCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
