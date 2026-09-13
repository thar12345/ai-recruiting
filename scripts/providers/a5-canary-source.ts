import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { resolve } from "node:path";

const failureMessage = "Canary source verification unavailable.";
const commonSources = [
  "scripts/providers/a5-canary-source.ts",
  "scripts/providers/a5-canary-journal.ts",
  "scripts/providers/a5-crustdata-canary-account.ts",
  "scripts/providers/a5-crustdata-probe.ts",
  "scripts/providers/a5-crustdata-probe-configuration.ts",
  "packages/config/src/crust-probe.ts",
  "packages/config/src/a5-scoring-probe.ts",
  "packages/integrations/src/crust/candidate-import-lookup.ts",
  "packages/application/src/sourcing-strategy-ai-policy.ts",
] as const;

/** Verify reviewed source before claiming or loading any provider credential. */
export function verifyA5CanarySource(
  input: Readonly<{
    root: string;
    kind:
      | "search"
      | "scoring"
      | "import"
      | "signal-probe"
      | "company"
      | "filters-v3"
      | "routes"
      | "company-cohort"
      | "cohort-person-probe"
      | "recently-left-cohort"
      | "strategy-pacing"
      | "rate-window"
      | "employer-facts-pacing";
    expectedSourceSha: string;
  }>,
): Readonly<{ sourceSha: string; journalDirectory: string }> {
  try {
    if (
      !/^[0-9a-f]{40}$/u.test(input.expectedSourceSha) ||
      (input.kind !== "search" &&
        input.kind !== "scoring" &&
        input.kind !== "import" &&
        input.kind !== "signal-probe" &&
        input.kind !== "company" &&
        input.kind !== "filters-v3" &&
        input.kind !== "routes" &&
        input.kind !== "company-cohort" &&
        input.kind !== "cohort-person-probe" &&
        input.kind !== "recently-left-cohort" &&
        input.kind !== "strategy-pacing" &&
        input.kind !== "rate-window" &&
        input.kind !== "employer-facts-pacing")
    )
      throw new Error(failureMessage);
    const root = realpathSync(input.root);
    const git = (arguments_: readonly string[]) =>
      execFileSync("git", [...arguments_], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      }).trim();
    if (realpathSync(git(["rev-parse", "--show-toplevel"])) !== root)
      throw new Error(failureMessage);
    const sourceSha = git(["rev-parse", "HEAD"]);
    if (sourceSha !== input.expectedSourceSha) throw new Error(failureMessage);
    git(["diff", "--quiet", "HEAD", "--"]);
    if (
      git([
        "ls-files",
        "--others",
        "--exclude-standard",
        "--",
        "packages",
        "apps/workflows/src",
        "scripts/providers",
      ]) !== ""
    )
      throw new Error(failureMessage);
    // A clean tracked diff alone permits an untracked imported helper. Pin the
    // entry, core and credential selector to the reviewed commit as well.
    git([
      "ls-files",
      "--error-unmatch",
      "--",
      ...commonSources,
      `scripts/providers/a5-${input.kind}-canary.ts`,
      `scripts/providers/a5-${input.kind}-canary-core.ts`,
      ...(input.kind === "scoring"
        ? [
            "supabase/migrations/20260909010000_activate_candidate_scoring.sql",
            "supabase/migrations/20260910201641_ground_candidate_scoring_evidence.sql",
            "supabase/migrations/20260911151000_candidate_scoring_policy_v2.sql",
            "supabase/migrations/20260911170000_candidate_evidence_classifier_v2.sql",
          ]
        : []),
      ...(input.kind === "company" || input.kind === "employer-facts-pacing"
        ? [
            "packages/integrations/src/crust/company-facts.ts",
            "packages/application/src/employer-facts.ts",
          ]
        : []),
    ]);
    const commonDirectory = git(["rev-parse", "--git-common-dir"]);
    if (commonDirectory === "") throw new Error(failureMessage);
    return Object.freeze({
      sourceSha,
      // Linked worktrees share this location even when their HEADs differ.
      // The journal itself validates ownership, permissions and exclusive open.
      journalDirectory: resolve(
        realpathSync(resolve(root, commonDirectory)),
        "provena-a5-canaries",
      ),
    });
  } catch {
    throw new Error(failureMessage);
  }
}
