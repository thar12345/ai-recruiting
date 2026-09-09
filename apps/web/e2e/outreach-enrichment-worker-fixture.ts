import {
  InngestTestEngine,
  mockCtx,
} from "../../workflows/node_modules/@inngest/test/dist/index.js";
import { createEnrichCampaignMember } from "../../workflows/src/inngest/enrich-campaign-member.js";
import { createEnrichPublication } from "../../workflows/src/inngest/enrich-publication.js";
import { createOutboxDispatcher } from "../../workflows/src/inngest/outbox-dispatcher.js";
import { inngestCheckpoints } from "../../workflows/src/test/inngest-checkpoints.js";

import {
  runSyntheticEnrichmentWorkerInChild,
  seedSyntheticPreviousEnrichmentGlobals,
  type SyntheticWorkerComposition,
  type SyntheticWorkerProcessFixtureMode,
} from "./outreach-members-fixture";

const composition = {
  InngestTestEngine,
  createChild: createEnrichCampaignMember,
  createCheckpointRun: inngestCheckpoints,
  createDispatcher: createOutboxDispatcher,
  createParent: createEnrichPublication,
  mockCtx,
} as unknown as SyntheticWorkerComposition;

function sendChildResult(message: unknown, exitCode: number): void {
  if (process.send === undefined) process.exit(1);
  process.send(message, (error) => process.exit(error === null ? exitCode : 1));
}

function runProcessFixture(mode: SyntheticWorkerProcessFixtureMode): void {
  if (mode === "exit-code") {
    console.log("fixture-exit-stdout");
    console.error("fixture-exit-stderr");
    setTimeout(() => process.exit(7), 20);
    return;
  }
  if (mode === "signal") {
    console.error("fixture-signal-stderr");
    setTimeout(() => process.kill(process.pid, "SIGUSR2"), 20);
    return;
  }
  if (mode === "malformed-ipc") {
    process.send?.({ kind: "unexpected" }, () =>
      setTimeout(() => process.exit(6), 20),
    );
    return;
  }
  if (mode === "missing-ipc") {
    setTimeout(() => process.exit(0), 20);
    return;
  }
  if (mode === "large-streams") {
    console.log(`stdout-marker token=stdout-secret ${"o".repeat(10_000)}`);
    console.error(`stderr-marker person@example.test ${"e".repeat(10_000)}`);
    setTimeout(() => process.exit(9), 20);
    return;
  }
  process.once("SIGTERM", () => {
    void seedSyntheticPreviousEnrichmentGlobals("mutated").then(
      () => {
        console.log("late-write-finished");
        process.exit(12);
      },
      () => process.exit(13),
    );
  });
  process.send?.({ kind: "fixture-ready" });
  setInterval(() => undefined, 1_000);
}

process.once("message", (message: unknown) => {
  const request =
    typeof message === "object" && message !== null && !Array.isArray(message)
      ? (message as Record<string, unknown>)
      : null;
  if (
    request?.kind === "fixture" &&
    (request.mode === "exit-code" ||
      request.mode === "large-streams" ||
      request.mode === "malformed-ipc" ||
      request.mode === "missing-ipc" ||
      request.mode === "signal" ||
      request.mode === "timeout-late-write")
  ) {
    runProcessFixture(request.mode);
    return;
  }
  if (
    request?.kind !== "run" ||
    typeof request.roleId !== "string" ||
    (request.scenario !== "eligible" &&
      request.scenario !== "halt" &&
      request.scenario !== "interrupted" &&
      request.scenario !== "malformed" &&
      request.scenario !== "reuse" &&
      request.scenario !== "miss")
  ) {
    sendChildResult({ kind: "error", message: "invalid child request" }, 1);
    return;
  }
  void runSyntheticEnrichmentWorkerInChild(
    request.roleId,
    request.scenario,
    composition,
    typeof request.targetName === "string" ? request.targetName : undefined,
  ).then(
    (result) => sendChildResult({ kind: "settled", ...result }, 0),
    (error: unknown) =>
      sendChildResult(
        {
          kind: "error",
          message:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "unknown worker failure",
        },
        1,
      ),
  );
});
