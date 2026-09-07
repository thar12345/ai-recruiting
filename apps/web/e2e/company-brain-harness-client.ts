import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

const harnessFailureMessage = "Synthetic Company Brain worker failed.";

export type CompanyBrainHarnessScenario =
  | "configuration_unavailable"
  | "empty"
  | "full"
  | "partial"
  | Readonly<{
      errorCode: "provider_refused";
      kind: "failure";
      retryable: false;
    }>;

export type SettledCompanyBrainJob = Readonly<{
  outcome: "completed" | "failed" | "stale";
  providerRequestCount: number;
}>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isResult(value: unknown): value is SettledCompanyBrainJob {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "kind,outcome,providerRequestCount" &&
    value.kind === "settled" &&
    (value.outcome === "completed" ||
      value.outcome === "failed" ||
      value.outcome === "stale") &&
    Number.isSafeInteger(value.providerRequestCount) &&
    (value.providerRequestCount === 0 || value.providerRequestCount === 1)
  );
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

/** Invoke the server-only test harness without importing it into Playwright. */
export function settleLatestCompanyBrainJob(
  companySlug: string,
  scenario: CompanyBrainHarnessScenario,
): Promise<SettledCompanyBrainJob> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/company-brain-harness.ts"),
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
        if (
          isRecord(message) &&
          message.kind === "error" &&
          (message.stage === "database" ||
            message.stage === "publish" ||
            message.stage === "register" ||
            message.stage === "register-already-terminal" ||
            message.stage === "register-duplicate" ||
            message.stage === "register-not-found" ||
            message.stage === "run" ||
            message.stage === "run-claim" ||
            message.stage === "run-complete" ||
            message.stage === "run-fail" ||
            message.stage === "run-heartbeat" ||
            message.stage === "run-result-already_terminal" ||
            message.stage === "run-result-busy" ||
            message.stage === "run-result-cancelled" ||
            message.stage === "run-result-not_found" ||
            message.stage === "run-result-retryable_failure")
        ) {
          cleanup();
          stopChild(child);
          reject(new Error(`${harnessFailureMessage} (${message.stage})`));
          return;
        }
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
    child.send({ companySlug, kind: "settle", scenario }, (error) => {
      if (error !== null) fail();
    });
  });
}
