/** Import-inert operator command; preview reads neither configuration nor network. */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createA5CanaryJournal } from "./a5-canary-journal.ts";
import { verifyA5CanarySource } from "./a5-canary-source.ts";
import { loadA5CanaryCrustAccount } from "./a5-crustdata-canary-account.ts";
import {
  a5ImportCanaryPlan,
  executeA5ImportCanary,
} from "./a5-import-canary-core.ts";

export async function runA5ImportCanaryCommand(args: readonly string[]) {
  let remaining = [...args];
  let plan = a5ImportCanaryPlan();
  if (
    remaining[0] === "--full-name" &&
    remaining[2] === "--company" &&
    remaining[1] !== undefined &&
    remaining[3] !== undefined
  ) {
    plan = a5ImportCanaryPlan(remaining[1], remaining[3]);
    remaining = remaining.slice(4);
  }
  if (
    remaining.length === 0 ||
    (remaining.length === 1 && remaining[0] === "--preview")
  ) {
    process.stdout.write(
      `${JSON.stringify(
        {
          phase: "preview",
          ...plan,
          input: {
            fullName: "withheld",
            company: "withheld",
            limit: 2,
            maximumCreditsMilli: 60,
          },
          wireShape: {
            nameField: "basic_profile.name",
            companyField: "experience.employment_details.current.company_name",
            operator: "=",
            projection: "sourcingProfessionalSearchProjectionV1",
            sort: "crustdata_person_id asc",
          },
          freeMetadataCalls: 2,
          automaticRetry: false,
          autoPagination: false,
          requirements: [
            "exact_source_sha",
            "exact_request_checksum",
            "separate_spend_authorization",
            "isolated_account_confirmed",
          ],
          journal: "<git-common-dir>/provena-a5-canaries/",
          retention: "memory_only_no_raw_profiles",
          defaultIdentity:
            args.length <= 1
              ? "synthetic_example_not_ambiguity_acceptance"
              : "operator_supplied_review_separately",
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  if (
    remaining.length !== 6 ||
    remaining[0] !== "--execute" ||
    remaining[1] !== "--source-sha" ||
    !/^[0-9a-f]{40}$/u.test(remaining[2] ?? "") ||
    remaining[3] !== "--request-checksum" ||
    remaining[4] !== plan.requestChecksum ||
    remaining[5] !== "--isolated-account-confirmed"
  ) {
    process.stdout.write('{"code":"invalid_canary_arguments_no_requests"}\n');
    return 2;
  }
  const verified = verifyA5CanarySource({
    root: fileURLToPath(new URL("../../", import.meta.url)),
    kind: "import",
    expectedSourceSha: remaining[2] ?? "",
  });
  const journal = createA5CanaryJournal(
    verified.journalDirectory,
    process.getuid?.(),
  );
  try {
    const report = await executeA5ImportCanary(
      {
        plan,
        sourceSha: verified.sourceSha,
        expectedSourceSha: remaining[2] ?? "",
        authorizedRequestChecksum: remaining[4] ?? "",
      },
      {
        now: Date.now,
        claim: journal.claim,
        createLookup: async () => {
          const { apiKey } = await loadA5CanaryCrustAccount(60);
          const { createCrustCandidateImportLookup } =
            await import("@provena/integrations/crust");
          return createCrustCandidateImportLookup({ apiKey, fetchApi: fetch });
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
  void runA5ImportCanaryCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"canary_failed_no_repeat_keep_journal"}\n');
      process.exitCode = 3;
    });
}
