import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
  sourceViolatesPrismaCommandStructure,
  verifyMigrationAuthority,
} from "./verify-migration-authority.js";

const localPrismaIntrospectionSource =
  "scripts/database/local-prisma-introspection.ts";
const reviewedLocalPrismaIntrospectionSource = readFileSync(
  new URL("./local-prisma-introspection.ts", import.meta.url),
  "utf8",
);

function protectedPullSource(
  arguments_: readonly string[] = [
    "prismaCliEntrypoint",
    '"db"',
    '"pull"',
    '"--print"',
    '"--config"',
    "configPath",
    '"--schema"',
    "schemaPath",
    '"--schemas"',
    '"app,auth"',
  ],
  options = '{ cwd: temporaryDirectory, encoding: "buffer", env: pullEnvironment(databaseUrl, run), killSignal: "SIGKILL", maxBuffer: maximumSchemaBytes + 1, shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: pullTimeoutMilliseconds, windowsHide: true }',
  extra = "",
  before = "",
  workspacePullConfig = "pullConfig",
  workspaceDeclarations = "",
): string {
  return `
    import { spawnSync } from "node:child_process";
    declare const maximumSchemaBytes: number;
    declare const pullTimeoutMilliseconds: number;
    const checkConfig = 'export default { schema: "./schema.prisma" };\\n';
    const pullConfig = 'export default { datasource: { url: process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL }, schema: "./schema.prisma" };\\n';
    ${workspaceDeclarations}
    function pullEnvironment(
      databaseUrl: string,
      run: { readonly cacheDirectory: string; readonly homeDirectory: string; readonly temporaryDirectory: string },
    ): object {
      return Object.assign(Object.create(null) as object, {
        APPDATA: run.cacheDirectory,
        CHECKPOINT_DISABLE: "1",
        CI: "1",
        HOME: run.homeDirectory,
        LOCALAPPDATA: run.cacheDirectory,
        NO_COLOR: "1",
        PRISMA_HIDE_UPDATE_MESSAGE: "1",
        PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: databaseUrl,
        TEMP: run.temporaryDirectory,
        TMP: run.temporaryDirectory,
        TMPDIR: run.temporaryDirectory,
        USERPROFILE: run.homeDirectory,
        XDG_CACHE_HOME: run.cacheDirectory,
      });
    }
    function runLocalPrismaPull(
      databaseUrl: string,
      installation: { readonly cliEntrypoint: string },
      run: {
        readonly cacheDirectory: string;
        readonly configPath: string;
        readonly directory: string;
        readonly homeDirectory: string;
        readonly schemaPath: string;
        readonly temporaryDirectory: string;
      },
    ): void {
      ${before}
      const configPath = run.configPath;
      const prismaCliEntrypoint = installation.cliEntrypoint;
      const schemaPath = run.schemaPath;
      const temporaryDirectory = run.directory;
      spawnSync(process.execPath, [${arguments_.join(", ")}], ${options});
      ${extra}
    }
    function resolvePinnedPrismaIntrospectionInstallation(): { readonly cliEntrypoint: string } {
      return { cliEntrypoint: "pinned" };
    }
    function createRun(..._arguments: readonly unknown[]): unknown {
      return {};
    }
    function workspaceRunIsSafe(..._arguments: readonly unknown[]): boolean {
      return true;
    }
    export function createLocalPrismaIntrospectionWorkspace(
      checkedSchema: string,
    ): void {
      const workspaceRoot = "/private/workspace";
      const check = createRun(workspaceRoot, "check", checkConfig, checkedSchema);
      const first = createRun(workspaceRoot, "pull-1", ${workspacePullConfig}, checkedSchema);
      const second = createRun(workspaceRoot, "pull-2", ${workspacePullConfig}, checkedSchema);
      void workspaceRunIsSafe(workspaceRoot, "check", check, checkConfig, checkedSchema, null);
      void workspaceRunIsSafe(workspaceRoot, "pull-1", first, ${workspacePullConfig}, checkedSchema, null);
      void workspaceRunIsSafe(workspaceRoot, "pull-2", second, ${workspacePullConfig}, checkedSchema, null);
    }
    export function introspectLocalPrismaProjection(
      databaseUrl: string,
    ): void {
      const installation = resolvePinnedPrismaIntrospectionInstallation();
      const pull = (
        run: { readonly cacheDirectory: string; readonly configPath: string; readonly directory: string; readonly homeDirectory: string; readonly schemaPath: string; readonly temporaryDirectory: string },
      ): void => {
        runLocalPrismaPull(databaseUrl, installation, run);
      };
      void pull;
    }
  `;
}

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

