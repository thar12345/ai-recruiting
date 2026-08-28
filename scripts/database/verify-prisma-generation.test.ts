import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  lstat,
  mkdir,
  mkdtemp,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";

import {
  outputIsSafelyDisposable,
  runPrismaGeneration,
  verifyPrismaGeneration,
  type PrismaOutputContract,
} from "./verify-prisma-generation.js";

interface HarnessOptions {
  readonly disposable?: boolean;
  readonly manifests?: readonly (readonly {
    readonly digest: string;
    readonly path: string;
  }[])[];
  readonly results?: readonly {
    readonly error?: Error;
    readonly signal: NodeJS.Signals | null;
    readonly status: number | null;
  }[];
}

function harness(options: HarnessOptions = {}) {
  let clearCount = 0;
  let generateCount = 0;
  let snapshotCount = 0;
  const stderr: string[] = [];
  const stdout: string[] = [];
  const defaultManifest = [{ digest: "abc123", path: "client.ts" }] as const;

  return {
    dependencies: {
      clearOutput: async () => {
        clearCount += 1;
      },
      generate: () => {
        const result = options.results?.[generateCount];
        generateCount += 1;
        return result ?? { signal: null, status: 0 };
      },
      outputIsDisposable: async () => options.disposable ?? true,
      snapshotOutput: async () => {
        const manifest = options.manifests?.[snapshotCount];
        snapshotCount += 1;
        return manifest ?? defaultManifest;
      },
      stderr: (message: string) => stderr.push(message),
      stdout: (message: string) => stdout.push(message),
    },
    counts: () => ({ clearCount, generateCount, snapshotCount }),
    stderr,
    stdout,
  };
}

const configRelativePath = "packages/database/prisma.config.ts";
const generatedRelativeDirectory = "packages/database/src/generated/prisma";
const schemaRelativePath = "packages/database/prisma/schema.prisma";

interface FixtureOptions {
  readonly ignore?: string;
  readonly output?: string;
}

