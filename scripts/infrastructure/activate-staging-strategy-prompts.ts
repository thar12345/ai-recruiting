import { pathToFileURL } from "node:url";

import { Client } from "pg";

import {
  loadHostedDatabaseProvisioningConfig,
  type HostedDatabaseProvisioningConfig,
} from "../../packages/config/src/release.js";
import { verifiedPostgresConnection } from "../../packages/database/src/transport-security.js";
import {
  createLocalPromptLifecycleSavepointRepository,
  reviewedLocalStrategyPrompts,
  runPromptLifecycleTransaction,
} from "../local/ai-prompts.js";

const failureMessage = "Reviewed staging Strategy prompts were not activated.";

export async function activateReviewedStagingPrompts(
  config: HostedDatabaseProvisioningConfig,
): Promise<void> {
  if (config.environment !== "staging") throw new Error(failureMessage);
  const client = new Client({
    application_name: "provena_staging_strategy_prompt_activation",
    ...verifiedPostgresConnection(config.directUrl),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  try {
    await client.connect();
    await client.query("begin isolation level serializable");
    try {
      // Reuse the reviewed IDs, byte hashes, locks and lifecycle rules; the
      // hosted owner connection replaces only the local connection boundary.
      const result = await runPromptLifecycleTransaction(
        "activate",
        reviewedLocalStrategyPrompts,
        async () => config.environment === "staging",
        () => createLocalPromptLifecycleSavepointRepository(client),
      );
      if ("failure" in result) throw new Error(failureMessage);
      await client.query("commit");
    } catch {
      await client.query("rollback");
      throw new Error(failureMessage);
    }
  } finally {
    await client.end();
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  if (process.argv.length !== 3 || process.argv[2] !== "--activate-reviewed") {
    console.error(
      "Usage: pnpm exec tsx scripts/infrastructure/activate-staging-strategy-prompts.ts --activate-reviewed",
    );
    process.exitCode = 2;
  } else {
    void Promise.resolve()
      .then(() =>
        activateReviewedStagingPrompts(
          loadHostedDatabaseProvisioningConfig("staging"),
        ),
      )
      .then(() => console.log("Reviewed staging Strategy prompts are active."))
      .catch(() => {
        console.error(failureMessage);
        process.exitCode = 1;
      });
  }
}
