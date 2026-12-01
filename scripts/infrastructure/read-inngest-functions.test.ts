import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const reader = fileURLToPath(
  new URL("./read-inngest-functions.sh", import.meta.url),
);
const apiKey = "synthetic-key-must-not-be-printed";

const curlStub = [
  "#!" + process.execPath,
  'const fs = require("node:fs");',
  "const args = process.argv.slice(2);",
  'const url = new URL(args.find((arg) => arg.startsWith("https://")));',
  'const authorization = args[args.indexOf("--header") + 1];',
  'fs.appendFileSync(process.env.TEST_REQUESTS, JSON.stringify({ path: url.pathname, limit: url.searchParams.get("limit"), cursor: url.searchParams.get("cursor"), search: url.search, authorization }) + "\\n");',
  'const pages = JSON.parse(fs.readFileSync(process.env.TEST_PAGES, "utf8"));',
  'const body = pages[url.searchParams.get("cursor") ?? ""];',
  "if (body === undefined) process.exit(90);",
  'fs.writeFileSync(args[args.indexOf("--output") + 1], JSON.stringify(body));',
  'process.stdout.write(String(body.httpStatus ?? process.env.TEST_STATUS ?? "200"));',
].join("\n");

function listed(index: number) {
  return {
    id: `function-${String(index).padStart(3, "0")}-v1`,
    slug: `function-${String(index).padStart(3, "0")}-v1`,
    app: { id: "provena-workflows" },
    triggers: [{ type: "EVENT", value: "synthetic.event" }],
  };
}

function pagesOf(
  total: number,
  size: number,
  cursors: readonly string[] = [],
): Record<string, unknown> {
  const pages: Record<string, unknown> = {};
  const count = Math.ceil(total / size);
  for (let page = 0; page < count; page += 1) {
    const last = page === count - 1;
    pages[page === 0 ? "" : cursors[page - 1]!] = {
      data: Array.from(
        { length: Math.min(size, total - page * size) },
        (_, offset) => listed(page * size + offset),
      ),
      page: {
        cursor: last ? null : cursors[page],
        hasMore: !last,
        limit: size,
      },
    };
  }
  return pages;
}

