import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

const harnessFailureMessage = "Synthetic sourcing Run harness failed.";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const stages = new Set(["database", "preparation", "request", "value-check"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCreated(
  value: unknown,
): value is Readonly<{ kind: "created"; runId: string; runNumber: number }> {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") === "kind,runId,runNumber" &&
    value.kind === "created" &&
    typeof value.runId === "string" &&
    uuidPattern.test(value.runId) &&
    Number.isSafeInteger(value.runNumber) &&
    Number(value.runNumber) > 0
  );
}

function isSettled(
  value: unknown,
): value is Readonly<{ kind: "settled"; outcome: "no_change" | "proposed" }> {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") === "kind,outcome" &&
    value.kind === "settled" &&
    (value.outcome === "no_change" || value.outcome === "proposed")
  );
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

/** Invoke the server-only, provider-free request harness outside Playwright. */
export function createSyntheticPendingSourcingRun(
  actor: Readonly<{ authUserId: string; memberId: string }>,
  roleId: string,
  strategyFeedbackReviewId: string | null = null,
  requestedBatchSize: 300 | 500 = 300,
): Promise<Readonly<{ runId: string; runNumber: number }>> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/sourcing-run-harness.ts"),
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
      if (!isCreated(message)) {
        if (
          isRecord(message) &&
          message.kind === "error" &&
          typeof message.stage === "string" &&
          stages.has(message.stage)
        ) {
          cleanup();
          stopChild(child);
          const detail =
            typeof message.detail === "string" ? `:${message.detail}` : "";
          reject(
            new Error(`${harnessFailureMessage} (${message.stage}${detail})`),
          );
          return;
        }
        fail();
        return;
      }
      cleanup();
      resolve(
        Object.freeze({ runId: message.runId, runNumber: message.runNumber }),
      );
    };

    child.once("error", fail);
    child.once("exit", handleExit);
    child.once("message", handleMessage);
    child.send(
      {
        authUserId: actor.authUserId,
        kind: "create",
        memberId: actor.memberId,
        roleId,
        strategyFeedbackReviewId,
        requestedBatchSize,
      },
      (error) => {
        if (error !== null) fail();
      },
    );
  });
}

/** Settle the dedicated feedback-review worker through an explicit local fake. */
export function settleSyntheticStrategyFeedbackReview(
  input: Readonly<{
    correlationId: string;
    outboxEventId: string;
    reviewId: string;
    scenario?: "no_change" | "changed";
  }>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/sourcing-run-harness.ts"),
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
      if (!isSettled(message)) {
        fail();
        return;
      }
      cleanup();
      resolve();
    };

    child.once("error", fail);
    child.once("exit", handleExit);
    child.once("message", handleMessage);
    child.send(
      {
        ...input,
        scenario: input.scenario ?? "no_change",
        kind: "settle-feedback",
      },
      (error) => {
        if (error !== null) fail();
      },
    );
  });
}
