import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { Client } from "pg";
import { resolveLocalSupabaseIdentity } from "../database/supabase-identity.js";
import { createLocalDockerContainerInventory } from "../database/local-docker-containers.js";
import { createDatabasePoolConfig } from "@provena/database";
import { localWebDatabaseUrl } from "../local/environment.js";
const planKeys = new Set([
  "Node Type",
  "Plan Width",
  "Sort Space Used",
  "Actual Startup Time",
  "Actual Total Time",
  "Actual Rows",
  "Actual Loops",
  "Shared Hit Blocks",
  "Shared Read Blocks",
  "Temp Read Blocks",
  "Temp Written Blocks",
  "Planning Time",
  "Execution Time",
]);
function safePlan(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(safePlan);
  if (typeof value !== "object" || value === null) return null;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      key === "Plan" || key === "Plans"
        ? [[key, safePlan(item)]]
        : planKeys.has(key) &&
            (typeof item === "number" ||
              (key === "Node Type" && typeof item === "string"))
          ? [[key, item]]
          : [],
    ),
  );
}
async function benchmarkNestedPlans(
  owner: Client,
  actor: { memberId: string; authUserId: string },
  fixture: { roleId: string; runId: string },
  reader: "candidate" | "oracle",
) {
  const identity = resolveLocalSupabaseIdentity();
  const inventory = createLocalDockerContainerInventory(identity, {
    captured: (args, options) => spawnSync("docker", args, options),
  }).inspectProjectContainers();
  if (!("state" in inventory) || inventory.state !== "ready")
    throw new Error(
      "Disposable benchmark Docker ownership could not be verified.",
    );
  const container = inventory.containers.find(
    (item) =>
      item.name === `supabase_db_${identity.projectId}` &&
      item.status === "running",
  );
  if (container === undefined)
    throw new Error("Owned benchmark database is not running.");
  const values = [
    actor.memberId,
    actor.authUserId,
    fixture.roleId,
    fixture.runId,
  ];
  if (!values.every((value) => /^[0-9a-f-]{36}$/u.test(value)))
    throw new Error("Invalid synthetic plan identity.");
  const settings = (
    await owner.query(
      "select current_setting('work_mem') as work_mem,current_setting('jit') as jit",
    )
  ).rows[0];
  if (
    !/^[0-9]+(?:kB|MB|GB)$/u.test(settings.work_mem) ||
    !["on", "off"].includes(settings.jit)
  )
    throw new Error("Unrecognized plan settings.");
  const oracle =
    reader === "oracle"
      ? readFileSync(
          new URL(
            "../../docs/performance/sourcing-baseline-v1/results-query-oracle.sql",
            import.meta.url,
          ),
          "utf8",
        ).replace(
          "private.load_sourcing_run_results_page",
          "pg_temp.sourcing_results_oracle",
        )
      : "";
  const setup =
    reader === "oracle"
      ? `set role provena_migrator; ${oracle}; grant execute on function pg_temp.sourcing_results_oracle(uuid,uuid,uuid,uuid,integer,text) to provena_web_login; reset role;`
      : "";
  const functionName =
    reader === "oracle"
      ? "pg_temp.sourcing_results_oracle"
      : "private.load_sourcing_run_results_page";
  const sql = `load 'auto_explain'; ${setup} set log_parameter_max_length=0; set auto_explain.log_min_duration=0; set auto_explain.log_level='notice'; set auto_explain.log_format='json'; set auto_explain.log_nested_statements=on; set auto_explain.log_analyze=on; set auto_explain.log_buffers=on; set auto_explain.log_timing=off; set role provena_web_login; set work_mem='${settings.work_mem}'; set jit='${settings.jit}'; select octet_length(${functionName}(${values.map((value) => "'" + value + "'::uuid").join(",")},1,'fit')::text);`;
  const result = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      container.id,
      "psql",
      "-U",
      "supabase_admin",
      "-d",
      "postgres",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
    ],
    { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (result.status !== 0) throw new Error("Local nested plan capture failed.");
  const plans: unknown[] = [];
  // psql emits complete JSON objects after each notice. All expressions, text,
  // identifiers and literal parameters are dropped before retaining anything.
  for (const match of result.stderr.matchAll(/plan:\n(\{[\s\S]*?\n\})/gu)) {
    try {
      plans.push(safePlan(JSON.parse(match[1]!)));
    } catch {
      /* incomplete notice is not evidence */
    }
  }
  if (plans.length < 2) throw new Error("Nested SQL plans were not captured.");
  return plans;
}

const [memberId, authUserId, roleId, runId, reader = "candidate"] =
  process.argv.slice(2);
if (
  memberId === undefined ||
  authUserId === undefined ||
  roleId === undefined ||
  runId === undefined ||
  ![6, 7].includes(process.argv.length) ||
  (reader !== "candidate" && reader !== "oracle")
)
  throw new Error("Expected four synthetic identifiers.");
const owner = new Client(createDatabasePoolConfig(localWebDatabaseUrl, "web"));
await owner.connect();
try {
  process.stdout.write(
    JSON.stringify(
      await benchmarkNestedPlans(
        owner,
        { memberId, authUserId },
        { roleId, runId },
        reader,
      ),
    ),
  );
} finally {
  await owner.end();
}
