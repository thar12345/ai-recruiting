import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { ESLint } from "eslint";

import { agentToolNeverCapabilities } from "../../packages/agent-tools/src/never-capabilities.js";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const webRoot = fileURLToPath(new URL("../../apps/web/", import.meta.url));
const workflowsRoot = fileURLToPath(
  new URL("../../apps/workflows/", import.meta.url),
);
const fixtureRoot = fileURLToPath(new URL("./fixtures/", import.meta.url));

type ImportCase = {
  allowed: boolean;
  name: string;
  ruleId?:
    | "@typescript-eslint/no-restricted-imports"
    | "no-restricted-imports"
    | "no-restricted-syntax";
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
      ({ ruleId }) => ruleId === (importCase.ruleId ?? "no-restricted-imports"),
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
  const integrationsManifest: unknown = JSON.parse(
    readFileSync(
      fileURLToPath(
        new URL("../../packages/integrations/package.json", import.meta.url),
      ),
      "utf8",
    ),
  );
  assert(
    typeof integrationsManifest === "object" &&
      integrationsManifest !== null &&
      "exports" in integrationsManifest &&
      typeof integrationsManifest.exports === "object" &&
      integrationsManifest.exports !== null,
    "integrations must declare reviewed subpath exports",
  );
  assert.equal("./jd-extraction" in integrationsManifest.exports, true);
  assert.equal("./exa" in integrationsManifest.exports, true);
  assert.equal("./exa/contract" in integrationsManifest.exports, true);
  assert.equal("./agent-chat/ai-sdk" in integrationsManifest.exports, true);
  assert.equal("." in integrationsManifest.exports, false);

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
      allowed: true,
      name: "pure Exa contract shared with fakes",
      source: 'import "@provena/integrations/exa/contract";',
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

  for (const layer of ["domain", "contracts", "application"]) {
    await verifyEslintCases(
      packageEslint,
      `packages/${layer}/src/ai-sdk-fixture.ts`,
      ["ai", "ai/test", "@ai-sdk/openai"].map((specifier) => ({
        allowed: false,
        name: `${layer} cannot import ${specifier}`,
        source: `import "${specifier}";`,
      })),
    );
  }
  await verifyEslintCases(
    packageEslint,
    "packages/integrations/src/agent-chat/fixture.ts",
    ["ai", "@ai-sdk/openai"].map((specifier) => ({
      allowed: true,
      name: `integrations may import ${specifier}`,
      source: `import "${specifier}";`,
    })),
  );

  const agentToolFixture = "packages/agent-tools/src/fixture.ts";
  await verifyEslintCases(packageEslint, agentToolFixture, [
    {
      allowed: true,
      name: "agent tools use an application read command",
      source: 'import { loadRoleIdentity } from "@provena/application";',
    },
    {
      allowed: true,
      name: "agent tools use contracts",
      source: 'import { toolResultKinds } from "@provena/contracts";',
    },
    {
      allowed: true,
      name: "agent tools use domain",
      source: 'import { roleLifecycleStatuses } from "@provena/domain";',
    },
    {
      allowed: true,
      name: "agent tools use zod",
      source: 'import { z } from "zod";',
    },
    ...[
      ["runtime database", "@provena/database"],
      ["web server config", "@provena/config/web-server"],
      ["provider adapter", "@provena/integrations/exa"],
      ["observability", "@provena/observability"],
      ["testkit", "@provena/testkit"],
      ["OpenAI SDK", "openai"],
      ["AI SDK", "ai"],
      ["AI SDK provider", "@ai-sdk/openai"],
      ["Next.js", "next"],
      ["React", "react"],
      ["Inngest", "inngest"],
      ["private package source", "@provena/domain/src/private"],
    ].map(([name, specifier]) => ({
      allowed: false,
      name: `agent tools cannot import ${name}`,
      source: `import "${specifier}";`,
    })),
    {
      allowed: false,
      name: "agent tools cannot import the application namespace for a never capability",
      source: 'import * as application from "@provena/application";',
    },
    ...agentToolNeverCapabilities.map((name) => ({
      allowed: false,
      name: `agent tools cannot import ${name}`,
      source: `import { ${name} } from "@provena/application";`,
    })),
  ]);

  const agentToolConfig: unknown =
    await packageEslint.calculateConfigForFile(agentToolFixture);
  const restrictedConfig = (
    agentToolConfig as {
      rules?: Record<string, unknown>;
    }
  ).rules?.["no-restricted-imports"];
  const configuredNever = (
    (restrictedConfig as [unknown, { paths?: unknown[] }] | undefined)?.[1]
      ?.paths ?? []
  ).flatMap((entry) =>
    typeof entry === "object" &&
    entry !== null &&
    "importNames" in entry &&
    Array.isArray(entry.importNames)
      ? (entry.importNames as string[])
      : [],
  );
  assert.deepEqual(
    [...configuredNever].sort(),
    [...agentToolNeverCapabilities].sort(),
    "the ESLint never list and agentToolNeverCapabilities must match",
  );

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
      {
        allowed: true,
        name: "dynamic provider ingress literal",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/slack/ingress");',
      },
      {
        allowed: true,
        name: "Slack interactive replies",
        source: 'import "@provena/integrations/slack/interactive";',
      },
      {
        allowed: true,
        name: "dynamic Slack interactive replies literal",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/slack/interactive");',
      },
      {
        allowed: true,
        name: "Slack Block Kit composition",
        source: 'import "@provena/integrations/slack/compose";',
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
        name: "credentialless execution outside server composition",
        source: 'import "@provena/integrations/jd-extraction";',
      },
      {
        allowed: false,
        name: "Slack image check outside its server composition",
        source: 'import "@provena/integrations/slack/image-check";',
      },
      {
        allowed: false,
        name: "dynamic Slack image check outside its server composition",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/slack/image-check");',
      },
      {
        allowed: false,
        name: "dynamic credentialless execution outside server composition",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/jd-extraction");',
      },
      {
        allowed: false,
        name: "interpolated integration import outside server composition",
        ruleId: "no-restricted-syntax",
        source:
          "declare const name: string; void import(`@provena/integrations/${name}`);",
      },
      {
        allowed: false,
        name: "type-asserted integration import outside server composition",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/jd-extraction" as string);',
      },
      {
        allowed: false,
        name: "concatenated integration import outside server composition",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/" + "jd-extraction");',
      },
      {
        allowed: false,
        name: "identifier integration import outside server composition",
        ruleId: "no-restricted-syntax",
        source:
          'const adapter = "@provena/integrations/jd-extraction"; void import(adapter);',
      },
      {
        allowed: false,
        name: "integration re-export outside server composition",
        ruleId: "no-restricted-syntax",
        source:
          'export { createPublicJobDescriptionResolver } from "@provena/integrations/jd-extraction";',
      },
      {
        allowed: false,
        name: "provider execution",
        source: 'import "@provena/integrations/slack/execution";',
      },
      {
        allowed: false,
        name: "Exa adapters",
        source: 'import "@provena/integrations/exa";',
      },
      {
        allowed: false,
        name: "Exa contract",
        source: 'import "@provena/integrations/exa/contract";',
      },
      {
        allowed: false,
        name: "dynamic provider execution",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/slack/execution");',
      },
      {
        allowed: false,
        name: "nested Slack interactive internals",
        source: 'import "@provena/integrations/slack/interactive/internal";',
      },
      {
        allowed: false,
        name: "unreviewed provider subpath",
        source: 'import "@provena/integrations/slack/internal";',
      },
      {
        allowed: false,
        name: "another provider's interactive subpath",
        source: 'import "@provena/integrations/instantly/interactive";',
      },
      {
        allowed: false,
        name: "production testkit",
        source: 'import "@provena/testkit";',
      },
      ...[
        "createUIMessageStreamResponse",
        "readUIMessageStream",
        "parseJsonEventStream",
        "uiMessageChunkSchema",
      ].map((name) => ({
        allowed: true,
        name: `AI SDK stream helper ${name}`,
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: `import { ${name} } from "ai";`,
      })),
      ...["UIMessageChunk", "UIMessage", "LanguageModelUsage"].map((name) => ({
        allowed: true,
        name: `AI SDK type ${name}`,
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: `import type { ${name} } from "ai";`,
      })),
      {
        allowed: true,
        name: "AI SDK inline type import",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import { type UIMessageChunk } from "ai";',
      },
      ...[
        "streamText",
        "generateText",
        "streamObject",
        "generateObject",
        "ToolLoopAgent",
        "Experimental_Agent",
        "gateway",
        "createGateway",
        "embed",
        "embedMany",
        "rerank",
        "generateImage",
        "experimental_generateSpeech",
        "experimental_transcribe",
        "experimental_streamTextLowMemory",
        "experimental_streamLanguageModelCall",
        "experimental_decide",
        "experimental_startBatch",
        "tool",
        "jsonSchema",
        "createProviderRegistry",
        "wrapLanguageModel",
      ].map((name) => ({
        allowed: false,
        name: `AI SDK export ${name}`,
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: `import { ${name} } from "ai";`,
      })),
      {
        allowed: false,
        name: "AI SDK model call under an alias",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import { streamText as run } from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK namespace import",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import * as ai from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK default import",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import ai from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK side-effect import",
        ruleId: "no-restricted-syntax",
        source: 'import "ai";',
      },
      ...["ai/internal", "ai/test", "ai/anything"].flatMap((specifier) => [
        {
          allowed: false,
          name: `AI SDK subpath ${specifier}`,
          ruleId: "@typescript-eslint/no-restricted-imports",
          source: `import { resolveLanguageModel } from "${specifier}";`,
        },
        {
          allowed: false,
          name: `AI SDK type from subpath ${specifier}`,
          ruleId: "@typescript-eslint/no-restricted-imports",
          source: `import type { X } from "${specifier}";`,
        },
      ]),
      {
        allowed: false,
        name: "AI SDK provider package",
        source: 'import "@ai-sdk/openai";',
      },
      {
        allowed: false,
        name: "dynamic AI SDK import",
        ruleId: "no-restricted-syntax",
        source: 'void import("ai");',
      },
      {
        allowed: false,
        name: "dynamic AI SDK provider import",
        ruleId: "no-restricted-syntax",
        source: 'void import("@ai-sdk/openai");',
      },
      {
        allowed: false,
        name: "AI SDK re-export",
        ruleId: "no-restricted-syntax",
        source: 'export { streamText } from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK wildcard re-export",
        ruleId: "no-restricted-syntax",
        source: 'export * from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK stream helper in a Client Component",
        ruleId: "no-restricted-syntax",
        source:
          '"use client";\nimport { createUIMessageStreamResponse } from "ai";',
      },
      {
        allowed: true,
        name: "AI SDK types in a Client Component",
        ruleId: "no-restricted-syntax",
        source: '"use client";\nimport type { UIMessageChunk } from "ai";',
      },
      {
        allowed: false,
        name: "agent chat model adapter outside its server composition",
        source: 'import "@provena/integrations/agent-chat/ai-sdk";',
      },
      {
        allowed: false,
        name: "dynamic agent chat model adapter outside its server composition",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/agent-chat/ai-sdk");',
      },
    ]);

    await verifyEslintCases(webEslint, "src/server/slack-card-image-check.ts", [
      {
        allowed: true,
        name: "Slack image check server composition",
        source: 'import "@provena/integrations/slack/image-check";',
      },
      {
        allowed: false,
        name: "JD extraction in the Slack image check composition",
        source: 'import "@provena/integrations/jd-extraction";',
      },
      {
        allowed: false,
        name: "Slack image check re-export",
        ruleId: "no-restricted-syntax",
        source:
          'export { createSlackImageChecker } from "@provena/integrations/slack/image-check";',
      },
    ]);

    await verifyEslintCases(webEslint, "src/server/agent-chat-model.ts", [
      {
        allowed: true,
        name: "agent chat model server composition",
        source: 'import "@provena/integrations/agent-chat/ai-sdk";',
      },
      {
        allowed: false,
        name: "JD extraction in the agent chat model composition",
        source: 'import "@provena/integrations/jd-extraction";',
      },
      {
        allowed: false,
        name: "AI SDK model call in the agent chat model composition",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import { streamText } from "ai";',
      },
      {
        allowed: false,
        name: "AI SDK internal subpath in the agent chat model composition",
        ruleId: "@typescript-eslint/no-restricted-imports",
        source: 'import { resolveLanguageModel } from "ai/internal";',
      },
      {
        allowed: false,
        name: "AI SDK provider in the agent chat model composition",
        source: 'import "@ai-sdk/openai";',
      },
      {
        allowed: false,
        name: "agent chat model adapter re-export",
        ruleId: "no-restricted-syntax",
        source:
          'export { createAgentChatModel } from "@provena/integrations/agent-chat/ai-sdk";',
      },
      {
        allowed: false,
        name: "dynamic agent chat model adapter in a Client Component",
        ruleId: "no-restricted-syntax",
        source:
          '"use client";\nvoid import("@provena/integrations/agent-chat/ai-sdk");',
      },
    ]);

    await verifyEslintCases(
      webEslint,
      "src/server/job-description-resolver.ts",
      [
        {
          allowed: true,
          name: "credentialless JD server composition",
          source: 'import "@provena/integrations/jd-extraction";',
        },
        {
          allowed: true,
          name: "dynamic credentialless JD server composition",
          ruleId: "no-restricted-syntax",
          source: 'void import("@provena/integrations/jd-extraction");',
        },
        {
          allowed: false,
          name: "interpolated integration import in designated composition",
          ruleId: "no-restricted-syntax",
          source:
            "declare const name: string; void import(`@provena/integrations/${name}`);",
        },
        {
          allowed: false,
          name: "type-asserted integration import in designated composition",
          ruleId: "no-restricted-syntax",
          source:
            'void import("@provena/integrations/jd-extraction" as string);',
        },
        {
          allowed: false,
          name: "concatenated integration import in designated composition",
          ruleId: "no-restricted-syntax",
          source: 'void import("@provena/integrations/" + "jd-extraction");',
        },
        {
          allowed: false,
          name: "identifier integration import in designated composition",
          ruleId: "no-restricted-syntax",
          source:
            'const adapter = "@provena/integrations/jd-extraction"; void import(adapter);',
        },
        {
          allowed: false,
          name: "nested JD adapter internals",
          source: 'import "@provena/integrations/jd-extraction/internal";',
        },
        {
          allowed: false,
          name: "dynamic nested JD adapter internals",
          ruleId: "no-restricted-syntax",
          source:
            'void import("@provena/integrations/jd-extraction/internal");',
        },
        {
          allowed: false,
          name: "client JD adapter import",
          ruleId: "no-restricted-syntax",
          source:
            '"use client";\nimport "@provena/integrations/jd-extraction";',
        },
        {
          allowed: false,
          name: "dynamic client JD adapter import",
          ruleId: "no-restricted-syntax",
          source:
            '"use client";\nvoid import("@provena/integrations/jd-extraction");',
        },
        {
          allowed: false,
          name: "template-literal dynamic client JD adapter import",
          ruleId: "no-restricted-syntax",
          source:
            '"use client";\nvoid import(`@provena/integrations/jd-extraction`);',
        },
        {
          allowed: false,
          name: "client JD adapter named re-export in designated composition",
          ruleId: "no-restricted-syntax",
          source:
            '"use client";\nexport { createPublicJobDescriptionResolver } from "@provena/integrations/jd-extraction";',
        },
        {
          allowed: false,
          name: "JD adapter wildcard re-export in designated composition",
          ruleId: "no-restricted-syntax",
          source: 'export * from "@provena/integrations/jd-extraction";',
        },
      ],
    );

    await verifyEslintCases(
      webEslint,
      "src/server/actions/jd-extraction-fixture.ts",
      [
        {
          allowed: false,
          name: "credentialless execution outside designated composition",
          source: 'import "@provena/integrations/jd-extraction";',
        },
        {
          allowed: false,
          name: "dynamic execution outside designated composition",
          ruleId: "no-restricted-syntax",
          source: 'void import("@provena/integrations/jd-extraction");',
        },
      ],
    );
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

  const agentToolsCruise = runDependencyFixture(
    "packages/agent-tools/src/forbidden.ts",
    "packages/database/src/index.ts",
  );
  const agentToolsOutput = `${agentToolsCruise.stdout}${agentToolsCruise.stderr}`;
  assert.notEqual(
    agentToolsCruise.status,
    0,
    "an agent tool importing the database unexpectedly passed",
  );
  assert.match(agentToolsOutput, /agent-tools-package-boundary/);
  assert.match(agentToolsOutput, /agent-tools-uses-public-package-exports/);

  const nameTableCruise = runDependencyFixture(
    "apps/web/first-name-gender.ts",
    "packages/domain/src/first-name-gender.ts",
  );
  const nameTableOutput = `${nameTableCruise.stdout}${nameTableCruise.stderr}`;
  assert.notEqual(
    nameTableCruise.status,
    0,
    "an app importing the first-name table unexpectedly passed",
  );
  assert.match(nameTableOutput, /first-name-gender-table-has-one-importer/);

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
