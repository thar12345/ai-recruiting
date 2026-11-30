import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("./fetch-inngest-functions.sh", import.meta.url),
);

function fixture(
  pages: readonly unknown[],
  run: (directory: string, env: NodeJS.ProcessEnv) => void,
) {
  const directory = mkdtempSync(path.join(tmpdir(), "inngest-pages-test-"));
  writeFileSync(path.join(directory, "pages.json"), JSON.stringify(pages));
  const curl = path.join(directory, "curl");
  writeFileSync(
    curl,
    `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');
const dir = process.env.INNGEST_PAGES_FIXTURE;
const args = process.argv.slice(2);
if (!args.includes('limit=100')) process.exit(23);
const file = path.join(dir, 'counter');
const index = fs.existsSync(file) ? Number(fs.readFileSync(file, 'utf8')) : 0;
fs.writeFileSync(file, String(index + 1));
const pages = JSON.parse(fs.readFileSync(path.join(dir, 'pages.json'), 'utf8'));
const page = pages[index];
if (!page || page.error) process.exit(22);
fs.writeFileSync(args[args.indexOf('--output') + 1], JSON.stringify(page));
`,
  );
  chmodSync(curl, 0o755);
  try {
    run(directory, {
      PATH: `${directory}:${path.dirname(process.execPath)}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
      INNGEST_API_KEY: "synthetic-key",
      INNGEST_PAGES_FIXTURE: directory,
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("fetches all 102 registry entries within the API's 100-row page limit", () => {
  const first = Array.from({ length: 100 }, (_, index) => ({
    id: `fn-${index}`,
  }));
  fixture(
    [
      { data: first, page: { limit: 100, hasMore: true, cursor: "next-page" } },
      { data: [{ id: "fn-100" }, { id: "fn-101" }], page: { limit: 100 } },
    ],
    (directory, env) => {
      const output = path.join(directory, "combined.json");
      assert.equal(
        execFileSync("bash", [script, output], { env, encoding: "utf8" }),
        "200",
      );
      assert.equal(JSON.parse(readFileSync(output, "utf8")).data.length, 102);
      assert.equal(readFileSync(path.join(directory, "counter"), "utf8"), "2");
    },
  );
});

test("preserves one-page and empty registries with explicit or omitted false", () => {
  for (const page of [
    { data: [{ id: "fn-1" }], page: { limit: 100, hasMore: false } },
    { page: { limit: 100 } },
  ]) {
    fixture([page], (directory, env) => {
      const output = path.join(directory, "combined.json");
      assert.equal(
        execFileSync("bash", [script, output], { env, encoding: "utf8" }),
        "200",
      );
      assert.ok(Array.isArray(JSON.parse(readFileSync(output, "utf8")).data));
    });
  }
});

test("refuses partial, malformed, repeated-cursor and duplicate registries", () => {
  for (const pages of [
    [
      {
        data: [{ id: "fn-1" }],
        page: { limit: 100, hasMore: true, cursor: "next" },
      },
      { error: true },
    ],
    [{ data: [{ id: "fn-1" }] }],
    [{ data: [{ id: "fn-1" }], page: { limit: 100, hasMore: true } }],
    [{ data: [{ id: "fn-1" }, { id: "fn-1" }], page: { limit: 100 } }],
    [
      { data: [], page: { limit: 100, hasMore: true, cursor: "same" } },
      { data: [], page: { limit: 100, hasMore: true, cursor: "same" } },
    ],
  ]) {
    fixture(pages, (directory, env) => {
      const output = path.join(directory, "combined.json");
      writeFileSync(output, "previous-valid-output");
      assert.notEqual(spawnSync("bash", [script, output], { env }).status, 0);
      assert.equal(readFileSync(output, "utf8"), "previous-valid-output");
    });
  }
});
