import assert from "node:assert/strict";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readA5WorkflowsCredential } from "./a5-crustdata-probe-configuration.ts";

const absent = Object.freeze({ selected: false, config: {} });
const failure = /Workflows canary configuration unavailable/u;

async function fixture(run: (root: string, file: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "provena-a5-credential-test-"));
  try {
    await run(root, join(root, ".env.local"));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("selected process key or explicit empty key never reads a fallback file", async () => {
  assert.deepEqual(
    await readA5WorkflowsCredential(
      { selected: true, config: { apiKey: "synthetic-selected" } },
      "/does-not-exist",
      undefined,
    ),
    { apiKey: "synthetic-selected" },
  );
  assert.deepEqual(
    await readA5WorkflowsCredential(
      { selected: true, config: {} },
      "/does-not-exist",
      undefined,
    ),
    {},
  );
});

test("reads only the named literal key from a private workflows file", async () => {
  await fixture(async (_root, file) => {
    await writeFile(
      file,
      'UNRELATED_SECRET=private-unrelated\nexport CRUSTDATA_API_KEY="synthetic-key"\n',
      { mode: 0o600 },
    );
    const value = await readA5WorkflowsCredential(absent, file, undefined);
    assert.deepEqual(value, { apiKey: "synthetic-key" });
    assert.equal(JSON.stringify(value).includes("private-unrelated"), false);
  });
});

test("missing file or absent key remains unavailable", async () => {
  await fixture(async (_root, file) => {
    assert.deepEqual(
      await readA5WorkflowsCredential(absent, file, undefined),
      {},
    );
    await writeFile(file, "ANOTHER_KEY=synthetic\n", { mode: 0o600 });
    assert.deepEqual(
      await readA5WorkflowsCredential(absent, file, undefined),
      {},
    );
  });
});

for (const source of [
  "CRUSTDATA_API_KEY=\n",
  "CRUSTDATA_API_KEY=$OTHER\n",
  "CRUSTDATA_API_KEY=`synthetic`\n",
  'CRUSTDATA_API_KEY="two words"\n',
  "CRUSTDATA_API_KEY=one\nexport CRUSTDATA_API_KEY=two\n",
])
  test("refuses indirect, empty or duplicate credential definitions without echo", async () => {
    await fixture(async (_root, file) => {
      await writeFile(file, source, { mode: 0o600 });
      await assert.rejects(
        readA5WorkflowsCredential(absent, file, undefined),
        failure,
      );
    });
  });

for (const unsafe of [
  "world-readable",
  "symlink",
  "hardlink",
  "directory",
  "oversize",
  "wrong-owner",
] as const)
  test(`refuses ${unsafe} configuration before credential use`, async () => {
    await fixture(async (root, file) => {
      if (unsafe === "directory") await mkdir(file);
      else {
        await writeFile(
          file,
          unsafe === "oversize"
            ? "x".repeat(65537)
            : "CRUSTDATA_API_KEY=synthetic\n",
          { mode: 0o600 },
        );
        if (unsafe === "world-readable") await chmod(file, 0o644);
        if (unsafe === "hardlink") await link(file, join(root, "second"));
        if (unsafe === "symlink") {
          await symlink(file, join(root, "pointer"));
          file = join(root, "pointer");
        }
      }
      await assert.rejects(
        readA5WorkflowsCredential(
          absent,
          file,
          unsafe === "wrong-owner" ? -1 : undefined,
        ),
        failure,
      );
    });
  });

test("scoring selection reads only the named OpenAI credential from the same protected file", async () => {
  await fixture(async (_root, file) => {
    await writeFile(
      file,
      "CRUSTDATA_API_KEY=private-crust-sentinel\nOPENAI_API_KEY=synthetic-openai\n",
      { mode: 0o600 },
    );
    assert.deepEqual(
      await readA5WorkflowsCredential(
        absent,
        file,
        undefined,
        "OPENAI_API_KEY",
      ),
      { apiKey: "synthetic-openai" },
    );
  });
});
test("refuses malformed UTF-8 before parsing any credential", async () => {
  await fixture(async (_root, file) => {
    await writeFile(file, Buffer.from([0xff, 0x0a]), { mode: 0o600 });
    await assert.rejects(
      readA5WorkflowsCredential(absent, file, undefined),
      failure,
    );
  });
});
