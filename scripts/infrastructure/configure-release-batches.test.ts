import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("./configure-release-batches.sh", import.meta.url),
);
function run(mode: string, scenario = "normal") {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-release-config-"));
  try {
    const gh = path.join(directory, "gh");
    writeFileSync(
      gh,
      `#!/usr/bin/python3
import sys, os, json
args = sys.argv[1:]
with open(os.environ['CALLS'], 'a') as f: f.write(json.dumps(args)+'\\n')
scenario = os.environ['SCENARIO']
if args[:2] == ['repo','view']: print('provena-eng/provena-os')
elif args[0] == 'api':
 p = next((x for x in args if x.startswith('repos/')), '')
 if 'actions/variables' in p: print('1' if scenario == 'enabled' else '')
 elif 'contents/' in p: print('different' if scenario == 'mismatch' else 'same')
 elif 'actions/workflows/' in p: print('false' if scenario == 'pending' else 'true')
 elif 'deployment-branch-policies' in p:
  if '--method' in args: sys.exit(0)
  names = ['main'] if '/staging/' in p else ['production-release']
  if scenario == 'unsafe': names.append('*')
  print(json.dumps({'total_count':len(names),'branch_policies':[{'name': n, 'type':'branch','id':i+1} for i,n in enumerate(names)]}))
 elif '/environments/' in p: print('true')
 else: sys.exit(4)
elif args[0] in ['variable','workflow']: pass
else: sys.exit(5)
`,
    );
    const git = path.join(directory, "git");
    writeFileSync(git, "#!/bin/sh\nprintf 'same\\n'\n");
    const node = path.join(directory, "node");
    writeFileSync(node, "#!/bin/sh\nexit 0\n");
    for (const executable of [gh, git, node]) chmodSync(executable, 0o755);
    const calls = path.join(directory, "calls");
    const result = spawnSync("/bin/bash", [script, mode], {
      encoding: "utf8",
      env: {
        PATH: `${directory}:/usr/bin:/bin`,
        CALLS: calls,
        SCENARIO: scenario,
      },
    });
    const records: string[][] = readFileSync(calls, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    return { status: result.status, records };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
function mutations(records: string[][]) {
  return records.filter(
    (args) =>
      args.includes("POST") ||
      args.includes("DELETE") ||
      args[0] === "variable" ||
      args[0] === "workflow",
  );
}

test("preparation adds candidate policies while preserving legacy access and leaving automation off", () => {
  const result = run("prepare");
  assert.equal(result.status, 0);
  assert.equal(mutations(result.records).length, 2);
  assert.ok(mutations(result.records).every((args) => args.includes("POST")));
});
test("activation verifies reviewed main blobs and idle deployments before enabling and dispatching", () => {
  const result = run("activate");
  assert.equal(result.status, 0);
  assert.equal(
    result.records.filter((args) =>
      args.some((arg) => arg.includes("contents/")),
    ).length,
    8,
  );
  const changes = mutations(result.records);
  assert.equal(changes.filter((args) => args.includes("DELETE")).length, 1);
  assert.deepEqual(changes.at(-2)?.slice(0, 3), [
    "variable",
    "set",
    "RELEASE_BATCHES_ENABLED",
  ]);
  assert.deepEqual(changes.at(-1)?.slice(0, 3), [
    "workflow",
    "run",
    "release-batches.yml",
  ]);
});
test("different main code, pending deployments, unsafe policies and enabled automation prevent activation", () => {
  for (const scenario of ["mismatch", "pending", "unsafe", "enabled"]) {
    const result = run("activate", scenario);
    assert.notEqual(result.status, 0, scenario);
    assert.equal(mutations(result.records).length, 0, scenario);
  }
});
