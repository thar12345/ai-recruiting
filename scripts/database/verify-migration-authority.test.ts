import assert from "node:assert/strict";
import {
  chmod,
  mkdtemp,
  mkdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  containsForbiddenPrismaCommand,
  runMigrationAuthorityVerification,
  sourceContainsForbiddenPrismaCommand,
  verifyMigrationAuthority,
} from "./verify-migration-authority.js";

async function withRepository(
  callback: (root: string) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "provena-authority-test-"));
  try {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { validate: "prisma validate" } }),
    );
    await callback(root);
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}

test("recognizes Prisma write and direct-introspection commands", () => {
  for (const command of [
    "prisma migrate dev",
    "pnpm exec prisma migrate deploy",
    '"prisma" "db" "push"',
    'RUN ["prisma", "db", "push"]',
    "command: [prisma, db, push]",
    "command:\n  - prisma\n  - db\n  - push",
    'command: ["node", "node_modules/prisma/build/index.js", "db", "push"]',
    "./node_modules/.bin/prisma db push",
    "npx prisma db pull --force",
    "pnpm dlx prisma@7.10.0 db pull --print",
    "node node_modules/prisma/build/index.js db push",
    String.raw`node node_modules\prisma\build\index.js db execute`,
    "prisma db execute --file migration.sql",
    "prisma db seed",
    `prisma \\
migrate reset`,
  ]) {
    assert.equal(containsForbiddenPrismaCommand(command), true);
  }

  for (const command of [
    "prisma validate",
    "prisma generate",
    "supabase db push",
    "supabase db diff --local",
    "# Never run prisma db push",
    "command: supabase db push # not prisma db push",
  ]) {
    assert.equal(containsForbiddenPrismaCommand(command), false);
  }
});

test("detects forbidden commands assembled in TypeScript source", () => {
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { spawnSync } from "node:child_process";
      const executable = "pri" + "sma";
      spawnSync(executable, ["db", "push"], { shell: false });
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { spawnSync } from "node:child_process";
      import path from "node:path";
      const executable = process.execPath;
      const cli = path.join("node_modules", "prisma", "build", "index.js");
      const database = "db";
      const operation = "push";
      spawnSync(executable, [cli, database, operation], { shell: false });
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { execFileSync as run } from "node:child_process";
      const executable = "prisma";
      const database = "db";
      const operation = "execute";
      run(executable, [database, operation]);
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      'Bun.spawn(["prisma", "db", "push"]);',
    ),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      'Bun.spawnSync(["prisma", "db", "push"]);',
    ),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      'new Deno.Command("prisma", { args: ["db", "pull"] });',
    ),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      'import { $ } from "execa"; await $`prisma migrate deploy`;',
    ),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import childProcess from "node:child_process";
      childProcess.spawnSync("prisma", ["db", "push"]);
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      const childProcess = require("node:child_process");
      childProcess.spawnSync("prisma", ["db", "push"]);
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      const { spawnSync: run } = require("node:child_process");
      run("prisma", ["db", "push"]);
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { execSync } from "node:child_process";
      execSync(["prisma", "db", "push"].join(" "));
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      const scheduler = { spawn: (..._arguments: unknown[]) => undefined };
      scheduler.spawn("prisma", ["db", "push"]);
      const documentation = (strings: TemplateStringsArray) => strings;
      documentation\`prisma db push\`;
    `),
    false,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { spawnSync } from "node:child_process";
      function harmless() {
        const cli = "echo";
        return cli;
      }
      function deploy() {
        const cli = "prisma";
        spawnSync(cli, ["db", "push"]);
      }
    `),
    true,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      const documentationTool = "prisma";
      const databaseSection = "db";
      const submitLabel = "push";
      export { databaseSection, documentationTool, submitLabel };
    `),
    false,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(`
      import { spawnSync } from "node:child_process";
      spawnSync("prisma", ["validate"], { shell: false });
    `),
    false,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      "// prisma db push must remain forbidden\nexport {};",
    ),
    false,
  );
});

