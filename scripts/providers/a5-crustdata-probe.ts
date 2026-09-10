/**
 * A5 operator probe. Importing it is inert and the default is a no-read/no-call
 * preview. Paid canaries are deliberately plans until separately authorized.
 */
import { lstat } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

import {
  parseA5CrustProbeArguments,
  runA5CrustProbe,
} from "./a5-crustdata-probe-core.ts";
import { readA5WorkflowsCredential } from "./a5-crustdata-probe-configuration.ts";

export async function loadA5SelectedWorkflowsCrustConfig(
  credentialName: "CRUSTDATA_API_KEY" | "OPENAI_API_KEY" = "CRUSTDATA_API_KEY",
) {
  const configuration = await import("@provena/config/crust-probe");
  const selected =
    credentialName === "CRUSTDATA_API_KEY"
      ? configuration.loadCrustProbeEnvironmentSelection()
      : configuration.loadA5ScoringEnvironmentSelection();
  const workflows = fileURLToPath(
    new URL("../../apps/workflows/", import.meta.url),
  );
  if (!selected.selected) {
    // A manual local probe must not silently choose a lower-precedence key.
    // The runtime mode is deliberately not inferred from an unrelated shell.
    for (const name of [".env.development.local", ".env.production.local"]) {
      const present = await lstat(resolve(workflows, name)).then(
        () => true,
        (error: unknown) => {
          if (
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            error.code === "ENOENT"
          )
            return false;
          throw new Error("Workflows configuration inspection unavailable.");
        },
      );
      if (present) throw new Error("Ambiguous workflows credential selection.");
    }
  }
  return readA5WorkflowsCredential(
    selected,
    resolve(workflows, ".env.local"),
    process.getuid?.(),
    credentialName,
  );
}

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
      ? (await import("@provena/integrations/crust"))
          .createCrustCapabilityDiscovery
      : null;
  const result = await runA5CrustProbe(request, {
    loadConfig: loadA5SelectedWorkflowsCrustConfig,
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
