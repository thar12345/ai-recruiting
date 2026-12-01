import assert from "node:assert/strict";
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";

const lockfile = readFileSync(
  new URL("../../pnpm-lock.yaml", import.meta.url),
  "utf8",
);

function lockedVersions(name: string, source = lockfile): readonly string[] {
  const matches = source.matchAll(
    new RegExp(`^  ['"]?${name}@([^:'"]+)['"]?:$`, "gm"),
  );
  const versions = [
    ...new Set([...matches].map((match) => match[1]!.split("(")[0]!)),
  ];
  assert.ok(versions.length > 0, `Expected installed ${name} versions`);
  for (const version of versions) assert.match(version, /^\d+\.\d+\.\d+$/);
  return versions;
}

function atLeast(version: string, floor: readonly [number, number, number]) {
  const parts = version.split(".").map(Number);
  for (let index = 0; index < floor.length; index += 1) {
    if (parts[index]! !== floor[index]!) return parts[index]! > floor[index]!;
  }
  return true;
}

test("the audit guard rejects unreviewed prereleases instead of omitting them", () => {
  assert.throws(() =>
    lockedVersions(
      "minimatch",
      "  minimatch@3.1.5:\n  minimatch@10.3.0-beta.1:\n",
    ),
  );
  assert.deepEqual(
    lockedVersions(
      "minimatch",
      "  'minimatch@11.0.1':\n  minimatch@11.0.1(peer@1.0.0):\n",
    ),
    ["11.0.1"],
  );
});

test("the minimatch advisory exception cannot hide an affected modern version", () => {
  for (const version of lockedVersions("minimatch")) {
    assert.ok(version === "3.1.5" || atLeast(version, [11, 0, 9]), version);
  }
});

test("glob versions with AbortSignal support include the cancellation fix", () => {
  for (const version of lockedVersions("glob")) {
    assert.ok(
      Number(version.split(".")[0]) < 9 || atLeast(version, [14, 0, 2]),
      version,
    );
  }
});

test("Terser includes the input source map content disclosure fix", () => {
  for (const version of lockedVersions("terser")) {
    assert.ok(atLeast(version, [5, 51, 3]), version);
  }
});

test("the pinned legacy matcher retains its callable API and lacks the affected optimizer", () => {
  const eslintDirectory = realpathSync(
    new URL("../../node_modules/eslint", import.meta.url),
  );
  const matcherDirectory = join(dirname(eslintDirectory), "minimatch");
  const metadata: unknown = JSON.parse(
    readFileSync(join(matcherDirectory, "package.json"), "utf8"),
  );
  assert.ok(
    typeof metadata === "object" && metadata !== null && "version" in metadata,
  );
  assert.equal(metadata.version, "3.1.5");
  const source = readFileSync(join(matcherDirectory, "minimatch.js"), "utf8");
  assert.doesNotMatch(source, /firstPhasePreProcess|optimizationLevel/);
  assert.match(source, /module\.exports\s*=\s*minimatch/);
});
