import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

import type {
  SettledStrategyAgentTurn,
  SettledStrategyJob,
  StrategyAgentHarnessScenario,
  StrategyHarnessScenario,
} from "./strategy-harness";

const harnessFailureMessage = "Synthetic Strategy worker failed.";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const errorStages = new Set([
  "database",
  "publish",
  "register",
  "register-already-terminal",
  "register-duplicate",
  "register-not-found",
  "run",
  "run-result-already_terminal",
  "run-result-busy",
  "run-result-cancelled",
  "run-result-not_found",
  "run-result-retryable_failure",
  "agent-publish",
  "agent-register",
  "agent-run",
  "agent-run-result-already_terminal",
  "agent-run-result-busy",
  "agent-run-result-cancelled",
  "agent-run-result-not_found",
  "agent-run-result-retryable_failure",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) >= 0;
}

function isPositiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0;
}

function isResult(value: unknown): value is SettledStrategyJob & {
  kind: "settled";
} {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "correlationId,criterionCount,filterCount,kind,outcome,providerRequestCount,sourceCount,versionId,versionNumber" &&
    value.kind === "settled" &&
    typeof value.correlationId === "string" &&
    uuidPattern.test(value.correlationId) &&
    (value.outcome === "completed" ||
      value.outcome === "failed" ||
      value.outcome === "stale") &&
    (value.providerRequestCount === 0 || value.providerRequestCount === 1) &&
    isNonnegativeInteger(value.criterionCount) &&
    isNonnegativeInteger(value.filterCount) &&
    isNonnegativeInteger(value.sourceCount) &&
    ((value.outcome === "completed" &&
      value.providerRequestCount === 1 &&
      typeof value.versionId === "string" &&
      uuidPattern.test(value.versionId) &&
      isPositiveInteger(value.versionNumber)) ||
      (value.outcome !== "completed" &&
        value.versionId === null &&
        value.versionNumber === null))
  );
}

function isNullableUuid(value: unknown): value is string | null {
  return (
    value === null || (typeof value === "string" && uuidPattern.test(value))
  );
}

function isAgentResult(value: unknown): value is SettledStrategyAgentTurn & {
  kind: "settled";
} {
  return (
    isRecord(value) &&
    Object.keys(value).sort().join(",") ===
      "assistantMessageId,assistantSequenceNumber,correlationId,kind,outcome,proposalId,proposalStatus,providerRequestCount,sourceCount" &&
    value.kind === "settled" &&
    typeof value.correlationId === "string" &&
    uuidPattern.test(value.correlationId) &&
    (value.outcome === "completed" ||
      value.outcome === "failed" ||
      value.outcome === "stale") &&
    (value.providerRequestCount === 0 || value.providerRequestCount === 1) &&
    isNullableUuid(value.assistantMessageId) &&
    (value.assistantSequenceNumber === null ||
      isPositiveInteger(value.assistantSequenceNumber)) &&
    isNullableUuid(value.proposalId) &&
    (value.proposalStatus === null ||
      value.proposalStatus === "no_change" ||
      value.proposalStatus === "pending") &&
    isNonnegativeInteger(value.sourceCount)
  );
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

/** Invoke the server-only test harness without importing it into Playwright. */
export function settleLatestStrategyJob(
  roleId: string,
  scenario: StrategyHarnessScenario,
): Promise<SettledStrategyJob> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/strategy-harness.ts"),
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
          typeof message.stage === "string" &&
          errorStages.has(message.stage)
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
          correlationId: message.correlationId,
          criterionCount: message.criterionCount,
          filterCount: message.filterCount,
          outcome: message.outcome,
          providerRequestCount: message.providerRequestCount,
          sourceCount: message.sourceCount,
          versionId: message.versionId,
          versionNumber: message.versionNumber,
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

/** Invoke the server-only fake agent harness without importing it into Playwright. */
export function settleLatestStrategyAgentTurn(
  roleId: string,
  scenario: StrategyAgentHarnessScenario,
): Promise<SettledStrategyAgentTurn> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(process.cwd(), "e2e/strategy-harness.ts"),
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
      if (!isAgentResult(message)) {
        if (
          isRecord(message) &&
          message.kind === "error" &&
          typeof message.stage === "string" &&
          errorStages.has(message.stage)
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
          assistantMessageId: message.assistantMessageId,
          assistantSequenceNumber: message.assistantSequenceNumber,
          correlationId: message.correlationId,
          outcome: message.outcome,
          proposalId: message.proposalId,
          proposalStatus: message.proposalStatus,
          providerRequestCount: message.providerRequestCount,
          sourceCount: message.sourceCount,
        }),
      );
    };

    child.once("error", fail);
    child.once("exit", handleExit);
    child.once("message", handleMessage);
    child.send({ kind: "settle-agent", roleId, scenario }, (error) => {
      if (error !== null) fail();
    });
  });
}
