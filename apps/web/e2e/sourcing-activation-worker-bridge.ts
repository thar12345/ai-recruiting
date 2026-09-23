import { fork } from "node:child_process";
import path from "node:path";

import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { z } from "zod";

const resultSchema = z
  .object({
    kind: z.literal("settled"),
    jobId: z.uuid(),
    portCalls: z.literal(1),
  })
  .strict();

/** Settle the exact UI-created job through the production worker application port. */
export function settleActivationJourneyJob(
  kind: "brain" | "chat",
  roleId: string,
) {
  return new Promise<z.infer<typeof resultSchema>>((resolve, reject) => {
    const file = path.resolve(
      path.dirname(__filename),
      "../../workflows/testkit/sourcing-activation-browser-worker.ts",
    );
    const environment = providerFreeTestEnvironment();
    delete environment.FORCE_COLOR;
    delete environment.NO_COLOR;
    const child = fork(file, [], {
      cwd: path.resolve(path.dirname(file), "../../.."),
      env: environment,
      execArgv: ["--conditions=react-server", "--import", "tsx"],
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    let response: unknown;
    let diagnostics = "";
    const timeout = setTimeout(() => child.kill("SIGTERM"), 45_000);
    child.stderr?.on("data", (chunk) => {
      diagnostics = `${diagnostics}${String(chunk)}`.slice(0, 1000);
    });
    child.on("message", (message) => {
      response = message;
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(new Error(`Activation journey worker failed: ${error.message}`));
    });
    child.once("close", (code, signal) => {
      clearTimeout(timeout);
      const parsed = resultSchema.safeParse(response);
      if (code === 0 && signal === null && parsed.success)
        return resolve(parsed.data);
      const reason =
        typeof response === "object" && response !== null
          ? String(Reflect.get(response, "message") ?? "unknown")
          : "missing response";
      reject(
        new Error(
          `Activation journey worker failed: ${reason.slice(0, 500)} ${diagnostics.slice(0, 500)}`,
        ),
      );
    });
    child.send({ kind, roleId });
  });
}
