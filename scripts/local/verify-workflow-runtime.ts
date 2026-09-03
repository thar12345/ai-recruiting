import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { pathToFileURL } from "node:url";

const failureMessage = "The local workflow runtime smoke test failed.";
const repositoryRoot = process.cwd();
const pnpmCommand = process.platform === "win32" ? "pnpm.cmd" : "pnpm";
const startupTimeoutMilliseconds = 30_000;
const pollIntervalMilliseconds = 250;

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

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  signalChild(child, "SIGTERM");
  await Promise.race([once(child, "exit"), delay(5_000)]);
  if (child.exitCode === null && child.signalCode === null) {
    signalChild(child, "SIGKILL");
    await Promise.race([once(child, "exit"), delay(5_000)]);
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

async function invokeCanary(): Promise<string> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
  while (Date.now() < deadline) {
    const response = runInngestApi([
      "invoke-function",
      "provena-workflows",
      "infrastructure-canary",
      "--data",
      "{}",
    ]);
    const runId = asRecord(response?.data)?.runId;
    if (typeof runId === "string" && runId.length > 0) return runId;
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

async function verifyCanaryRun(runId: string): Promise<void> {
  const deadline = Date.now() + startupTimeoutMilliseconds;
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
      const output = asRecord(data.output);
      if (
        app?.id === "provena-workflows" &&
        function_?.id === "infrastructure-canary" &&
        output?.status === "ok"
      ) {
        return;
      }
      throw new Error(failureMessage);
    }
    if (data?.status === "FAILED" || data?.status === "CANCELLED") {
      throw new Error(failureMessage);
    }
    await delay(pollIntervalMilliseconds);
  }
  throw new Error(failureMessage);
}

export async function verifyLocalWorkflowRuntime(): Promise<void> {
  const children: ChildProcess[] = [];
  try {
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
        body.function_count === 10 &&
        body.mode === "dev",
      workflows,
      { headers: { Accept: "application/json" } },
    );

    const devServer = startPnpm(["dev:inngest"]);
    children.push(devServer);
    await waitForHttp("http://127.0.0.1:8288", devServer);
    await verifyCanaryRun(await invokeCanary());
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
