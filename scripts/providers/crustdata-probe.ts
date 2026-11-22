/**
 * Manual operator tool. Importing it makes no request and reads no credential.
 * Preview: node --conditions=react-server --import tsx scripts/providers/crustdata-probe.ts --dry-run
 * Phase A requires separate operator authorization before using --phase-a.
 * Phase B is unavailable in this checked revision: its total price bound is unproved.
 * Company history (one free account read, one free identify, then one paid
 * /company/enrich for one company, headcount only, at most two credits):
 *   node --conditions=react-server --import tsx scripts/providers/crustdata-probe.ts --company-history "<public company>" [--domain <domain>] [--dry-run]
 * Several candidates can reach the 0.8 floor; --domain resolves only when exactly
 * one of them reports that primary domain.
 * It needs an interactive terminal and the typed phrase APPROVE ONE PROBE, and
 * it never repeats a paid call: exit code 3 means do not run it again without
 * a new authorization. The report holds no company name, body, key or request id.
 */
import { mkdir, lstat, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import {
  checkedCrustCompanyHistoryProbeBound,
  checkedCrustProbePaidBound,
  parseCrustProbeArguments,
  runCrustDataProbe,
} from "./crustdata-probe-core.ts";

export async function runCrustProbeCommand(
  args: readonly string[],
): Promise<number> {
  const request = parseCrustProbeArguments(args);
  if (!request) {
    process.stdout.write('{"code":"invalid_arguments_no_requests"}\n');
    return 2;
  }
  const result = await runCrustDataProbe(request, {
    fetchApi: fetch,
    loadConfig: async () =>
      (await import("@provena/config/crust-probe")).loadCrustProbeConfig(),
    paidBound: checkedCrustProbePaidBound,
    companyHistoryBound: checkedCrustCompanyHistoryProbeBound,
    interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
    confirmPaid: async (phase) => {
      const prompt = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        return (
          (
            await prompt.question(
              phase === "company_history"
                ? "The free account read and company identify succeeded for exactly one company. One paid /company/enrich request for that company, headcount only, at most two credits. It is never repeated. Type APPROVE ONE PROBE to proceed: "
                : "One synthetic-safe profile, one paid request, at most two credits under reviewed provider evidence. Type APPROVE ONE PROBE to proceed: ",
            )
          ).trim() === "APPROVE ONE PROBE"
        );
      } finally {
        prompt.close();
      }
    },
    now: Date.now,
    evidenceSource: "operator_observation",
    writeFixture: async (name, fixture) => {
      if (!/^[a-z0-9][a-z0-9-]{0,79}\.json$/.test(name))
        throw new Error("Invalid fixture name");
      const directory = new URL(
        "../../packages/integrations/test/fixtures/crust/observed/",
        import.meta.url,
      );
      await mkdir(directory, { recursive: true, mode: 0o700 });
      const stat = await lstat(directory);
      if (!stat.isDirectory() || stat.isSymbolicLink())
        throw new Error("Invalid fixture directory");
      await writeFile(
        new URL(name, directory),
        `${JSON.stringify(fixture, null, 2)}\n`,
        { flag: "wx", mode: 0o600 },
      );
    },
  });
  process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
  return result.exitCode;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runCrustProbeCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"probe_failed_no_repeat"}\n');
      process.exitCode = 3;
    });
}