test("rejects forbidden commands in extensionless executable files", async () => {
  await withRepository(async (root) => {
    const target = path.join(root, "tools/deploy");
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, "#!/bin/sh\nprisma migrate deploy\n");
    await chmod(target, 0o755);
    await assert.rejects(verifyMigrationAuthority(root));
  });
});

test("accepts safe package scripts and Supabase release commands", async () => {
  await withRepository(async (root) => {
    await mkdir(path.join(root, ".github/workflows"), { recursive: true });
    await writeFile(
      path.join(root, ".github/workflows/release.yml"),
      "steps:\n  - run: supabase db push --db-url redacted\n",
    );
    await assert.doesNotReject(verifyMigrationAuthority(root));
  });
});

test("rejects forbidden commands in package scripts and executable surfaces", async () => {
  for (const [relativePath, contents] of [
    [
      "package.json",
      JSON.stringify({ scripts: { deploy: "prisma migrate deploy" } }),
    ],
    [".github/workflows/release.yml", "steps:\n  - run: prisma db push\n"],
    ["scripts/release.sh", "#!/bin/sh\nprisma db execute --stdin\n"],
    [
      "scripts/release.ts",
      'import { spawnSync } from "node:child_process"; spawnSync("prisma", ["db", "push"]);',
    ],
    [
      "scripts/release.test.ts",
      'import { execSync } from "node:child_process"; execSync("prisma db execute");',
    ],
    [
      "fixtures/run.ts",
      'import { execSync } from "node:child_process"; execSync("prisma db seed");',
    ],
    ["Dockerfile.release", "RUN pnpm exec prisma db seed\n"],
    [
      ".github/actions/database/action.yml",
      "runs:\n  using: composite\n  steps:\n    - shell: bash\n      run: prisma db pull\n",
    ],
    [
      "compose.yml",
      "services:\n  migrate:\n    command: prisma migrate deploy\n",
    ],
  ] as const) {
    await withRepository(async (root) => {
      const target = path.join(root, relativePath);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, contents);
      await assert.rejects(verifyMigrationAuthority(root), relativePath);
    });
  }
});

test("rejects Prisma migration directories and lock files anywhere", async () => {
  await withRepository(async (root) => {
    await mkdir(path.join(root, "packages/database/prisma/migrations"), {
      recursive: true,
    });
    await assert.rejects(verifyMigrationAuthority(root));
  });

  await withRepository(async (root) => {
    await mkdir(path.join(root, "apps/worker/prisma"), { recursive: true });
    await writeFile(
      path.join(root, "apps/worker/prisma/migration_lock.toml"),
      'provider = "postgresql"',
    );
    await assert.rejects(verifyMigrationAuthority(root));
  });
});

test("rejects symbolic links that could hide execution surfaces", async () => {
  await withRepository(async (root) => {
    const target = path.join(root, "workflow-target.yml");
    await writeFile(target, "steps: []\n");
    await mkdir(path.join(root, ".github/workflows"), { recursive: true });
    await symlink(target, path.join(root, ".github/workflows/ci.yml"));
    await assert.rejects(verifyMigrationAuthority(root));
  });

  await withRepository(async (root) => {
    const target = path.join(root, "target.txt");
    await writeFile(target, "safe\n");
    await symlink(target, path.join(root, "alias.txt"));
    await assert.rejects(verifyMigrationAuthority(root));
  });
});

test("reports fixed messages without forwarding file contents", async () => {
  await withRepository(async (root) => {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        scripts: { deploy: "prisma db push --url credential-value" },
      }),
    );
    const errors: string[] = [];
    const output: string[] = [];

    assert.equal(
      await runMigrationAuthorityVerification(
        root,
        (message) => errors.push(message),
        (message) => output.push(message),
      ),
      1,
    );
    assert.deepEqual(output, []);
    assert.equal(errors.length, 1);
    assert.doesNotMatch(errors[0] ?? "", /credential-value/u);
  });
});
