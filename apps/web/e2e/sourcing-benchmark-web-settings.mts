import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { createDatabasePoolConfig } from "@provena/database";
import { localWebDatabaseUrl } from "../../../scripts/local/environment.js";
const client = new Client(createDatabasePoolConfig(localWebDatabaseUrl, "web"));
await client.connect();
try {
  const settings = (
    await client.query(
      `select current_user as database_role,version() as postgres,current_setting('application_name') as application_name,current_setting('work_mem') as work_mem,current_setting('jit') as jit,current_setting('statement_timeout') as statement_timeout,current_setting('lock_timeout') as lock_timeout,current_setting('idle_in_transaction_session_timeout') as idle_transaction_timeout,current_setting('shared_buffers') as shared_buffers,current_setting('max_connections') as max_connections`,
    )
  ).rows[0];
  const schema = (
    await client.query(
      "select current_revision,minimum_runtime_revision from private.current_schema_state()",
    )
  ).rows[0];
  const dockerValues = execFileSync(
    "docker",
    ["info", "--format", "{{.NCPU}} {{.MemTotal}}"],
    { encoding: "utf8" },
  ).trim();
  if (!/^\d+ \d+$/u.test(dockerValues))
    throw new Error("Docker resource metadata unavailable.");
  const [cpuCount, memoryBytes] = dockerValues.split(" ").map(Number);
  process.stdout.write(
    JSON.stringify({ settings, schema, docker: { cpuCount, memoryBytes } }),
  );
} finally {
  await client.end();
}
