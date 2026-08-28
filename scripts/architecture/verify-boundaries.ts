import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const workflowsRoot = fileURLToPath(
  new URL("../../apps/workflows/", import.meta.url),
);
const fixtureRoot = fileURLToPath(new URL("./fixtures/", import.meta.url));

type ImportCase = {
  allowed: boolean;
  name: string;
  source: string;
};

async function verifyEslintCases(
  eslint: ESLint,
  filePath: string,
  cases: ImportCase[],
) {
  for (const importCase of cases) {
    const [result] = await eslint.lintText(importCase.source, { filePath });

    assert(
      result !== undefined,
      `${importCase.name}: ESLint returned no result`,
    );
    assert.equal(
      result.fatalErrorCount,
      0,
      `${importCase.name}: ${result.messages.map(({ message }) => message).join("; ")}`,
    );

    const restrictedImports = result.messages.filter(
      ({ ruleId }) => ruleId === "no-restricted-imports",
    );

    if (importCase.allowed) {
      assert.deepEqual(
        restrictedImports,
        [],
        `${importCase.name}: approved import was rejected`,
      );
    } else {
      assert.notEqual(
        restrictedImports.length,
        0,
        `${importCase.name}: forbidden import was accepted`,
      );
    }
  }
}

function runDependencyFixture(...inputs: string[]) {
  return spawnSync(
    "depcruise",
    ["--config", "dependency-cruiser.config.mjs", ...inputs],
    {
      cwd: fixtureRoot,
      encoding: "utf8",
    },
  );
}

async function main() {
  const packageEslint = new ESLint({
    cwd: repositoryRoot,
    overrideConfigFile: fileURLToPath(
      new URL("../../eslint.config.mjs", import.meta.url),
    ),
  });

  await verifyEslintCases(packageEslint, "packages/testkit/src/fixture.ts", [
    {
      allowed: true,
      name: "reviewed config subpath",
      source: 'import "@provena/config/test";',
    },
    {
      allowed: true,
      name: "reviewed integration subpath",
      source: 'import "@provena/integrations/slack/ingress";',
    },
    {
      allowed: false,
      name: "config root",
      source: 'import "@provena/config";',
    },
    {
      allowed: false,
      name: "integrations root",
      source: 'import "@provena/integrations";',
    },
    {
      allowed: false,
      name: "private package source",
      source: 'import "@provena/domain/src/private";',
    },
  ]);

  const originalWorkingDirectory = process.cwd();
  process.chdir(webRoot);

  try {
    const webEslint = new ESLint({
      cwd: webRoot,
      overrideConfigFile: fileURLToPath(
        new URL("../../apps/web/eslint.config.mjs", import.meta.url),
      ),
    });

    await verifyEslintCases(webEslint, "src/features/fixture.ts", [
      {
        allowed: true,
        name: "web public config",
        source: 'import "@provena/config/web-public";',
      },
      {
        allowed: true,
        name: "web server config",
        source: 'import "@provena/config/web-server";',
      },
      {
        allowed: true,
        name: "web readiness config",
        source: 'import "@provena/config/web-readiness";',
      },
      {
        allowed: true,
        name: "provider ingress",
        source: 'import "@provena/integrations/slack/ingress";',
      },
      ...["workflows", "workflows-readiness", "release", "test"].map(
        (subpath) => ({
          allowed: false,
          name: `web config/${subpath}`,
          source: `import "@provena/config/${subpath}";`,
        }),
      ),
      {
        allowed: false,
        name: "provider execution",
        source: 'import "@provena/integrations/slack/execution";',
      },
      {
        allowed: false,
        name: "unreviewed provider subpath",
        source: 'import "@provena/integrations/slack/internal";',
      },
      {
        allowed: false,
        name: "production testkit",
        source: 'import "@provena/testkit";',
      },
    ]);
  } finally {
    process.chdir(originalWorkingDirectory);
  }

  process.chdir(workflowsRoot);
  try {
    const workflowsEslint = new ESLint({
      cwd: workflowsRoot,
      overrideConfigFile: fileURLToPath(
        new URL("../../apps/workflows/eslint.config.mjs", import.meta.url),
      ),
    });

    await verifyEslintCases(workflowsEslint, "src/inngest/fixture.ts", [
      {
        allowed: true,
        name: "workflows runtime config",
        source: 'import "@provena/config/workflows";',
      },
      {
        allowed: true,
        name: "workflows readiness config",
        source: 'import "@provena/config/workflows-readiness";',
      },
      {
        allowed: true,
        name: "runtime database",
        source: 'import "@provena/database";',
      },
      ...["web-public", "web-readiness", "web-server", "release", "test"].map(
        (subpath) => ({
          allowed: false,
          name: `workflows config/${subpath}`,
          source: `import "@provena/config/${subpath}";`,
        }),
      ),
      {
        allowed: false,
        name: "production testkit",
        source: 'import "@provena/testkit";',
      },
      {
        allowed: false,
        name: "React UI",
        source: 'import "react";',
      },
    ]);
  } finally {
    process.chdir(originalWorkingDirectory);
  }

  const allowedCruise = runDependencyFixture(
    "apps/web/public.ts",
    "packages/contracts/src/public.ts",
  );
  assert.equal(
    allowedCruise.status,
    0,
    `approved package exports failed:\n${allowedCruise.stdout}${allowedCruise.stderr}`,
  );

  const forbiddenCruise = runDependencyFixture(
    "apps/web/private.ts",
    "packages/contracts/src/private.ts",
  );
  const forbiddenOutput = `${forbiddenCruise.stdout}${forbiddenCruise.stderr}`;
  assert.notEqual(
    forbiddenCruise.status,
    0,
    "private relative package imports unexpectedly passed",
  );
  assert.match(forbiddenOutput, /apps-use-public-package-exports/);
  assert.match(forbiddenOutput, /contracts-uses-public-package-exports/);

  const cycleCruise = runDependencyFixture("packages/domain/src/cycle-a.ts");
  const cycleOutput = `${cycleCruise.stdout}${cycleCruise.stderr}`;
  assert.notEqual(
    cycleCruise.status,
    0,
    "circular dependencies unexpectedly passed",
  );
  assert.match(cycleOutput, /no-circular-dependencies/);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