test("allows only the exact protected local Prisma enrichment pull", () => {
  const exact = reviewedLocalPrismaIntrospectionSource;
  assert.equal(
    sourceContainsForbiddenPrismaCommand(exact, localPrismaIntrospectionSource),
    false,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      exact.replaceAll("\n", "\r\n"),
      localPrismaIntrospectionSource,
    ),
    false,
  );
  assert.equal(
    sourceContainsForbiddenPrismaCommand(
      exact,
      "scripts/database/neighbor-introspection.ts",
    ),
    true,
  );

  const exactArguments = [
    "prismaCliEntrypoint",
    '"db"',
    '"pull"',
    '"--print"',
    '"--config"',
    "configPath",
    '"--schema"',
    "schemaPath",
    '"--schemas"',
    '"app,auth"',
  ] as const;
  const fingerprintOnlyInvalidSources = [
    `${exact}\n// Any protected-source change requires an explicit fingerprint review.`,
    exact.replace(
      'const secondEnrichedLiveSchema = pull("second", workspace.second);',
      'const secondEnrichedLiveSchema = pull("first", workspace.first);',
    ),
    `${exact}\nconst child: any = (globalThis as any)["process"]["getBuiltinModule"]("node:child_" + "process"); child["spawn" + "Sync"]((globalThis as any)["process"]["execPath"], ["/tmp/unreviewed.js"]);`,
  ];
  const structurallyInvalidSources = [
    exact
      .replace(
        'import { spawnSync } from "node:child_process";',
        'import { spawnSync as run } from "node:child_process";',
      )
      .replace("spawnSync(process.execPath", "run(process.execPath"),
    protectedPullSource([
      ...exactArguments.slice(0, 3),
      '"--force"',
      ...exactArguments.slice(3),
    ]),
    protectedPullSource([...exactArguments.slice(0, 9), '"app"']),
    protectedPullSource([...exactArguments.slice(0, 9), '"auth,app"']),
    protectedPullSource([
      ...exactArguments.slice(0, 8),
      '"--url"',
      "databaseUrl",
    ]),
    protectedPullSource(
      exactArguments.filter((value) => value !== '"--print"'),
    ),
    protectedPullSource([
      exactArguments[0],
      exactArguments[1],
      exactArguments[2],
      exactArguments[4],
      exactArguments[5],
      exactArguments[3],
      ...exactArguments.slice(6),
    ]),
    protectedPullSource(
      exactArguments.map((value) =>
        value === "schemaPath" ? "checkedSchemaPath" : value,
      ),
    ),
    protectedPullSource(exactArguments, "{ shell: true }"),
    protectedPullSource(exactArguments, '{ shell: false, ["shell"]: true }'),
    protectedPullSource(exactArguments, "{ shell: false, ...otherOptions }"),
    protectedPullSource(
      exactArguments,
      "{ shell: false }",
      'spawnSync(process.execPath, [prismaCliEntrypoint, "db", "pull", "--print", "--config", configPath, "--schema", schemaPath, "--schemas", "app"], { shell: false });',
    ),
    protectedPullSource(
      exactArguments,
      "{ shell: false }",
      'spawnSync("prisma", ["db", "push"], { shell: false });',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'const runSpawn = spawnSync; runSpawn("prisma", ["db", "push"]);',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'spawnSync.call(undefined, "prisma", ["db", "push"]);',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'Reflect.apply(spawnSync, undefined, ["prisma", ["db", "push"]]);',
    ),
    protectedPullSource().replace(
      "function runLocalPrismaPull(",
      "function runLocalPrismaPull(spawnSync: unknown, ",
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'const process = { execPath: "prisma" };',
    ),
    protectedPullSource().replace(
      'import { spawnSync } from "node:child_process";',
      'import { spawnSync } from "node:child_process"; import * as childProcess from "node:child_process";',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'const childProcess = require("node:child_process");',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      'void import("node:child_process");',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      "",
      'const installation = { cliEntrypoint: "planted" }; const run = { configPath: "planted", directory: "planted", schemaPath: "planted" };',
    ),
    protectedPullSource().replace(
      "const configPath = run.configPath;",
      "const configPath = run.schemaPath;",
    ),
    protectedPullSource().replace(
      "function runLocalPrismaPull(",
      "export function runLocalPrismaPull(",
    ),
    protectedPullSource(
      exactArguments,
      '{ cwd: run.directory, encoding: "buffer", env: pullEnvironment(databaseUrl, run), killSignal: "SIGKILL", maxBuffer: maximumSchemaBytes + 1, shell: false, stdio: ["ignore", "pipe", "pipe"], timeout: pullTimeoutMilliseconds, windowsHide: true }',
    ),
    protectedPullSource().replace(
      "env: pullEnvironment(databaseUrl, run)",
      'env: { PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: "postgresql://remote" }',
    ),
    protectedPullSource().replace(
      "PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: databaseUrl",
      'PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: "postgresql://remote"',
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      "",
      'const pullEnvironment = () => ({ PROVENA_LOCAL_PRISMA_INTROSPECTION_URL: "postgresql://remote" });',
    ),
    protectedPullSource().replace(
      "process.env.PROVENA_LOCAL_PRISMA_INTROSPECTION_URL",
      "process.env.REMOTE_DATABASE_URL",
    ),
    protectedPullSource(
      exactArguments,
      undefined,
      "",
      "",
      "remotePullConfig",
      'const remotePullConfig = \'export default { datasource: { url: "postgresql://remote.example/postgres" }, schema: "./schema.prisma" };\\n\';',
    ),
    protectedPullSource().replace(
      'killSignal: "SIGKILL"',
      'killSignal: "SIGTERM"',
    ),
    protectedPullSource().replace("shell: false", "shell: true"),
    `${protectedPullSource()}\nexport { runLocalPrismaPull };`,
    `${protectedPullSource()}\nexport default runLocalPrismaPull;`,
  ];

  assert.equal(
    sourceViolatesPrismaCommandStructure(
      protectedPullSource(),
      localPrismaIntrospectionSource,
    ),
    false,
  );
  for (const source of fingerprintOnlyInvalidSources) {
    assert.equal(
      sourceViolatesPrismaCommandStructure(
        source,
        localPrismaIntrospectionSource,
      ),
      false,
    );
    assert.equal(
      sourceContainsForbiddenPrismaCommand(
        source,
        localPrismaIntrospectionSource,
      ),
      true,
    );
  }
  for (const source of structurallyInvalidSources) {
    assert.equal(
      sourceViolatesPrismaCommandStructure(
        source,
        localPrismaIntrospectionSource,
      ),
      true,
    );
    assert.equal(
      sourceContainsForbiddenPrismaCommand(
        source,
        localPrismaIntrospectionSource,
      ),
      true,
    );
  }
});

test("applies the protected pull allowance during repository inspection", async () => {
  await withRepository(async (root) => {
    const target = path.join(root, localPrismaIntrospectionSource);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, reviewedLocalPrismaIntrospectionSource);
    await assert.doesNotReject(verifyMigrationAuthority(root));

    await writeFile(
      target,
      `${reviewedLocalPrismaIntrospectionSource}\n// fingerprint drift\n`,
    );
    await assert.rejects(verifyMigrationAuthority(root));
  });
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
