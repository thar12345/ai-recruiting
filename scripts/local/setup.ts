import { pathToFileURL } from "node:url";

import { resetLocalSupabase } from "../database/local-supabase-reset.js";
import { startLocalSupabase } from "../database/local-supabase-start.js";
import { localSupabaseIdentity } from "../database/supabase-identity.js";
import { writeLocalEnvironmentFiles } from "./environment.js";
import { verifyLocalFoundation } from "./health.js";

const setupFailureMessage = "Local infrastructure setup failed.";

function hasState(
  result: object,
  expected: "ready",
): result is { readonly state: "ready" } {
  return "state" in result && result.state === expected;
}

export async function setupLocalInfrastructure(): Promise<void> {
  console.log("Starting the repository-pinned local Supabase stack...");
  const started = await startLocalSupabase();
  if (!hasState(started, "ready")) {
    // startLocalSupabase returns only a closed, sanitised failure category.
    // CI needs that category to distinguish a runner/Docker problem from a
    // repository startup failure without exposing command output or secrets.
    console.error(`Local Supabase start failure: ${started.failure}.`);
    throw new Error(setupFailureMessage);
  }

  console.log(
    "Resetting the local database from checked migrations and seeds...",
  );
  const reset = await resetLocalSupabase();
  if (!hasState(reset, "ready")) throw new Error(setupFailureMessage);

  console.log("Provisioning and verifying local runtime database access...");
  const environment = await verifyLocalFoundation({ provision: true });
  const files = writeLocalEnvironmentFiles(
    localSupabaseIdentity.workdir,
    environment,
  );

  console.log(`Root environment file: ${files.root}.`);
  console.log(`Web environment file: ${files.web}.`);
  console.log(`Workflows environment file: ${files.workflows}.`);
  console.log("Local infrastructure setup completed.");
}

export async function runLocalSetupCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm local:setup");
    return 2;
  }
  try {
    await setupLocalInfrastructure();
    return 0;
  } catch {
    console.error(setupFailureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalSetupCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
