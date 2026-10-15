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
    judgeRequestSizes: z.array(z.number().int().positive().max(25)),
    judgementScenario: z.enum([
      "failed",
      "succeeded",
      "partial_then_success",
      "partial_exhausted",
    ]),
    jobId: z.uuid(),
    profileSnapshotIds: z.array(z.uuid()),
    // S1 (PRO-300) bumped the persisted normalizer schema version 3 -> 4.
    profileSchemaVersions: z.tuple([z.literal(4)]),
    forbiddenNetworkAttempts: z.literal(0),
    resultIds: z.array(z.uuid()),
    returnedCount: z.number().int().positive().max(100),
    runId: z.uuid(),
    searchCalls: z.union([z.literal(0), z.literal(1)]),
    searchComposition: z.literal("injected_synthetic_fake"),
    status: z.enum(["completed", "failed"]),
    workerFunctionId: z.literal("execute-sourcing-run-v1"),
  })
  .strict();

export type SourcingWorkerSettlement = z.infer<typeof settlementSchema>;

const repairSchema = z
  .object({
    dispatcherFunctionId: z.literal("dispatch-outbox-v1"),
    evaluationFunctionId: z.literal("evaluate-sourcing-run-v1"),
    evaluationIds: z.array(z.uuid()),
    evaluationJobId: z.uuid(),
    forbiddenNetworkAttempts: z.literal(0),
    judgeCalls: z.number().int().nonnegative(),
    judgeRequestSizes: z.array(z.number().int().positive().max(25)),
    kind: z.literal("repaired"),
    profileSnapshotIds: z.array(z.uuid()),
    resultIds: z.array(z.uuid()),
    runId: z.uuid(),
    searchCalls: z.literal(0),
    status: z.enum(["completed", "failed"]),
  })
  .strict();

export type SourcingScoringRepairSettlement = z.infer<typeof repairSchema>;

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
  judgement:
    | "failed"
    | "succeeded"
    | "partial_then_success"
    | "partial_exhausted" = "succeeded",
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

/**
 * S6 (PRO-305). How the fake judge answers the evaluation job: "failed" is a
 * permanent refusal (the run fails closed and unjudged rows stay awaiting
 * judgement); `verdicts` overrides the default split (`p1` "not",
 * every other batch ref "met") per batch ref, for every criterion.
 */
export type SourcingEvaluationOptions = Readonly<{
  judgement?: "failed" | "succeeded";
  verdicts?: Readonly<
    Record<string, "met" | "not" | "not_enough_evidence" | "partly">
  >;
}>;

/** Dispatch the exact UI-created successor evaluation job; no search port is built. */
export function runSourcingScoringRepairBridge(
  roleId: string,
  runId: string,
  evaluationJobId: string,
  options: SourcingEvaluationOptions = {},
): Promise<SourcingScoringRepairSettlement> {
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
    let diagnostics = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 45_000);
    child.stderr?.on("data", (chunk) => {
      diagnostics = `${diagnostics}${String(chunk)}`.slice(0, 2_000);
    });
    child.stdout?.on("data", (chunk) => {
      diagnostics = `${diagnostics}${String(chunk)}`.slice(0, 2_000);
    });
    child.on("message", (message) => {
      response = message;
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Sourcing repair fixture failed: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      const parsed = repairSchema.safeParse(response);
      if (code === 0 && signal === null && parsed.success) {
        if (
          parsed.data.status !==
            (options.judgement === "failed" ? "failed" : "completed") ||
          parsed.data.evaluationJobId !== evaluationJobId ||
          parsed.data.runId !== runId ||
          parsed.data.resultIds.length !== parsed.data.evaluationIds.length ||
          parsed.data.resultIds.length !== parsed.data.profileSnapshotIds.length
        ) {
          reject(
            new Error("Sourcing repair fixture returned inconsistent identity"),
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
          `Sourcing repair fixture failed: exit=${String(code)} signal=${String(signal)} message=${safeDiagnostic(childMessage)} diagnostics=${safeDiagnostic(diagnostics)}`,
        ),
      );
    });
    child.send({
      evaluationJobId,
      judgement: options.judgement ?? "succeeded",
      kind: "repair",
      roleId,
      runId,
      verdicts: options.verdicts ?? null,
    });
  });
}
