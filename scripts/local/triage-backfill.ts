import { randomUUID } from "node:crypto";

import { createDatabase } from "../../packages/database/src/client.js";
import {
  formatTriageBackfillSummary,
  localWorkerDatabaseUrlForPort,
  parseTriageBackfillArguments,
  runTriageBackfill,
} from "./triage-backfill-core.ts";

async function main(): Promise<void> {
  const options = parseTriageBackfillArguments(process.argv.slice(2));
  const database = createDatabase(
    localWorkerDatabaseUrlForPort(options.databasePort),
    { runtime: "worker" },
  );
  try {
    const summary = await runTriageBackfill(
      {
        due: database,
        newCorrelationId: randomUUID,
        now: () => new Date(),
        store: database,
      },
      { classifierEnabled: options.classifierEnabled },
    );
    console.log(formatTriageBackfillSummary(summary));
    if (summary.failed > 0) process.exitCode = 1;
  } finally {
    await database.close();
  }
}

// The repository's errors name nothing, but a driver error could carry a
// reply's values, so only the argument guard's own message is printed.
void main().catch((error: unknown) => {
  console.error(
    error instanceof Error && /disposable localhost/u.test(error.message)
      ? error.message
      : "Triage backfill failed.",
  );
  process.exitCode = 1;
});
