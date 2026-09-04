import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

import { Client } from "pg";

import { resolveLocalDatabaseConnectionUrl } from "../database/local-database-connection.js";
import { prepareLocalSupabaseSession } from "../database/local-supabase-session.js";
import { verifyLocalSupabaseTopology } from "../database/local-supabase-topology.js";

/**
 * Proves the built workflows app against the local Inngest dev server: the
 * registry it serves is exactly the one the deploy workflows assert, the
 * canary completes, one registered outbox row goes `pending → succeeded`
 * through the real `dispatch-outbox-v1` function, and `reconcile-provider-v1`
 * without a provider key records the global connection as disconnected and
 * not configured. It also executes the real A4 dispatcher and generator over
 * synthetic PostgreSQL prerequisites through the test-only Strategy fake. The
 * fixtures are scoped to generated identifiers and removed before the lane
 * exits.
 */

const failureMessage = "The local workflow runtime smoke test failed.";
const repositoryRoot = process.cwd();
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const startupTimeoutMilliseconds = 30_000;
const dispatchTimeoutMilliseconds = 60_000;
const strategyCleanupTimeoutMilliseconds = 75_000;
const pollIntervalMilliseconds = 250;
const workflowsAppId = "provena-workflows";
const dispatcherFunctionId = "dispatch-outbox-v1";
const reconcilerFunctionId = "reconcile-provider-v1";
const dispatchFixtureEventType = "provena/role-sending.setup.requested.v1";
const strategyIntegrationScript =
  "apps/workflows/testkit/verify-strategy-generation-integration.ts";

/** Function id and trigger count, as the deploy workflows assert them. */
const expectedFunctions: readonly (readonly [string, number])[] = Object.freeze(
  [
    ["dispatch-a2-outbox-v1", 2],
    ["dispatch-a3-company-brain-outbox-v1", 2],
    ["dispatch-a4-strategy-outbox-v1", 2],
    ["dispatch-outbox-v1", 2],
    ["enqueue-due-company-brain-refreshes-v1", 1],
    ["generate-company-brain-v1", 1],
    ["generate-company-brain-v1-failure", 1],
    ["generate-role-brain-diff-v1", 1],
    ["generate-role-brain-diff-v1-failure", 1],
    ["generate-role-brain-v1", 1],
    ["generate-role-brain-v1-failure", 1],
    ["generate-strategy-v1", 1],
    ["generate-strategy-v1-failure", 1],
    ["infrastructure-canary", 0],
    ["reconcile-provider-v1", 2],
    ["respond-to-strategy-message-v1", 1],
    ["respond-to-strategy-message-v1-failure", 1],
  ],
);

interface DispatchFixture {
  readonly aggregateId: string;
  readonly companyId: string;
  readonly correlationId: string;
  readonly id: string;
  readonly roleId: string;
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function parseJson(output: string): Record<string, unknown> | undefined {
  try {
    return asRecord(JSON.parse(output));
  } catch {
    return undefined;
  }
}

function startPnpm(arguments_: readonly string[]): ChildProcess {
  return spawn(pnpmCommand, arguments_, {
    cwd: repositoryRoot,
    detached: process.platform !== "win32",
    stdio: "inherit",
  });
}

function signalChild(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform !== "win32" && child.pid !== undefined) {
      process.kill(-child.pid, signal);
    } else {
      child.kill(signal);
    }
  } catch {
    // The process may have exited between the state check and signal.
  }
}

function waitForChildExit(
  child: ChildProcess,
  timeoutMilliseconds: number,
): Promise<readonly [number | null, NodeJS.Signals | null] | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve([child.exitCode, child.signalCode] as const);
  }
  return new Promise((resolve) => {
    const handleExit = (
      exitCode: number | null,
      signal: NodeJS.Signals | null,
    ) => {
      clearTimeout(timeout);
      resolve([exitCode, signal] as const);
    };
    const timeout = setTimeout(() => {
      child.removeListener("exit", handleExit);
      resolve(null);
    }, timeoutMilliseconds);
    child.once("exit", handleExit);
  });
}

async function stopChild(
  child: ChildProcess,
  gracefulTimeoutMilliseconds = 5_000,
): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalChild(child, "SIGTERM");
  await waitForChildExit(child, gracefulTimeoutMilliseconds);
  if (child.exitCode === null && child.signalCode === null) {
    signalChild(child, "SIGKILL");
    await waitForChildExit(child, 5_000);
  }
}