function fixture(pages: Record<string, unknown>, status = "200") {
  const directory = mkdtempSync(path.join(tmpdir(), "provena-inngest-read-"));
  const pagesFile = path.join(directory, "pages.json");
  const requestsFile = path.join(directory, "requests.txt");
  const output = path.join(directory, "functions.json");
  writeFileSync(path.join(directory, "curl"), curlStub, { mode: 0o700 });
  writeFileSync(path.join(directory, "sleep"), "#!/bin/sh\nexit 0\n", {
    mode: 0o700,
  });
  writeFileSync(pagesFile, JSON.stringify(pages));
  writeFileSync(requestsFile, "");
  return {
    output,
    workDirectories: () =>
      readdirSync(directory).filter((name) =>
        name.startsWith("functions.json.work."),
      ),
    run: (app = "provena-workflows", key: string | null = apiKey) =>
      spawnSync("bash", [reader, app, output], {
        env: {
          PATH:
            directory +
            path.delimiter +
            path.dirname(process.execPath) +
            path.delimiter +
            "/usr/bin:/bin",
          TEST_PAGES: pagesFile,
          TEST_REQUESTS: requestsFile,
          TEST_STATUS: status,
          ...(key === null ? {} : { INNGEST_API_KEY: key }),
        },
        encoding: "utf8",
        timeout: 30_000,
      }),
    requests: () =>
      readFileSync(requestsFile, "utf8")
        .trim()
        .split("\n")
        .filter((line) => line !== "")
        .map(
          (line) =>
            JSON.parse(line) as {
              path: string;
              limit: string | null;
              cursor: string | null;
              search: string;
              authorization: string;
            },
        ),
    merged: () =>
      JSON.parse(readFileSync(output, "utf8")) as {
        data: { id: string }[];
        page: { hasMore: boolean };
      },
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

function assertFailsClosed(
  pages: Record<string, unknown>,
  expected: RegExp,
  status = "200",
) {
  const run = fixture(pages, status);
  try {
    const result = run.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, expected);
    assert.equal(existsSync(run.output), false, "no partial registry is left");
    assert.deepEqual(run.workDirectories(), []);
    assert.equal(result.stdout.includes(apiKey), false);
    assert.equal(result.stderr.includes(apiKey), false);
  } finally {
    run.cleanup();
  }
}

test("a registry that fits one page is read with the documented maximum page size", () => {
  const run = fixture(pagesOf(100, 100));
  try {
    const result = run.run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(run.requests(), [
      {
        path: "/v2/apps/provena-workflows/functions",
        limit: "100",
        cursor: null,
        search: "?limit=100",
        authorization: `Authorization: Bearer ${apiKey}`,
      },
    ]);
    assert.equal(run.merged().data.length, 100);
    assert.deepEqual(run.merged().page, { hasMore: false });
  } finally {
    run.cleanup();
  }
});

test("104 functions are read across two pages and merged in order", () => {
  const run = fixture(pagesOf(104, 100, ["next-page-token"]));
  try {
    const result = run.run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(
      run.requests().map(({ limit, cursor }) => [limit, cursor]),
      [
        ["100", null],
        ["100", "next-page-token"],
      ],
    );
    const merged = run.merged();
    assert.equal(merged.data.length, 104);
    assert.deepEqual(
      merged.data.map(({ id }) => id),
      Array.from({ length: 104 }, (_, index) => listed(index).id),
    );
    assert.equal(merged.page.hasMore, false);
    assert.equal(existsSync(`${run.output}.page`), false);
  } finally {
    run.cleanup();
  }
});

test("200 functions are read across pages and an opaque cursor is URL-encoded", () => {
  const cursor = "a/b+c==&d e";
  const run = fixture(pagesOf(200, 100, [cursor]));
  try {
    const result = run.run();
    assert.equal(result.status, 0, result.stderr);
    const requests = run.requests();
    assert.equal(requests.length, 2);
    assert.equal(requests[1]!.cursor, cursor);
    assert.equal(
      requests[1]!.search,
      "?limit=100&cursor=a%2Fb%2Bc%3D%3D%26d%20e",
    );
    assert.equal(run.merged().data.length, 200);
  } finally {
    run.cleanup();
  }
});

test("a response that omits the page object is a complete registry", () => {
  const run = fixture({ "": { data: [listed(0), listed(1)] } });
  try {
    assert.equal(run.run().status, 0);
    assert.equal(run.merged().data.length, 2);
  } finally {
    run.cleanup();
  }
});

test("a malformed or unsafe page fails closed and leaves no registry file", () => {
  assertFailsClosed({ "": { data: "not-an-array" } }, /malformed page 1/u);
  assertFailsClosed({ "": { page: { hasMore: false } } }, /malformed page 1/u);
  assertFailsClosed(
    { "": { data: [listed(0)], page: { hasMore: "true", cursor: "x" } } },
    /malformed page 1/u,
  );
  assertFailsClosed(
    { "": { data: [listed(0)], page: { hasMore: true } } },
    /malformed page 1/u,
  );
  assertFailsClosed(
    { "": { data: [listed(0)], page: { hasMore: true, cursor: "" } } },
    /malformed page 1/u,
  );
  assertFailsClosed(
    {
      "": { data: [listed(0)], page: { hasMore: true, cursor: "x" } },
      x: { data: [listed(1)], page: { hasMore: "yes", cursor: "y" } },
    },
    /malformed page 2/u,
  );
});

test("a cursor that repeats, or pages without end, fail closed", () => {
  assertFailsClosed(
    {
      "": { data: [listed(0)], page: { hasMore: true, cursor: "x" } },
      x: { data: [listed(1)], page: { hasMore: true, cursor: "x" } },
    },
    /repeated cursor/u,
  );
  const endless: Record<string, unknown> = {
    "": { data: [listed(0)], page: { hasMore: true, cursor: "c1" } },
  };
  for (let page = 1; page <= 25; page += 1) {
    endless[`c${page}`] = {
      data: [listed(page)],
      page: { hasMore: true, cursor: `c${page + 1}` },
    };
  }
  assertFailsClosed(endless, /more than 20 pages/u);
});

test("a function listed twice or without an id fails closed", () => {
  assertFailsClosed(
    {
      "": { data: [listed(0)], page: { hasMore: true, cursor: "x" } },
      x: { data: [listed(0)], page: { hasMore: false } },
    },
    /listed twice or has no id/u,
  );
  assertFailsClosed(
    { "": { data: [{ slug: "no-id" }], page: { hasMore: false } } },
    /listed twice or has no id/u,
  );
});

test("an HTTP error reports its status and error codes but never the credential", () => {
  assertFailsClosed(
    { "": { errors: [{ code: "forbidden", message: "denied" }] } },
    /HTTP 403\.\nforbidden: denied/u,
    "403",
  );
});

test("a second-page HTTP error leaves no registry file", () => {
  const run = fixture({
    "": { data: [listed(0)], page: { hasMore: true, cursor: "next" } },
    next: { httpStatus: 403, errors: [{ code: "forbidden" }] },
  });
  try {
    const result = run.run();
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /HTTP 403/u);
    assert.equal(run.requests().length, 2);
    assert.equal(existsSync(run.output), false);
    assert.deepEqual(run.workDirectories(), []);
  } finally {
    run.cleanup();
  }
});