function git(repositoryRoot: string, arguments_: readonly string[]): void {
  const result = spawnSync("git", arguments_, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(
    result.status,
    0,
    `git ${arguments_.join(" ")} failed: ${result.stderr}`,
  );
}

async function outputFixture(
  context: TestContext,
  options: FixtureOptions = {},
): Promise<PrismaOutputContract> {
  const repositoryRoot = await mkdtemp(
    path.join(tmpdir(), "provena-prisma-output-"),
  );
  context.after(async () =>
    rm(repositoryRoot, { force: true, recursive: true }),
  );

  await mkdir(path.join(repositoryRoot, "packages/database/prisma"), {
    recursive: true,
  });
  await mkdir(path.join(repositoryRoot, generatedRelativeDirectory), {
    recursive: true,
  });
  await writeFile(
    path.join(repositoryRoot, ".gitignore"),
    options.ignore ?? `/${generatedRelativeDirectory}/\n`,
  );
  await writeFile(
    path.join(repositoryRoot, configRelativePath),
    'export default { schema: "prisma/schema.prisma" };\n',
  );
  await writeFile(
    path.join(repositoryRoot, schemaRelativePath),
    `generator client {
  provider = "prisma-client"
  output = "${options.output ?? "../src/generated/prisma"}"
}

datasource db {
  provider = "postgresql"
  schemas = ["app"]
}
`,
  );

  git(repositoryRoot, ["init", "--quiet"]);
  git(repositoryRoot, [
    "add",
    ".gitignore",
    configRelativePath,
    schemaRelativePath,
  ]);

  return {
    configRelativePath,
    generatedRelativeDirectory,
    repositoryRoot,
    schemaRelativePath,
  };
}

test("refuses to clear output that is tracked or not explicitly ignored", async () => {
  const context = harness({ disposable: false });

  assert.equal(await verifyPrismaGeneration(context.dependencies), 1);
  assert.deepEqual(context.counts(), {
    clearCount: 0,
    generateCount: 0,
    snapshotCount: 0,
  });
  assert.deepEqual(context.stderr, [
    "Prisma generation stopped because its output is not safely ignored and untracked.",
  ]);
});

test("accepts only the expected ignored and untracked output contract", async (context) => {
  const contract = await outputFixture(context);

  assert.equal(await outputIsSafelyDisposable(contract), true);
});

test("rejects a configured output that differs from the protected path before generation", async (context) => {
  const contract = await outputFixture(context, { output: "../src" });
  const verification = harness();
  verification.dependencies.outputIsDisposable = async () =>
    outputIsSafelyDisposable(contract);

  assert.equal(await verifyPrismaGeneration(verification.dependencies), 1);
  assert.deepEqual(verification.counts(), {
    clearCount: 0,
    generateCount: 0,
    snapshotCount: 0,
  });
});

test("rejects tracked files under generated output", async (context) => {
  const contract = await outputFixture(context);
  const trackedClient = path.join(
    contract.repositoryRoot,
    generatedRelativeDirectory,
    "client.ts",
  );
  await writeFile(trackedClient, "export {};\n");
  git(contract.repositoryRoot, [
    "add",
    "--force",
    `${generatedRelativeDirectory}/client.ts`,
  ]);

  assert.equal(await outputIsSafelyDisposable(contract), false);
});

test("rejects missing, broader, or negated generated-output ignores", async (context) => {
  await context.test("missing exact rule", async (subtest) => {
    const contract = await outputFixture(subtest, { ignore: "" });

    assert.equal(await outputIsSafelyDisposable(contract), false);
  });

  await context.test(
    "broader rule without the exact contract",
    async (subtest) => {
      const contract = await outputFixture(subtest, {
        ignore: "/packages/database/src/generated/\n",
      });

      assert.equal(await outputIsSafelyDisposable(contract), false);
    },
  );

  await context.test(
    "later negation of the generation probe",
    async (subtest) => {
      const contract = await outputFixture(subtest, {
        ignore: `/${generatedRelativeDirectory}/\n!/${generatedRelativeDirectory}/\n!/${generatedRelativeDirectory}/.generation-probe\n`,
      });

      assert.equal(await outputIsSafelyDisposable(contract), false);
    },
  );
});

test("rejects a regular file at the generated directory", async (context) => {
  const contract = await outputFixture(context);
  const generatedDirectory = path.join(
    contract.repositoryRoot,
    generatedRelativeDirectory,
  );
  await rm(generatedDirectory, { recursive: true });
  await writeFile(generatedDirectory, "not a generated directory\n");

  assert.equal(await outputIsSafelyDisposable(contract), false);
});

test("rejects symbolic links throughout protected inputs and output ancestry", async (context) => {
  const protectedPaths = [
    ".gitignore",
    "packages",
    "packages/database",
    configRelativePath,
    "packages/database/prisma",
    schemaRelativePath,
    "packages/database/src",
    "packages/database/src/generated",
    generatedRelativeDirectory,
  ];

  for (const protectedPath of protectedPaths) {
    await context.test(protectedPath, async (subtest) => {
      const contract = await outputFixture(subtest);
      const absolutePath = path.join(contract.repositoryRoot, protectedPath);
      const targetPath = `${absolutePath}-target`;
      const type = (await lstat(absolutePath)).isDirectory() ? "dir" : "file";
      await rename(absolutePath, targetPath);
      await symlink(targetPath, absolutePath, type);

      assert.equal(await outputIsSafelyDisposable(contract), false);
    });
  }
});

test("invokes the pinned Prisma CLI with exact config, schema, cwd, and no shell", () => {
  const calls: unknown[] = [];
  const result = runPrismaGeneration(
    {
      cliEntrypoint: "/database/node_modules/prisma/build/index.js",
      configPath: "/database/prisma.config.ts",
      packageDirectory: "/database",
      schemaPath: "/database/prisma/schema.prisma",
    },
    "/runtime/node",
    (command, arguments_, options) => {
      calls.push({ arguments_, command, options });
      return { signal: null, status: 0 };
    },
  );

  assert.deepEqual(result, { signal: null, status: 0 });
  assert.deepEqual(calls, [
    {
      arguments_: [
        "/database/node_modules/prisma/build/index.js",
        "generate",
        "--config",
        "/database/prisma.config.ts",
        "--schema",
        "/database/prisma/schema.prisma",
        "--generator",
        "client",
      ],
      command: "/runtime/node",
      options: {
        cwd: "/database",
        shell: false,
        stdio: "inherit",
      },
    },
  ]);
});

test("accepts byte-for-byte deterministic generated output", async () => {
  const context = harness();

  assert.equal(await verifyPrismaGeneration(context.dependencies), 0);
  assert.deepEqual(context.counts(), {
    clearCount: 2,
    generateCount: 2,
    snapshotCount: 2,
  });
  assert.deepEqual(context.stderr, []);
  assert.deepEqual(context.stdout, [
    "Prisma generation is byte-for-byte deterministic from the checked-in schema.",
  ]);
});

test("rejects different bytes from identical inputs", async () => {
  const context = harness({
    manifests: [
      [{ digest: "first", path: "client.ts" }],
      [{ digest: "second", path: "client.ts" }],
    ],
  });

  assert.equal(await verifyPrismaGeneration(context.dependencies), 1);
  assert.deepEqual(context.stderr, [
    "Prisma generated different bytes from identical pinned inputs.",
  ]);
});

test("requires the generated client entry point", async () => {
  const context = harness({
    manifests: [[{ digest: "abc123", path: "models.ts" }]],
  });

  assert.equal(await verifyPrismaGeneration(context.dependencies), 1);
  assert.deepEqual(context.counts(), {
    clearCount: 1,
    generateCount: 1,
    snapshotCount: 1,
  });
  assert.deepEqual(context.stderr, [
    "Prisma did not produce the expected generated client entry point.",
  ]);
});

test("preserves a nonzero Prisma exit status", async () => {
  const context = harness({
    results: [{ signal: null, status: 7 }],
  });

  assert.equal(await verifyPrismaGeneration(context.dependencies), 7);
  assert.deepEqual(context.stderr, ["Prisma generation failed."]);
  assert.deepEqual(context.stdout, []);
});

test("reports a CLI start failure without exposing its contents", async () => {
  const context = harness({
    results: [
      {
        error: new Error("sensitive operating-system detail"),
        signal: null,
        status: null,
      },
    ],
  });

  assert.equal(await verifyPrismaGeneration(context.dependencies), 1);
  assert.deepEqual(context.stderr, [
    "The repository-pinned Prisma CLI could not start.",
  ]);
  assert.doesNotMatch(context.stderr.join("\n"), /sensitive/u);
});

test("reports snapshot failures without exposing local details", async () => {
  const context = harness();
  context.dependencies.snapshotOutput = async () => {
    throw new Error("sensitive local path");
  };

  assert.equal(await verifyPrismaGeneration(context.dependencies), 1);
  assert.deepEqual(context.stderr, [
    "Prisma generation verification could not inspect its generated output.",
  ]);
  assert.doesNotMatch(context.stderr.join("\n"), /sensitive/u);
});