async function waitForJson(
  url: string,
  predicate: (body: Record<string, unknown>, response: Response) => boolean,
  child: ChildProcess,
  init?: RequestInit,
): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(failureMessage);
    }
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(1_000),
      });
      const body = asRecord(await response.json());
      if (body !== undefined && predicate(body, response)) return;
    } catch {
      // The fixed local endpoint is still starting.
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function waitForHttp(url: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(failureMessage);
    }
    try {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(1_000),
      });
      if (response.ok) return;
    } catch {
      // The fixed local endpoint is still starting.
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

function runInngestApi(arguments_: readonly string[]) {
  const result = spawnSync(
    pnpmCommand,
    ["exec", "inngest", "api", "--raw", ...arguments_],
    {
      cwd: repositoryRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  return result.status === 0 ? parseJson(result.stdout) : undefined;
}

function registeredFunctions(
  response: Record<string, unknown> | undefined,
): readonly (readonly [string, number])[] | undefined {
  const data = response?.data;
  if (!Array.isArray(data)) return undefined;
  const functions: (readonly [string, number])[] = [];
  for (const entry of data) {
    const record = asRecord(entry);
    const app = asRecord(record?.app);
    // A triggerless function is listed without a `triggers` key at all.
    const triggers = record?.triggers ?? [];
    if (
      record === undefined ||
      app?.id !== workflowsAppId ||
      typeof record.id !== "string" ||
      record.slug !== record.id ||
      !Array.isArray(triggers)
    ) {
      return undefined;
    }
    functions.push([record.id, triggers.length]);
  }
  return functions.sort(([left], [right]) => left.localeCompare(right));
}

/**
 * The dev server syncs the app after it starts, so the registry is polled until
 * it lists exactly the expected functions with their trigger counts.
 */
async function verifyRegisteredFunctions(): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const functions = registeredFunctions(
      runInngestApi(["get-functions", workflowsAppId, "--limit", "20"]),
    );
    if (
      functions !== undefined &&
      JSON.stringify(functions) === JSON.stringify(expectedFunctions)
    ) {
      return;
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function invokeFunction(functionId: string): Promise<string> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const response = runInngestApi([
      "invoke-function",
      workflowsAppId,
      functionId,
      "--data",
      "{}",
    ]);
    const runId = asRecord(response?.data)?.runId;
    if (typeof runId === "string" && runId.length > 0) return runId;
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function waitForCompletedRun(
  runId: string,
  functionId: string,
  timeoutMilliseconds: number,
): Promise<Record<string, unknown> | undefined> {
  const deadline = Date.now() + timeoutMilliseconds;
  while (Date.now() < deadline) {
    const response = runInngestApi([
      "get-function-run",
      runId,
      "--include-output",
    ]);
    const data = asRecord(response?.data);
    if (data?.status === "COMPLETED") {
      const app = asRecord(data.app);
      const function_ = asRecord(data.function);
      if (app?.id !== workflowsAppId || function_?.id !== functionId) {
        throw new Error(failureMessage);
      }
      return asRecord(data.output);
    }
    if (data?.status === "FAILED" || data?.status === "CANCELLED") {
      throw new Error(failureMessage);
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function verifyCanaryRun(runId: string): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    "infrastructure-canary",
    startupTimeoutMilliseconds,
  );
  if (output?.status !== "ok") throw new Error(failureMessage);
}

async function verifyDispatchRun(runId: string): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    dispatcherFunctionId,
    dispatchTimeoutMilliseconds,
  );
  const publishedCount = output?.publishedCount;
  if (typeof publishedCount !== "number" || publishedCount < 1) {
    throw new Error(failureMessage);
  }
}

async function requireReadyTopology(
  runtime: Parameters<typeof verifyLocalSupabaseTopology>[0],
): Promise<void> {
  const topology = await verifyLocalSupabaseTopology(runtime);
  if (!("state" in topology) || topology.state !== "ready") {
    throw new Error(failureMessage);
  }
}

function createDispatchFixture(): DispatchFixture {
  return {
    aggregateId: randomUUID(),
    companyId: randomUUID(),
    correlationId: randomUUID(),
    id: randomUUID(),
    roleId: randomUUID(),
  };
}

async function insertDispatchFixture(
  owner: Client,
  fixture: DispatchFixture,
): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(
      `insert into app.outbox_events (
         id, aggregate_type, aggregate_id, event_type, payload_json,
         payload_schema_version, idempotency_key, correlation_id
       ) values (
         $1::uuid, 'sending_domain'::text, $2::uuid, $3::text, $4::jsonb,
         1, $5::text, $6::uuid
       )`,
      [
        fixture.id,
        fixture.aggregateId,
        dispatchFixtureEventType,
        JSON.stringify({
          candidacyId: null,
          causationId: null,
          companyId: fixture.companyId,
          correlationId: fixture.correlationId,
          outboxEventId: fixture.id,
          recordId: fixture.aggregateId,
          roleId: fixture.roleId,
          schemaVersion: 1,
        }),
        `workflow-runtime:sending_domain:${fixture.id}`,
        fixture.correlationId,
      ],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function readDispatchFixtureStatus(
  owner: Client,
  fixtureId: string,
): Promise<string | undefined> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<{ readonly status: string }>(
      `select event_row.status::text
       from app.outbox_events as event_row
       where event_row.id = $1::uuid`,
      [fixtureId],
    );
    await owner.query("commit");
    return result.rows[0]?.status;
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The row must reach `succeeded` through the dispatcher; a dead letter is a
 * definite failure and is reported without waiting for the timeout.
 */
async function waitForDispatchFixturePublished(
  owner: Client,
  fixtureId: string,
): Promise<void> {
  const deadline = Date.now() + dispatchTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const status = await readDispatchFixtureStatus(owner, fixtureId);
    if (status === "succeeded") return;
    if (status === undefined || status === "dead_lettered") {
      throw new Error(failureMessage);
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function removeDispatchFixture(
  owner: Client,
  fixtureId: string,
): Promise<void> {
  await owner.query("begin");
  try {
    // Outbox payloads are immutable by trigger; the lane owns this row, so the
    // cleanup runs with triggers disabled the way the worker lane does.
    await owner.query("set local session_replication_role = replica");
    await owner.query("set local role provena_migrator");
    await owner.query(
      `delete from app.operator_tasks as task_row
       where task_row.dedupe_key = $1::text`,
      [`outbox_event:${fixtureId}`],
    );
    await owner.query(
      `delete from app.outbox_events as event_row
       where event_row.id = $1::uuid`,
      [fixtureId],
    );
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

const globalInstantlyConnection = `
  from app.provider_connections as connection_row
  where connection_row.provider = 'instantly'
    and connection_row.scope_type = 'global'
    and connection_row.scope_key = 'global'`;

interface ProviderConnectionRow {
  readonly last_error_code: string | null;
  readonly status: string;
}

async function readGlobalConnection(
  owner: Client,
): Promise<ProviderConnectionRow | undefined> {
  await owner.query("begin transaction read only");
  try {
    await owner.query("set local role provena_migrator");
    const result = await owner.query<ProviderConnectionRow>(
      `select connection_row.status::text, connection_row.last_error_code
       ${globalInstantlyConnection}`,
    );
    await owner.query("commit");
    if (result.rows.length > 1) throw new Error(failureMessage);
    return result.rows[0];
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

/**
 * The reconciler's probe created the global row. `provider_connections` is an
 * exported table the recovery drill expects empty after migrations, so the
 * row leaves with the lane rather than being left for the drill to find.
 */
async function removeGlobalConnection(owner: Client): Promise<void> {
  await owner.query("begin");
  try {
    await owner.query("set local role provena_migrator");
    await owner.query(`delete ${globalInstantlyConnection}`);
    await owner.query("commit");
  } catch (error) {
    await owner.query("rollback").catch(() => undefined);
    throw error;
  }
}

async function verifyReconcileRun(runId: string): Promise<void> {
  const output = await waitForCompletedRun(
    runId,
    reconcilerFunctionId,
    dispatchTimeoutMilliseconds,
  );
  if (output?.probed !== 0 || output.observed !== 0) {
    throw new Error(failureMessage);
  }
}

/**
 * The lane runs without `INSTANTLY_API_KEY`, so the function must record the
 * connection as disconnected and not configured and touch nothing else.
 */
async function verifyProviderReconcile(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);

  const owner = new Client({
    application_name: "provena_workflow_runtime_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  let ownerConnected = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await verifyReconcileRun(await invokeFunction(reconcilerFunctionId));
    const connection = await readGlobalConnection(owner);
    if (
      connection?.status !== "disconnected" ||
      connection.last_error_code !== "provider_not_configured"
    ) {
      throw new Error(failureMessage);
    }
  } catch {
    failed = true;
  } finally {
    if (ownerConnected) {
      await removeGlobalConnection(owner).catch(() => (failed = true));
      await owner.end().catch(() => (failed = true));
    }
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) throw new Error(failureMessage);
}

async function verifyOutboxDispatch(): Promise<void> {
  const prepared = prepareLocalSupabaseSession();
  if (!("session" in prepared)) throw new Error(failureMessage);

  const owner = new Client({
    application_name: "provena_workflow_runtime_verify_owner",
    connectionString: resolveLocalDatabaseConnectionUrl(),
    connectionTimeoutMillis: 10_000,
    query_timeout: 30_000,
  });
  const fixture = createDispatchFixture();
  let ownerConnected = false;
  let fixtureInserted = false;
  let failed = false;

  try {
    await requireReadyTopology(prepared.session.runtime);
    await owner.connect();
    ownerConnected = true;
    await insertDispatchFixture(owner, fixture);
    fixtureInserted = true;
    const runId = await invokeFunction(dispatcherFunctionId);
    await waitForDispatchFixturePublished(owner, fixture.id);
    await verifyDispatchRun(runId);
  } catch {
    failed = true;
  } finally {
    if (ownerConnected && fixtureInserted) {
      await removeDispatchFixture(owner, fixture.id).catch(
        () => (failed = true),
      );
    }
    if (ownerConnected) await owner.end().catch(() => (failed = true));
    if (!prepared.session.dispose()) failed = true;
  }

  if (failed) throw new Error(failureMessage);
}

/**
 * The Strategy lane needs the test-only fake and Inngest's function engine,
 * neither of which is reachable from the production composition root. Run its
 * explicit integration helper under React's server condition and expose only
 * its exit status to this smoke-test process.
 */
async function verifyStrategyGeneration(): Promise<void> {
  const child = spawn(
    process.execPath,
    ["--conditions=react-server", "--import", "tsx", strategyIntegrationScript],
    {
      cwd: repositoryRoot,
      detached: process.platform !== "win32",
      stdio: "ignore",
    },
  );
  const result = await waitForChildExit(child, dispatchTimeoutMilliseconds);
  if (result === null) {
    await stopChild(child, strategyCleanupTimeoutMilliseconds);
    throw new Error(failureMessage);
  }
  const [exitCode, signal] = result;
  if (exitCode !== 0 || signal !== null) throw new Error(failureMessage);
}

export async function verifyLocalWorkflowRuntime(): Promise<void> {
  const children: ChildProcess[] = [];
  try {
    // Run the direct function engines before the dev server can schedule A4's
    // minute trigger against the same synthetic outbox row.
    await verifyStrategyGeneration();
    const workflows = startPnpm(["--filter", "@provena/workflows", "start"]);
    children.push(workflows);
    await waitForJson(
      "http://127.0.0.1:3001/api/health",
      (body, response) =>
        response.status === 200 &&
        Object.keys(body).length === 1 &&
        body.status === "ok" &&
        response.headers.get("cache-control") === "no-store",
      workflows,
    );
    await waitForJson(
      "http://127.0.0.1:3001/api/ready",
      (body, response) => response.status === 200 && body.status === "ready",
      workflows,
      { headers: { Authorization: "Bearer fake-local-only" } },
    );
    await waitForJson(
      "http://127.0.0.1:3001/api/inngest",
      (body, response) =>
        response.status === 200 &&
        body.function_count === 17 &&
        body.mode === "dev",
      workflows,
      { headers: { Accept: "application/json" } },
    );

    const devServer = startPnpm(["dev:inngest"]);
    children.push(devServer);
    await waitForHttp("http://127.0.0.1:8288", devServer);
    await verifyRegisteredFunctions();
    await verifyCanaryRun(await invokeFunction("infrastructure-canary"));
    await verifyOutboxDispatch();
    await verifyProviderReconcile();
  } finally {
    for (const child of children.reverse()) await stopChild(child);
  }
}

export async function runLocalWorkflowRuntimeCli(
  arguments_: readonly string[],
): Promise<number> {
  if (arguments_.length !== 0) {
    console.error("Usage: pnpm test:integration");
    return 2;
  }
  try {
    await verifyLocalWorkflowRuntime();
    console.log("Local workflow runtime smoke test passed.");
    return 0;
  } catch {
    console.error(failureMessage);
    return 1;
  }
}

const invokedModule = process.argv[1];
if (
  invokedModule !== undefined &&
  import.meta.url === pathToFileURL(invokedModule).href
) {
  void runLocalWorkflowRuntimeCli(process.argv.slice(2)).then((exitCode) => {
    process.exitCode = exitCode;
  });
}
