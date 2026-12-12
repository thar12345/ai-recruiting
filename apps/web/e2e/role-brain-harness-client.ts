import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

const harnessFailureMessage = "Synthetic Role Brain worker failed.";

export type RoleBrainHarnessScenario = "full" | "provider_unavailable";

export type SettledRoleBrainJob = Readonly<{
  outcome: string;
  providerRequestCount: number;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResult(value: unknown): value is SettledRoleBrainJob {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "kind,outcome,providerRequestCount" &&
    value.kind === "settled" &&
    typeof value.outcome === "string" &&
    Number.isSafeInteger(value.providerRequestCount)
  );
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

/**
 * Settles the Role's pending extraction job as the worker would, with a fake
 * extractor and no provider call. The server-only harness runs in a child
 * process, because the database package refuses to load outside the
 * `react-server` condition that Playwright's own process does not run under.
 */
export function settleLatestRoleBrainJob(
  roleId: string,
  scenario: RoleBrainHarnessScenario,
): Promise<SettledRoleBrainJob> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/role-brain-harness.ts"),
      [],
      {
        cwd: path.resolve(process.cwd(), "../.."),
        env: providerFreeTestEnvironment(),
        execArgv: ["--conditions=react-server", "--import", "tsx"],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    const timeout = setTimeout(() => fail(), 30_000);
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("error", fail);
      child.off("exit", handleExit);
      child.off("message", handleMessage);
    };
    const fail = () => {
      cleanup();
      stopChild(child);
      reject(new Error(harnessFailureMessage));
    };
    const handleExit = () => fail();
    const handleMessage = (message: unknown) => {
      if (!isResult(message)) {
        fail();
        return;
      }
      cleanup();
      resolve(
        Object.freeze({
          outcome: message.outcome,
          providerRequestCount: message.providerRequestCount,
        }),
      );
    };

    child.once("error", fail);
    child.once("exit", handleExit);
    child.once("message", handleMessage);
    child.send({ kind: "settle", roleId, scenario }, (error) => {
      if (error !== null) fail();
    });
  });
}
