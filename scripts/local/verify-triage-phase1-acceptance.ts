import { spawnSync } from "node:child_process";

/**
 * Runs Triage's phase-1 acceptance stories
 * (`apps/workflows/testkit/verify-triage-phase1-acceptance.ts`) against a
 * disposable local database. The stories import the workflows app's functions,
 * which are server-only, so they run in a child resolved under the
 * `react-server` condition, as the workflow runtime lane runs its checks.
 */

const acceptanceModule =
  "./apps/workflows/testkit/verify-triage-phase1-acceptance.ts";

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

const result = spawnSync(
  process.execPath,
  [
    "--conditions=react-server",
    "--import",
    "tsx",
    "--input-type=module",
    "--eval",
    `const check = await import("${acceptanceModule}"); await check.verifyTriagePhase1Acceptance("postgresql://postgres:postgres@127.0.0.1:${String(port)}/postgres");`,
  ],
  { cwd: process.cwd(), stdio: "inherit" },
);
if (result.status !== 0) {
  throw new Error("The Triage phase 1 acceptance stories failed.");
}