test("merges page data that exceeds the maximum process argument size", () => {
  const entries = Array.from({ length: 102 }, (_, index) => ({
    ...listed(index),
    description: "x".repeat(12_000),
  }));
  const run = fixture({
    "": {
      data: entries.slice(0, 100),
      page: { hasMore: true, cursor: "next" },
    },
    next: { data: entries.slice(100), page: { hasMore: false } },
  });
  try {
    const result = run.run();
    assert.equal(result.status, 0, result.stderr);
    assert.equal(run.merged().page.hasMore, false);
    assert.deepEqual(run.workDirectories(), []);
    assert.deepEqual(
      run.merged().data.map(({ id }) => id),
      entries.map(({ id }) => id),
    );
  } finally {
    run.cleanup();
  }
});

test("a missing credential or an invalid app id is refused before any request", () => {
  const run = fixture(pagesOf(1, 100));
  try {
    assert.notEqual(run.run("provena-workflows", "").status, 0);
    assert.notEqual(run.run("provena-workflows", null).status, 0);
    assert.notEqual(run.run("../other?x=1").status, 0);
    assert.deepEqual(run.requests(), []);
  } finally {
    run.cleanup();
  }
});

test("the reader is part of the reviewed release code compared with main", () => {
  const configuration = readFileSync(
    new URL("./configure-release-batches.sh", import.meta.url),
    "utf8",
  );
  assert.match(
    configuration,
    /scripts\/infrastructure\/read-inngest-functions\.sh;/u,
  );
});

test("every registry read in the release code pages through the reader", () => {
  const expectedReads = new Map([
    ["../../.github/workflows/deploy-production.yml", 4],
    ["../../.github/workflows/deploy-staging.yml", 1],
    ["./observe-release-health.sh", 1],
  ]);
  for (const [file, reads] of expectedReads) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.equal(
      source.match(/read-inngest-functions\.sh provena-workflows /gu)?.length,
      reads,
      file,
    );
    assert.doesNotMatch(
      source,
      /api\.inngest\.com\/v2\/apps\/[^"\s]*\/functions\?/u,
    );
  }
});
