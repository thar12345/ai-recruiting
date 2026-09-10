import { fork } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";

/** Fresh server-conditioned process; only IDs enter and aggregate assertions leave. */
export function verifyDurableSourcingWorkflow(
  roleId: string,
  runId: string,
  phase:
    | "search"
    | "imports"
    | "recover"
    | "expansion"
    | "feedback_no_change"
    | "feedback_changed" = "search",
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = fork(
      path.resolve(
        process.cwd(),
        "../../scripts/local/verify-sourcing-workflow.ts",
      ),
      [],
      {
        cwd: path.resolve(process.cwd(), "../.."),
        env: providerFreeTestEnvironment(),
        execArgv: ["--conditions=react-server", "--import", "tsx"],
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      },
    );
    const timeout = setTimeout(() => fail(), 180_000);
    const cleanup = () => {
      clearTimeout(timeout);
      child.removeAllListeners();
    };
    const fail = () => {
      cleanup();
      child.kill("SIGTERM");
      reject(new Error("Synthetic A5 workflow child failed."));
    };
    child.once("error", fail);
    child.once("exit", fail);
    child.once("message", (message: unknown) => {
      if (
        typeof message !== "object" ||
        message === null ||
        Array.isArray(message)
      ) {
        fail();
        return;
      }
      const result = message as Record<string, unknown>;
      cleanup();
      if (result.kind !== "completed" || result.runId !== runId) {
        child.kill("SIGTERM");
        reject(
          new Error(
            typeof result.message === "string" &&
              result.message.startsWith("Synthetic A5 durable")
              ? result.message
              : "Synthetic A5 workflow failed.",
          ),
        );
        return;
      }
      resolve(result);
    });
    child.send({ roleId, runId, phase });
  });
}
