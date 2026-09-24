import { spawnSync } from "node:child_process";
import path from "node:path";
import { providerFreeTestEnvironment } from "@provena/config/provider-free-test";
import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import type { TriageFixture } from "./triage-fixture";

const root = path.resolve(process.cwd(), "../..");
export type JourneyCommand =
  | "probe"
  | "provision"
  | "check"
  | "deliver"
  | "duplicate"
  | "gate_off"
  | "fail"
  | "withdraw"
  | "update_card"
  | "inspect";
export type JourneyResult = Readonly<{
  status: string | null;
  holdReason: string | null;
  submissionId: string | null;
  channelStatus: string | null;
  cardTs: string | null;
  transcriptPosted: boolean;
  cardUpdated: boolean;
  cardUrl: string | null;
  failureTasks: number;
  postCalls: number;
  updateCalls: number;
  rootPosts: number;
  transcriptPosts: number;
  withdrawalNotices: number;
  noLinkedin: boolean;
  safeStepResults: boolean;
}>;
/** Executes source factories under react-server, with the fake chosen only by this test entry. */
export function driveSlackJourney(
  fixture: TriageFixture,
  command: JourneyCommand,
): JourneyResult {
  return runSyntheticSlackChild<JourneyResult>(
    `import {runSlackJourney} from "./apps/workflows/testkit/slack-journey-runner.ts"; let body=""; for await (const chunk of process.stdin) body+=chunk; const result=await runSlackJourney(JSON.parse(body)); process.stdout.write("slack_journey_result:"+JSON.stringify(result)+"\\n");`,
    "slack_journey_result:",
    command,
    {
      command,
      companyId: fixture.companyId,
      conversationId: fixture.threads.interested.conversationId,
      ownerUrl: resolveLocalDatabaseConnectionUrl(),
      workerUrl: localWorkerDatabaseUrl,
    },
  );
}

/** Keeps the CI-only child process and its sanitized environment in one reviewed fixture. */
export function runSyntheticSlackChild<T>(
  script: string,
  marker: string,
  command: string,
  input: unknown,
): T {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      script,
    ],
    {
      cwd: root,
      env: providerFreeTestEnvironment(),
      encoding: "utf8",
      timeout: 60_000,
      input: JSON.stringify(input),
    },
  );
  if (result.status !== 0) {
    // Only a deliberately bounded synthetic failure token crosses into CI;
    // child stderr can include query context and must stay private.
    const safeFailure = result.stdout
      .split("\n")
      .find((line) =>
        /^slack_phase2_failure:(thread_store|decision_store|payload_invalid|fixture_assertion|unexpected)$/u.test(
          line,
        ),
      );
    throw new Error(
      `Synthetic Slack journey ${command} failed (${result.status ?? "timeout"})${safeFailure ? `: ${safeFailure.slice("slack_phase2_failure:".length)}` : ""}.`,
    );
  }
  const line = result.stdout
    .split("\n")
    .find((value) => value.startsWith(marker));
  if (line === undefined)
    throw new Error("Synthetic Slack journey result missing.");
  return JSON.parse(line.slice(marker.length)) as T;
}
