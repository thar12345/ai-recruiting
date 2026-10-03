import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { findMarkerInClientChunks } from "./verify-web-client-bundle.js";

const marker = "provena:first-name-gender-data:v1";

function withTree(
  files: Readonly<Record<string, string>>,
  run: (directory: string) => void,
) {
  const directory = mkdtempSync(join(tmpdir(), "client-bundle-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(directory, name);
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, content);
    }
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("a tree of clean scripts is clean and counts every script", () => {
  withTree(
    { "a.js": "console.log(1)", "chunks/nested/b.js": "console.log(2)" },
    (directory) => {
      assert.deepEqual(findMarkerInClientChunks(directory, marker), {
        outcome: "clean",
        scannedFileCount: 2,
      });
    },
  );
});

test("the marker in a nested script is found and named", () => {
  withTree(
    { "a.js": "x", "chunks/nested/b.js": `var t="${marker} mary"` },
    (directory) => {
      assert.deepEqual(findMarkerInClientChunks(directory, marker), {
        outcome: "marker_found",
        files: [join(directory, "chunks/nested/b.js")],
      });
    },
  );
});

test("a missing directory is a missing build", () => {
  assert.deepEqual(
    findMarkerInClientChunks(join(tmpdir(), "client-bundle-absent"), marker),
    { outcome: "missing_build" },
  );
});

test("a directory without any script is a missing build", () => {
  withTree({ "style.css": "body{}" }, (directory) => {
    assert.deepEqual(findMarkerInClientChunks(directory, marker), {
      outcome: "missing_build",
    });
  });
});

test("source maps and stylesheets holding the marker are ignored", () => {
  withTree(
    { "a.js": "x", "a.js.map": marker, "style.css": `/* ${marker} */` },
    (directory) => {
      assert.deepEqual(findMarkerInClientChunks(directory, marker), {
        outcome: "clean",
        scannedFileCount: 1,
      });
    },
  );
});
