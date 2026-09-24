import { spawnSync } from "node:child_process";

/**
 * Runs Triage's acceptance stories — phase 1
 * (`apps/workflows/testkit/verify-triage-phase1-acceptance.ts`) and then
 * phase 2 (`apps/workflows/testkit/verify-triage-phase2-acceptance.ts`) —
 * against a disposable local database. The stories import the workflows app's
 * functions, which are server-only, so they run in a child resolved under the
 * `react-server` condition, as the workflow runtime lane runs its checks.
 */

const lanes = Object.freeze([
  Object.freeze({
    entry: "verifySlackSubmissionAcceptance",
    module: "./apps/workflows/testkit/verify-slack-submission-acceptance.ts",
    name: "Slack submission delivery",
  }),
  Object.freeze({
    entry: "verifyTriagePhase1Acceptance",
    module: "./apps/workflows/testkit/verify-triage-phase1-acceptance.ts",
    name: "phase 1",
  }),
  Object.freeze({
    entry: "verifyTriagePhase2Acceptance",
    module: "./apps/workflows/testkit/verify-triage-phase2-acceptance.ts",
    name: "phase 2",
  }),
]);

const portArgument = process.argv.find((value) =>
  value.startsWith("--database-port="),
);
const port = Number(portArgument?.slice("--database-port=".length));
if (
  !Number.isInteger(port) ||
  port < 1_024 ||
  port > 65_535 ||
  (port !== 54_322 && !process.argv.includes("--allow-alternate-local-port")) ||
  !process.argv.includes("--confirm-disposable-local")
) {
  throw new Error(
    "Use a disposable localhost database port with --confirm-disposable-local.",
  );
}

for (const lane of lanes) {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      "--input-type=module",
      "--eval",
      `const check = await import("${lane.module}"); await check.${lane.entry}("postgresql://postgres:postgres@127.0.0.1:${String(port)}/postgres");`,
    ],
    { cwd: process.cwd(), stdio: "inherit" },
  );
  if (result.status !== 0) {
    throw new Error(`The Triage ${lane.name} acceptance stories failed.`);
  }
}
