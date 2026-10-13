import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { runTrainingDatasetExportCli } from "./export-training-dataset.js";
import { runDatasetDatabaseProvisioningCli } from "./provision-database-login.js";
import { runTrainingDatasetVerifyCli } from "./verify-training-dataset.js";

// The runbook's commands must be exactly the forms the scripts print as
// usage, and each must get past the script's own argument parser, so a
// renamed flag or script breaks this test instead of an operator's release.

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const runbook = readFileSync(
  path.join(
    repositoryRoot,
    ".agents/skills/operating-runbooks/references/training-dataset-export.md",
  ),
  "utf8",
);
const packageScripts = (
  JSON.parse(
    readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
  ) as { scripts: Record<string, string> }
).scripts;

type Cli = (
  arguments_: readonly string[],
  stderr: (message: string) => void,
) => Promise<number>;

function unreachable(): never {
  throw new Error("The runbook check reached a dependency.");
}

const clis: Readonly<Record<string, Cli>> = {
  "scripts/dataset/export-training-dataset.ts": (arguments_, stderr) =>
    runTrainingDatasetExportCli(arguments_, {
      codeSha: unreachable,
      connectLocal: unreachable,
      connectProduction: unreachable,
      loadProductionConfig: unreachable,
      now: unreachable,
      readClassification: unreachable,
      signOff: null,
      stderr,
      stdout: unreachable,
    }),
  "scripts/dataset/provision-database-login.ts": (arguments_, stderr) =>
    runDatasetDatabaseProvisioningCli(arguments_, {
      loadConfig: unreachable,
      provision: unreachable,
      revoke: unreachable,
      stderr,
      stdout: unreachable,
    }),
  "scripts/dataset/verify-training-dataset.ts": (arguments_, stderr) =>
    runTrainingDatasetVerifyCli(arguments_, {
      connectProduction: unreachable,
      loadProductionConfig: unreachable,
      stderr,
      stdout: unreachable,
    }),
};

function cliFor(command: string): Cli {
  const script = /^pnpm (dataset:[a-z:]+) /u.exec(command)?.[1];
  const target = /^tsx (scripts\/dataset\/[a-z-]+\.ts)$/u.exec(
    packageScripts[script ?? ""] ?? "",
  )?.[1];
  const cli = clis[target ?? ""];
  assert.ok(cli, `${command} names no dataset script`);
  return cli;
}

async function usageOf(cli: Cli): Promise<string> {
  const errors: string[] = [];
  assert.equal(await cli([], (message) => errors.push(message)), 2);
  assert.equal(errors.length, 1);
  return errors[0] ?? "";
}

/** `a [--b]` documents both `a` and `a --b`. */
function usageForms(usage: string): string[] {
  return usage.split("\n").flatMap((line) => {
    const form = line.replace(/^(?:Usage:)?\s+/u, "").trim();
    const optional = /^(.*) \[(--[a-z-]+)\]$/u.exec(form);
    return optional
      ? [optional[1] ?? "", `${optional[1] ?? ""} ${optional[2] ?? ""}`]
      : [form];
  });
}

const runbookCommands = [...runbook.matchAll(/`(pnpm dataset:[^`]+)`/gu)].map(
  (match) => match[1] ?? "",
);

const scratch = mkdtempSync(path.join(tmpdir(), "provena-dataset-runbook-"));
after(() => rmSync(scratch, { force: true, recursive: true }));
// Never created, so no command reaches past its first precondition.
const absentRoot = path.join(scratch, "absent");
const placeholderValues: Readonly<Record<string, string>> = {
  "<RFC3339 instant>": "2026-10-12T00:00:00Z",
  "<absolute bundle directory>": path.join(absentRoot, "dry-run"),
  "<absolute directory>": absentRoot,
  "<member uuid>": "00000000-0000-4000-8000-000000000001",
  "<project ref>": "abcdefghijklmnopqrst",
};

test("documents every usage form of the dataset scripts and nothing else", async () => {
  const documented = new Set<string>();
  for (const cli of new Set(Object.values(clis))) {
    for (const form of usageForms(await usageOf(cli))) documented.add(form);
  }
  assert.equal(documented.size, 6);
  assert.deepEqual(
    [...new Set(runbookCommands)].sort(),
    [...documented].sort(),
  );
});

test("each runbook command gets past its script's argument parser", async () => {
  for (const command of new Set(runbookCommands)) {
    const concrete = command.replace(
      /<[^>]+>/gu,
      (placeholder) =>
        placeholderValues[placeholder] ??
        assert.fail(`${placeholder} has no sample value`),
    );
    const errors: string[] = [];
    const exitCode = await cliFor(command)(
      concrete.split(" ").slice(2),
      (message) => errors.push(message),
    );
    assert.equal(exitCode, 1, command);
    assert.equal(errors.length, 1);
    assert.ok(!errors[0]?.startsWith("Usage:"), command);
  }
});

test("names only package scripts that exist", () => {
  const scripts = [...runbook.matchAll(/`pnpm ([a-z][a-z:-]*)/gu)].map(
    (match) => match[1] ?? "",
  );
  assert.ok(scripts.length > 0);
  for (const script of scripts) {
    assert.ok(script in packageScripts, `pnpm ${script} is not a script`);
  }
});
