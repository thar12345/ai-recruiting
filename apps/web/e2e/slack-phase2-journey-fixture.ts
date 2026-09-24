import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import {
  localWebDatabaseUrl,
  localWorkerDatabaseUrl,
} from "../../../scripts/local/environment.js";
import { runSyntheticSlackChild } from "./slack-phase1-journey-fixture";

export type Phase2Command =
  | "own_team"
  | "empty_pass"
  | "approve"
  | "pass"
  | "already_known"
  | "second_press"
  | "thread_reply"
  | "thread_edit"
  | "thread_delete";
export type Phase2Result = Readonly<{
  outcome: string;
  submissionStatus: string;
  decision: string | null;
  feedbackCount: number;
  suppressionCount: number;
  messageTs: string | null;
  revisionCount: number;
}>;

/** Executes the real protected SQL and thread-capture functions with synthetic actors. */
export function driveSlackPhase2Journey(
  submissionId: string,
  command: Phase2Command,
  messageTs: string | null = null,
): Phase2Result {
  return runSyntheticSlackChild<Phase2Result>(
    `import {runSlackPhase2Journey} from "./apps/workflows/testkit/slack-phase2-journey-runner.ts"; let body=""; for await (const chunk of process.stdin) body+=chunk; try { const result=await runSlackPhase2Journey(JSON.parse(body)); process.stdout.write("slack_phase2_result:"+JSON.stringify(result)+"\\n"); } catch (error) { const message=error instanceof Error ? error.message : ""; const code=message==="phase2_thread_store_failed" ? "thread_store" : message==="phase2_decision_store_failed" ? "decision_store" : error instanceof Error && error.name==="ZodError" ? "payload_invalid" : error instanceof Error && error.name==="AssertionError" ? "fixture_assertion" : "unexpected"; process.stdout.write("slack_phase2_failure:"+code+"\\n"); process.exitCode=1; }`,
    "slack_phase2_result:",
    command,
    {
      command,
      submissionId,
      messageTs,
      ownerUrl: resolveLocalDatabaseConnectionUrl(),
      webUrl: localWebDatabaseUrl,
      workerUrl: localWorkerDatabaseUrl,
    },
  );
}
