import { resolveLocalDatabaseConnectionUrl } from "../../../scripts/database/local-database-connection.js";
import { localWorkerDatabaseUrl } from "../../../scripts/local/environment.js";
import { runSyntheticSlackChild } from "./slack-phase1-journey-fixture";

type IntroResult = Readonly<{
  firstOutcome: string;
  duplicateOutcome: string;
  isIntro: boolean;
  fakeRequests: number;
  providerEffects: number;
}>;

/** Runs the registered reply-send worker with its fake provider on one queued intro. */
export function deliverSyntheticIntro(sendId: string): IntroResult {
  return runSyntheticSlackChild<IntroResult>(
    `import {runSlackPhase3Intro} from "./apps/workflows/testkit/slack-phase3-intro-runner.ts"; let body=""; for await (const chunk of process.stdin) body+=chunk; try { const result=await runSlackPhase3Intro(JSON.parse(body)); process.stdout.write("slack_phase3_intro_result:"+JSON.stringify(result)+"\\n"); } catch (error) { const code=error instanceof Error && error.name==="AssertionError" ? "fixture_assertion" : "unexpected"; process.stdout.write("slack_phase2_failure:"+code+"\\n"); process.exitCode=1; }`,
    "slack_phase3_intro_result:",
    "intro_send",
    {
      sendId,
      ownerUrl: resolveLocalDatabaseConnectionUrl(),
      workerUrl: localWorkerDatabaseUrl,
    },
  );
}
