import { fork, type ChildProcess } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

const harnessFailureMessage = "Synthetic company cohort harness failed.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stopChild(child: ChildProcess): void {
  if (!child.killed) child.kill("SIGTERM");
}

function runHarness(
  message: Readonly<Record<string, string>>,
  doneKind: string,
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
    function fail(detail?: string) {
      cleanup();
      stopChild(child);
      reject(
        new Error(
          detail === undefined
            ? harnessFailureMessage
            : `${harnessFailureMessage} (${detail})`,
        ),
      );
    }
    const handleExit = () => fail();
    const handleMessage = (reply: unknown) => {
      if (isRecord(reply) && reply.kind === doneKind) {
        cleanup();
        resolve();
        return;
      }
      fail(
        isRecord(reply) && typeof reply.detail === "string"
          ? reply.detail
          : undefined,
      );
    };
    child.once("error", fail);
    child.once("exit", handleExit);
    child.once("message", handleMessage);
    child.send(message, (error) => {
      if (error !== null) fail();
    });
  });
}

/** Append a company-first route through the real Strategy direct-edit command. */
export function addSyntheticCompanyCohortRoute(
  actor: Readonly<{ authUserId: string; memberId: string }>,
  roleId: string,
): Promise<void> {
  return runHarness(
    {
      authUserId: actor.authUserId,
      kind: "add-company-cohort",
      memberId: actor.memberId,
      roleId,
    },
    "cohort-added",
  );
}

/** Record the gate-off refusal the worker writes for a company-first route. */
export function refuseSyntheticCompanyCohortRoute(
  runId: string,
): Promise<void> {
  return runHarness({ kind: "refuse-company-cohort", runId }, "cohort-refused");
}
