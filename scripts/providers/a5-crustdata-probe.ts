/**
 * A5 operator probe. Importing it is inert and the default is a no-read/no-call
 * preview. Paid canaries are deliberately plans until separately authorized.
 */
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseA5CrustProbeArguments,
  runA5CrustProbe,
} from "./a5-crustdata-probe-core.ts";

export async function runA5CrustProbeCommand(
  args: readonly string[],
): Promise<number> {
  const request = parseA5CrustProbeArguments(args);
  if (!request) {
    process.stdout.write('{"code":"invalid_arguments_no_requests"}\n');
    return 2;
  }
  const createDiscovery =
    request.phase === "free_discovery"
      ? (await import("@provena/integrations/outreach/crust"))
          .createCrustAccountDiscovery
      : null;
  const result = await runA5CrustProbe(request, {
    loadConfig: async () =>
      (await import("@provena/config/crust-probe")).loadCrustProbeConfig(),
    createDiscovery: (apiKey) => {
      if (!createDiscovery)
        throw new Error("Discovery is unavailable outside free mode.");
      return createDiscovery({ apiKey, fetchApi: fetch });
    },
    now: Date.now,
  });
  process.stdout.write(`${JSON.stringify(result.report, null, 2)}\n`);
  return result.exitCode;
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  void runA5CrustProbeCommand(process.argv.slice(2))
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stdout.write('{"code":"probe_failed_no_repeat"}\n');
      process.exitCode = 3;
    });
}
