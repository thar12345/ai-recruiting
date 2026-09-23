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
    `import {runSlackPhase2Journey} from "./apps/workflows/testkit/slack-phase2-journey-runner.ts"; let body=""; for await (const chunk of process.stdin) body+=chunk; const result=await runSlackPhase2Journey(JSON.parse(body)); process.stdout.write("slack_phase2_result:"+JSON.stringify(result)+"\\n");`,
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
