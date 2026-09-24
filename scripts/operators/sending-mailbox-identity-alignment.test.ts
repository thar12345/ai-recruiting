import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

test("local mailbox identity alignment fences one exact PATCH and preserves uncertain retries", () => {
  const result = spawnSync(
    process.execPath,
    [
      "--conditions=react-server",
      "--import",
      "tsx",
      fileURLToPath(
        new URL(
          "./sending-mailbox-identity-alignment-cases.ts",
          import.meta.url,
        ),
      ),
    ],
    {
      cwd: fileURLToPath(new URL("../../", import.meta.url)),
      env: { NODE_OPTIONS: "" },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout, "");
});
