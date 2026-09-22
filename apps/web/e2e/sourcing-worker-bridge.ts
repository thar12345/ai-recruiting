import { fork } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { z } from "zod";

const settlementSchema = z
  .object({
    kind: z.literal("settled"),
    candidacyIds: z.array(z.uuid()),
    dispatcherFunctionId: z.literal("dispatch-outbox-v1"),
    evaluationFunctionId: z.literal("evaluate-sourcing-run-v1").nullable(),
    judgeCalls: z.number().int().nonnegative(),
    judgementScenario: z.enum(["failed", "succeeded"]),
    jobId: z.uuid(),
    profileSnapshotIds: z.array(z.uuid()),
    profileSchemaVersions: z.tuple([z.literal(3)]),
    forbiddenNetworkAttempts: z.literal(0),
    resultIds: z.array(z.uuid()),
    returnedCount: z.number().int().positive().max(100),
    runId: z.uuid(),
    searchCalls: z.literal(1),
    searchComposition: z.literal("injected_synthetic_fake"),
    status: z.literal("completed"),
    workerFunctionId: z.literal("execute-sourcing-run-v1"),
  })
  .strict();

export type SourcingWorkerSettlement = z.infer<typeof settlementSchema>;

function safeDiagnostic(value: unknown): string {
  return String(value)
    .replace(/https?:\/\/[^\s]+/giu, "[redacted-url]")
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/giu, "[redacted-email]")
    .replace(
      /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/giu,
      "[redacted-id]",
    )
    .slice(0, 1_000);
}

export function runSourcingWorkerBridge(
  roleId: string,
  runId: string,
  resultCount: number,
  judgement: "failed" | "succeeded" = "succeeded",
): Promise<SourcingWorkerSettlement> {
  return new Promise((resolve, reject) => {
    const fixturePath = path.resolve(
      path.dirname(__filename),
      "../../workflows/testkit/sourcing-run-browser-fixture.ts",
    );
    const environment = providerFreeTestEnvironment();
    delete environment.FORCE_COLOR;
    delete environment.NO_COLOR;
    const child = fork(fixturePath, [], {
      cwd: path.resolve(path.dirname(fixturePath), "../../.."),
      env: environment,
      execArgv: ["--conditions=react-server", "--import", "tsx"],
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    let response: unknown;
    let stderr = "";
    let stdout = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 45_000);
    child.stderr?.on("data", (chunk) => {
      stderr = `${stderr}${String(chunk)}`.slice(0, 2_000);
    });
    child.stdout?.on("data", (chunk) => {
      stdout = `${stdout}${String(chunk)}`.slice(0, 2_000);
    });
    child.on("message", (message) => {
      response = message;
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Sourcing worker fixture failed: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      const parsed = settlementSchema.safeParse(response);
      if (code === 0 && signal === null && parsed.success) {
        if (
          parsed.data.returnedCount !== resultCount ||
          parsed.data.resultIds.length !== resultCount ||
          parsed.data.profileSnapshotIds.length !== resultCount ||
          parsed.data.candidacyIds.length !== resultCount
        ) {
          reject(
            new Error("Sourcing worker fixture returned inconsistent counts"),
          );
          return;
        }
        resolve(parsed.data);
        return;
      }
      const childMessage =
        typeof response === "object" && response !== null
          ? Reflect.get(response, "message")
          : "missing response";
      reject(
        new Error(
          `Sourcing worker fixture failed: exit=${String(code)} signal=${String(signal)} message=${safeDiagnostic(childMessage)} stdout=${safeDiagnostic(stdout)} stderr=${safeDiagnostic(stderr)}`,
        ),
      );
    });
    child.send({ judgement, kind: "run", resultCount, roleId, runId });
  });
}
