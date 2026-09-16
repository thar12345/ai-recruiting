import { createDatabase } from "@provena/database";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";
import type { ReadDiagnostic } from "@provena/application";
import { createServer } from "node:net";

// Reserve then release an ephemeral loopback port: this proves a refused TCP
// connection through the production adapter, without stopping the shared DB.
const socket = createServer();
await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
const address = socket.address();
if (address === null || typeof address === "string")
  throw new Error("No local fault port.");
await new Promise<void>((resolve, reject) =>
  socket.close((error) => (error ? reject(error) : resolve())),
);
const url = new URL(localWebDatabaseUrl);
url.port = String(address.port);
const diagnostics: ReadDiagnostic[] = [];
const db = createDatabase(url.toString(), {
  runtime: "web",
  readDiagnostics: (item) => diagnostics.push(item),
});
try {
  await db.loadSourcingRunResultsPage({
    actorMemberId: "00000000-0000-4000-8000-000000000001",
    actorAuthUserId: "00000000-0000-4000-8000-000000000002",
    roleId: "00000000-0000-4000-8000-000000000003",
    runId: null,
    page: 1,
    sort: "fit",
  });
  throw new Error("Expected refused connection.");
} catch {
  if (
    diagnostics.filter((row) => row.outcome === "failure").length !== 1 ||
    diagnostics.filter(
      (row) =>
        row.outcome === "failure" &&
        row.category === "connection_acquisition" &&
        row.code === "ECONNREFUSED",
    ).length !== 1
  )
    throw new Error(
      `Connection failure was not classified exactly once: ${JSON.stringify(diagnostics)}`,
    );
} finally {
  await db.close();
}
process.stdout.write(JSON.stringify(diagnostics));
