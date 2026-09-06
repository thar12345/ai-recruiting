import assert from "node:assert/strict";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  normalizeOpenAiCredential,
  renderWorkflowsAiConfiguration,
  runLocalAiConfigCli,
  writeLocalAiCredential,
  type LocalAiConfigFileOperations,
  type LocalAiConfigWriteOptions,
} from "./ai-config.js";

const credential = "sk-test-only_0123456789abcdefghijklmnop";

async function workspace(): Promise<{
  readonly directory: string;
  readonly file: string;
}> {
  const directory = await mkdtemp(
    path.join(await realpath(tmpdir()), "provena-ai-config-"),
  );
  const workflows = path.join(directory, "apps", "workflows");
  await mkdir(workflows, { recursive: true });
  const file = path.join(workflows, ".env.local");
  await writeFile(
    file,
    "# private local config\nOTHER=value\nOPENAI_API_KEY=old # keep\n",
    { mode: 0o600 },
  );
  return { directory, file };
}

function operations(
  overrides: Partial<LocalAiConfigFileOperations> = {},
): LocalAiConfigFileOperations {
  return {
    inspect: lstat,
    open,
    realpath,
    rename,
    temporarySuffix: () => "synthetic",
    unlink,
    ...overrides,
  };
}

function options(
  file: string,
  overrides: Partial<LocalAiConfigFileOperations> = {},
): LocalAiConfigWriteOptions {
  return {
    configurationPath: file,
    expectedDirectory: path.dirname(file),
    operations: operations(overrides),
  };
}

test("updates only the workflows credential assignment and preserves comments", () => {
  const source =
    "# before\nOTHER=value\nexport OPENAI_API_KEY=old # keep this\nA4_STRATEGY_AGENT_AI_ENABLED=\n";
  assert.equal(
    renderWorkflowsAiConfiguration(source, credential),
    `# before\nOTHER=value\nexport OPENAI_API_KEY=${credential} # keep this\nA4_STRATEGY_AGENT_AI_ENABLED=\n`,
  );
  assert.equal(
    renderWorkflowsAiConfiguration("OTHER=value", credential),
    `OTHER=value\nOPENAI_API_KEY=${credential}\n`,
  );
});

test("rejects invalid credentials and ambiguous assignments", () => {
  for (const value of [
    "",
    " sk-short",
    "sk-has space",
    "sk-has#comment",
    null,
  ]) {
    assert.throws(() => normalizeOpenAiCredential(value));
  }
  assert.throws(() =>
    renderWorkflowsAiConfiguration(
      "OPENAI_API_KEY=one\nOPENAI_API_KEY=two\n",
      credential,
    ),
  );
});

test("atomically replaces a private regular workflows file", async () => {
  const fixture = await workspace();
  try {
    await writeLocalAiCredential(credential, options(fixture.file));
    const contents = await readFile(fixture.file, "utf8");
    assert(contents.includes(`OPENAI_API_KEY=${credential} # keep`));
    assert(contents.includes("OTHER=value"));
    assert.equal((await lstat(fixture.file)).mode & 0o7777, 0o600);
    assert.deepEqual(await readdir(path.dirname(fixture.file)), [".env.local"]);
  } finally {
    await rm(fixture.directory, { force: true, recursive: true });
  }
});

test("rejects wrong directories, symlinks, and unsafe or denied files without changes", async () => {
  const fixture = await workspace();
  const original = await readFile(fixture.file, "utf8");
  try {
    await assert.rejects(
      writeLocalAiCredential(credential, {
        ...options(fixture.file),
        expectedDirectory: fixture.directory,
      }),
    );
    await chmod(fixture.file, 0o644);
    await assert.rejects(
      writeLocalAiCredential(credential, options(fixture.file)),
    );
    assert.equal(await readFile(fixture.file, "utf8"), original);

    await chmod(fixture.file, 0o600);
    await assert.rejects(
      writeLocalAiCredential(
        credential,
        options(fixture.file, {
          open: async () => {
            throw Object.assign(new Error("synthetic permission denied"), {
              code: "EACCES",
            });
          },
        }),
      ),
    );
    assert.equal(await readFile(fixture.file, "utf8"), original);

    await unlink(fixture.file);
    const target = path.join(fixture.directory, "target.env");
    await writeFile(target, original, { mode: 0o600 });
    await symlink(target, fixture.file);
    await assert.rejects(
      writeLocalAiCredential(credential, options(fixture.file)),
    );
    assert.equal(await readFile(target, "utf8"), original);
  } finally {
    await rm(fixture.directory, { force: true, recursive: true });
  }
});

test("an interrupted replacement cleans its temporary file and keeps the original", async () => {
  const fixture = await workspace();
  const original = await readFile(fixture.file, "utf8");
  try {
    await assert.rejects(
      writeLocalAiCredential(
        credential,
        options(fixture.file, {
          rename: async () => {
            throw new Error("synthetic interruption with private detail");
          },
        }),
      ),
    );
    assert.equal(await readFile(fixture.file, "utf8"), original);
    assert.deepEqual(await readdir(path.dirname(fixture.file)), [".env.local"]);
  } finally {
    await rm(fixture.directory, { force: true, recursive: true });
  }
});

test("the CLI accepts no secret-bearing arguments and emits only fixed messages", async () => {
  const output: string[] = [];
  let reads = 0;
  let writes = 0;
  const dependencies = {
    readCredential: async () => {
      reads += 1;
      return credential;
    },
    stderr: (message: string) => output.push(message),
    stdout: (message: string) => output.push(message),
    writeCredential: async () => {
      writes += 1;
    },
  };
  assert.equal(await runLocalAiConfigCli([credential], dependencies), 2);
  assert.equal(reads, 0);
  assert.equal(writes, 0);
  assert.equal(await runLocalAiConfigCli([], dependencies), 0);
  assert.equal(reads, 1);
  assert.equal(writes, 1);
  assert.equal(output.join(" ").includes(credential), false);

  dependencies.writeCredential = async () => {
    throw new Error(`private ${credential}`);
  };
  assert.equal(await runLocalAiConfigCli([], dependencies), 1);
  assert.equal(output.join(" ").includes(credential), false);
});
