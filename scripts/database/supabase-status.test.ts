import assert from "node:assert/strict";
import test from "node:test";

import { formatSafeStatus, runSafeStatus } from "./supabase-status.js";
import { repositoryRoot, supabaseCliEntrypoint } from "./supabase-cli.js";

test("prints only reviewed local endpoints", () => {
  const output = formatSafeStatus(
    JSON.stringify({
      ANON_KEY: "hidden-anon-key",
      API_URL: "http://127.0.0.1:54321",
      DB_URL: "postgresql://postgres:hidden-password@127.0.0.1:54322/postgres",
      INBUCKET_URL: "http://127.0.0.1:54324",
      SERVICE_ROLE_KEY: "hidden-service-role-key",
      STUDIO_URL: "http://127.0.0.1:54323",
    }),
  );

  assert.match(output, /API: http:\/\/127\.0\.0\.1:54321/u);
  assert.match(output, /Local mail: http:\/\/127\.0\.0\.1:54324/u);
  assert.match(output, /PostgreSQL: 127\.0\.0\.1:54322/u);
  assert.doesNotMatch(output, /hidden-(?:anon|password|service)/u);
  assert.doesNotMatch(output, /postgresql:\/\//u);
});

test("rejects credentialed and non-local endpoints", () => {
  assert.throws(() =>
    formatSafeStatus(
      JSON.stringify({ API_URL: "http://user:password@127.0.0.1:54321" }),
    ),
  );
  assert.throws(() =>
    formatSafeStatus(JSON.stringify({ API_URL: "https://example.com" })),
  );
  assert.throws(() =>
    formatSafeStatus(
      JSON.stringify({ API_URL: "http://127.0.0.1:54321?token=secret" }),
    ),
  );
  assert.throws(() =>
    formatSafeStatus(
      JSON.stringify({ API_URL: "http://127.0.0.1:54321#secret" }),
    ),
  );
});

test("runs the pinned CLI and keeps its raw output captured", () => {
  const calls: unknown[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const statusPayload = JSON.stringify({
    API_URL: "http://127.0.0.1:54321",
  });

  const exitCode = runSafeStatus({
    nodeExecutable: "/runtime/node",
    spawn: (command, arguments_, options) => {
      calls.push({ arguments_, command, options });
      return { signal: null, status: 0, stdout: statusPayload };
    },
    stderr: (message) => stderr.push(message),
    stdout: (message) => stdout.push(message),
  });

  assert.equal(exitCode, 0);
  assert.deepEqual(stderr, []);
  assert.equal(stdout.length, 1);
  assert.deepEqual(calls, [
    {
      arguments_: [supabaseCliEntrypoint, "status", "--output", "json"],
      command: "/runtime/node",
      options: {
        cwd: repositoryRoot,
        encoding: "utf8",
        shell: false,
      },
    },
  ]);
});

test("reports a stopped stack without forwarding CLI output", () => {
  const stdout: string[] = [];
  const stderr: string[] = [];

  const exitCode = runSafeStatus({
    nodeExecutable: "/runtime/node",
    spawn: () => ({
      signal: null,
      status: 1,
      stdout: "SERVICE_ROLE_KEY=do-not-forward",
    }),
    stderr: (message) => stderr.push(message),
    stdout: (message) => stdout.push(message),
  });

  assert.equal(exitCode, 1);
  assert.deepEqual(stdout, []);
  assert.deepEqual(stderr, ["The local Supabase stack is not running."]);
});
