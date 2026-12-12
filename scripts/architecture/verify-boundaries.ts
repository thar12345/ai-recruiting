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
/** Repeated literally in `eslint.config.mjs`; the checks below fail if it drifts. */
const agentToolConfirmationNames = [
  "activateRole",
  "activateRoleForSourcing",
  "approveAndRunSourcingProposal",
  "approveReviewedCandidate",
  "archiveRole",
  "rejectReviewedCandidate",
  "requestExaSourcingRun",
  "requestSourcingRun",
] as const;
/** The commands, port and types of the confirm and settle doors; not exported from the application root. */
const applicationConfirmationSubpath =
  "@provena/application/agent-proposal-confirmation";
const confirmDoorNames = [
  "AgentProposalConfirmationPort",
  "beginAgentProposedAction",
  "settleAgentProposedAction",
] as const;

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
  assert.equal("./mcp-client-metadata" in integrationsManifest.exports, true);
  assert.equal("./exa" in integrationsManifest.exports, true);
  assert.equal("./exa/contract" in integrationsManifest.exports, true);
  assert.equal("./agent-chat/ai-sdk" in integrationsManifest.exports, true);
  assert.equal("./heyreach/connection" in integrationsManifest.exports, true);
  assert.equal(
    "./autonomous-sourcing/openai-target-company-agent" in
      integrationsManifest.exports,
    true,
  );
  assert.equal(
    "./autonomous-sourcing/openai-learning-agent" in
      integrationsManifest.exports,
    true,
  );
  assert.equal("./market-news/openai" in integrationsManifest.exports, true);
  assert.equal(
    "./context-brain/openai-composition" in integrationsManifest.exports,
    true,
  );
  assert.equal(
    "./context-brain/openai-extraction" in integrationsManifest.exports,
    true,
  );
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
    {
      allowed: true,
      name: "agent tools name the creation result a proposal returns",
      source:
        'import type { CreateAgentProposedActionResult } from "@provena/application";',
    },
    ...agentToolConfirmationNames.map((name) => ({
      allowed: false,
      name: `agent tools outside the confirmation subpath cannot import ${name}`,
      source: `import { ${name} } from "@provena/application";`,
    })),
    ...confirmDoorNames.map((name) => ({
      allowed: false,
      name: `agent tools outside the confirmation subpath cannot import ${name} from the application confirmation subpath`,
      source: `import { ${name} } from "${applicationConfirmationSubpath}";`,
    })),
    {
      allowed: false,
      name: "agent tools outside the confirmation subpath cannot import the application confirmation subpath for its side effects",
      source: `import "${applicationConfirmationSubpath}";`,
    },
    {
      allowed: false,
      name: "agent tools outside the confirmation subpath cannot re-export the application confirmation subpath",
      source: `export * from "${applicationConfirmationSubpath}";`,
    },
    ...[
      ["a sibling confirmation module", "./confirmation/index.ts"],
      [
        "a nested confirmation module",
        "../confirmation/execute-proposed-action.ts",
      ],
      ["the confirmation directory", "./confirmation"],
      [
        "the confirmation subpath by its package name",
        "@provena/agent-tools/confirmation",
      ],
    ].map(([name, specifier]) => ({
      allowed: false,
      name: `agent tools outside the confirmation subpath cannot import ${name}`,
      source: `import "${specifier}";`,
    })),
  ]);

  await verifyEslintCases(
    packageEslint,
    "packages/agent-tools/src/confirmation/fixture.ts",
    [
      ...agentToolConfirmationNames.map((name) => ({
        allowed: true,
        name: `the confirmation subpath may import ${name}`,
        source: `import { ${name} } from "@provena/application";`,
      })),
      ...confirmDoorNames.map((name) => ({
        allowed: true,
        name: `the confirmation subpath may import ${name} from the application confirmation subpath`,
        source: `import { ${name} } from "${applicationConfirmationSubpath}";`,
      })),
      {
        allowed: true,
        name: "the confirmation subpath imports its own modules",
        source: 'import "./execute-proposed-action.ts";',
      },
      {
        allowed: false,
        name: "the confirmation subpath cannot import the runtime database",
        source: 'import "@provena/database";',
      },
      ...agentToolNeverCapabilities.map((name) => ({
        allowed: false,
        name: `the confirmation subpath cannot import ${name}`,
        source: `import { ${name} } from "@provena/application";`,
      })),
    ],
  );
  await verifyEslintCases(
    packageEslint,
    "packages/agent-tools/test/fixture.ts",
    [
      {
        allowed: true,
        name: "the tool layer's own tests may import the confirmation subpath",
        source: 'import "../src/confirmation/index.ts";',
      },
    ],
  );

  await verifyEslintCases(packageEslint, "packages/database/src/fixture.ts", [
    {
      allowed: true,
      name: "the database adapter implements the application confirmation port",
      source: `import type { AgentProposalConfirmationPort } from "${applicationConfirmationSubpath}";`,
    },
  ]);
  await verifyEslintCases(
    packageEslint,
    "packages/integrations/src/fixture.ts",
    [
      {
        allowed: false,
        name: "a provider adapter cannot import the application confirmation subpath",
        source: `import { beginAgentProposedAction } from "${applicationConfirmationSubpath}";`,
      },
    ],
  );

  const restrictedImportNames = async (file: string): Promise<string[]> => {
    const config: unknown = await packageEslint.calculateConfigForFile(file);
    const restricted = (config as { rules?: Record<string, unknown> }).rules?.[
      "no-restricted-imports"
    ] as [unknown, { paths?: unknown[] }] | undefined;
    return (restricted?.[1]?.paths ?? [])
      .flatMap((entry) =>
        typeof entry === "object" &&
        entry !== null &&
        "importNames" in entry &&
        Array.isArray(entry.importNames)
          ? (entry.importNames as string[])
          : [],
      )
      .sort();
  };
  assert.deepEqual(
    await restrictedImportNames(
      "packages/agent-tools/src/confirmation/fixture.ts",
    ),
    [...agentToolNeverCapabilities].sort(),
    "the ESLint never list and agentToolNeverCapabilities must match",
  );
  assert.deepEqual(
    await restrictedImportNames(agentToolFixture),
    [...agentToolNeverCapabilities, ...agentToolConfirmationNames].sort(),
    "a tool outside the confirmation subpath is also kept from the confirm door",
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
        name: "cal.com connect ingress",
        source: 'import "@provena/integrations/calcom/ingress";',
      },
      {
        allowed: true,
        name: "booking sync connect ingress",
        source: 'import "@provena/integrations/booking-sync/ingress";',
      },
      {
        allowed: true,
        name: "Calendly connect ingress",
        source: 'import "@provena/integrations/calendly/ingress";',
      },
      {
        allowed: true,
        name: "Google Calendar connect ingress",
        source: 'import "@provena/integrations/google-calendar/ingress";',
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
        name: "MCP client metadata fetch stays outside web",
        source: 'import "@provena/integrations/mcp-client-metadata";',
      },
      {
        allowed: false,
        name: "dynamic MCP client metadata fetch stays outside web",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/mcp-client-metadata");',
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
      ...["campaigns", "campaign-contract"].map((subpath) => ({
        allowed: false,
        name: `HeyReach ${subpath} stays outside web`,
        source: `import "@provena/integrations/heyreach/${subpath}";`,
      })),
      {
        allowed: false,
        name: "HeyReach inbox stays outside web",
        source: 'import "@provena/integrations/heyreach/inbox";',
      },
      {
        allowed: false,
        name: "HeyReach delivery stays outside web",
        source: 'import "@provena/integrations/heyreach/delivery";',
      },
      {
        allowed: false,
        name: "provider execution",
        source: 'import "@provena/integrations/slack/execution";',
      },
      {
        allowed: false,
        name: "cal.com provider execution",
        source: 'import "@provena/integrations/calcom/execution";',
      },
      {
        allowed: false,
        name: "booking sync provider execution",
        source: 'import "@provena/integrations/booking-sync/execution";',
      },
      {
        allowed: false,
        name: "Calendly provider execution",
        source: 'import "@provena/integrations/calendly/execution";',
      },
      {
        allowed: false,
        name: "Google Calendar provider execution",
        source: 'import "@provena/integrations/google-calendar/execution";',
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
        name: "target company agent outside the worker",
        source:
          'import "@provena/integrations/autonomous-sourcing/openai-target-company-agent";',
      },
      {
        allowed: false,
        name: "dynamic target company agent outside the worker",
        ruleId: "no-restricted-syntax",
        source:
          'void import("@provena/integrations/autonomous-sourcing/openai-target-company-agent");',
      },
      {
        allowed: false,
        name: "learning agent outside the worker",
        source:
          'import "@provena/integrations/autonomous-sourcing/openai-learning-agent";',
      },
      {
        allowed: false,
        name: "dynamic learning agent outside the worker",
        ruleId: "no-restricted-syntax",
        source:
          'void import("@provena/integrations/autonomous-sourcing/openai-learning-agent");',
      },
      {
        allowed: false,
        name: "market news research outside the worker",
        source: 'import "@provena/integrations/market-news/openai";',
      },
      {
        allowed: false,
        name: "compensation estimator outside the worker",
        source: 'import "@provena/integrations/compensation/openai";',
      },
      {
        allowed: false,
        name: "dynamic compensation estimator outside the worker",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/compensation/openai");',
      },
      {
        allowed: false,
        name: "dynamic market news research outside the worker",
        ruleId: "no-restricted-syntax",
        source: 'void import("@provena/integrations/market-news/openai");',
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

    const confirmation = "@provena/agent-tools/confirmation";
    const confirmAction = "@/features/chat/proposal-actions";
    await verifyEslintCases(
      webEslint,
      "src/features/chat/proposal-actions.ts",
      [
        {
          allowed: true,
          name: "the confirm action imports the confirmation subpath",
          source: `import { executeProposedAction } from "${confirmation}";`,
        },
        {
          allowed: true,
          name: "the confirm action loads the confirmation subpath dynamically",
          ruleId: "no-restricted-syntax",
          source: `void import("${confirmation}");`,
        },
        {
          allowed: false,
          name: "the confirm action cannot import the application confirmation subpath",
          source: `import { beginAgentProposedAction } from "${applicationConfirmationSubpath}";`,
        },
        {
          allowed: false,
          name: "the confirm action cannot load the application confirmation subpath dynamically",
          ruleId: "no-restricted-syntax",
          source: `void import("${applicationConfirmationSubpath}");`,
        },
        {
          allowed: false,
          name: "the confirm action cannot import test-only code",
          source: 'import "@provena/testkit";',
        },
        {
          allowed: false,
          name: "the confirm action cannot re-export an integration adapter",
          ruleId: "no-restricted-syntax",
          source: 'export * from "@provena/integrations/slack/ingress";',
        },
      ],
    );
    for (const file of [
      "src/features/chat/components/fixture.tsx",
      "src/features/chat/fixture.ts",
      "src/app/api/chat/turns/fixture.ts",
      "src/features/chat/runtime/fixture.ts",
      "src/server/fixture.ts",
      "src/server/agent-chat-model.ts",
    ]) {
      await verifyEslintCases(webEslint, file, [
        {
          allowed: false,
          name: `${file} cannot import the confirmation subpath`,
          source: `import { executeProposedAction } from "${confirmation}";`,
        },
        {
          allowed: false,
          name: `${file} cannot re-export the confirmation subpath`,
          source: `export { executeProposedAction } from "${confirmation}";`,
        },
        {
          allowed: false,
          name: `${file} cannot load the confirmation subpath dynamically`,
          ruleId: "no-restricted-syntax",
          source: `void import("${confirmation}");`,
        },
        {
          allowed: false,
          name: `${file} cannot load the confirmation subpath by a template literal`,
          ruleId: "no-restricted-syntax",
          source: `void import(\`${confirmation}\`);`,
        },
        {
          allowed: false,
          name: `${file} cannot reach the confirmation subpath by a private path`,
          source: 'import "@provena/agent-tools/src/confirmation/index.ts";',
        },
        {
          allowed: false,
          name: `${file} cannot import the application confirmation subpath`,
          source: `import { beginAgentProposedAction } from "${applicationConfirmationSubpath}";`,
        },
        {
          allowed: false,
          name: `${file} cannot re-export the application confirmation subpath`,
          source: `export * from "${applicationConfirmationSubpath}";`,
        },
        {
          allowed: false,
          name: `${file} cannot load the application confirmation subpath dynamically`,
          ruleId: "no-restricted-syntax",
          source: `void import("${applicationConfirmationSubpath}");`,
        },
        {
          allowed: false,
          name: `${file} cannot load the application confirmation subpath by a template literal`,
          ruleId: "no-restricted-syntax",
          source: `void import(\`${applicationConfirmationSubpath}\`);`,
        },
      ]);
    }
    for (const file of [
      "src/app/api/chat/turns/fixture.ts",
      "src/app/api/chat/fixture/route.ts",
      "src/app/chat/fixture/page.tsx",
      "src/app/chat/fixture/actions.ts",
      "src/features/chat/runtime/fixture.ts",
      "src/features/chat/runtime/nested/fixture.ts",
      "src/features/chat/fixture.ts",
      "src/features/roles/fixture.ts",
      "src/lib/fixture.ts",
      "src/server/fixture.ts",
      "src/server/agent-chat-model.ts",
      "src/server/job-description-resolver.ts",
      "src/server/slack-card-image-check.ts",
    ]) {
      await verifyEslintCases(webEslint, file, [
        ...[
          confirmAction,
          "@/features/chat/proposal-actions.ts",
          "../proposal-actions",
          "../../proposal-actions",
          "../../../../features/chat/proposal-actions",
        ].map((specifier) => ({
          allowed: false,
          name: `${file} cannot import the confirm action as ${specifier}`,
          source: `import "${specifier}";`,
        })),
        {
          allowed: false,
          name: `${file} cannot re-export the confirm action`,
          source: `export { confirmProposedActionAction } from "${confirmAction}";`,
        },
        {
          allowed: false,
          name: `${file} cannot load the confirm action dynamically`,
          ruleId: "no-restricted-syntax",
          source: `void import("${confirmAction}");`,
        },
        {
          allowed: false,
          name: `${file} cannot load the confirm action by a template literal`,
          ruleId: "no-restricted-syntax",
          source: `void import(\`${confirmAction}\`);`,
        },
      ]);
    }
    for (const file of [
      "src/app/api/chat/turns/fixture.ts",
      "src/app/api/chat/fixture/route.ts",
      "src/features/chat/runtime/fixture.ts",
      "src/features/chat/runtime/nested/fixture.ts",
    ]) {
      await verifyEslintCases(webEslint, file, [
        {
          allowed: true,
          name: `${file} imports the chat pilot read`,
          source: 'import "@/features/chat/chat-pilot.server";',
        },
      ]);
    }
    for (const file of [
      "src/features/chat/components/fixture.tsx",
      "src/features/chat/components/nested/fixture.tsx",
    ]) {
      await verifyEslintCases(webEslint, file, [
        {
          allowed: true,
          name: `${file} imports the confirm action it calls`,
          source: `import { confirmProposedActionAction } from "${confirmAction}";`,
        },
        {
          allowed: true,
          name: `${file} imports the confirm action by a relative path`,
          source: 'import "../../proposal-actions";',
        },
        {
          allowed: false,
          name: `${file} cannot load the confirm action dynamically`,
          ruleId: "no-restricted-syntax",
          source: `void import("${confirmAction}");`,
        },
      ]);
    }
    for (const file of [
      "src/server/fixture.test.ts",
      "src/features/chat/runtime/fixture.test.ts",
      "src/app/api/chat/turns/fixture.test.ts",
    ]) {
      await verifyEslintCases(webEslint, file, [
        {
          allowed: true,
          name: `${file} may mock the confirm action`,
          source: `import "${confirmAction}";`,
        },
      ]);
    }

    await verifyEslintCases(webEslint, "src/server/heyreach-connection.ts", [
      {
        allowed: true,
        name: "HeyReach server connection composition",
        source: 'import "@provena/integrations/heyreach/connection";',
      },
      {
        allowed: false,
        name: "HeyReach adapter client composition",
        ruleId: "no-restricted-syntax",
        source:
          '"use client";\nimport "@provena/integrations/heyreach/connection";',
      },
      {
        allowed: false,
        name: "HeyReach dynamic client composition",
        ruleId: "no-restricted-syntax",
        source:
          '"use client";\nvoid import("@provena/integrations/heyreach/connection");',
      },
      {
        allowed: false,
        name: "HeyReach adapter reexport",
        ruleId: "no-restricted-syntax",
        source: 'export * from "@provena/integrations/heyreach/connection";',
      },
    ]);
    for (const file of [
      "src/features/outreach/fixture.ts",
      "src/features/outreach/components/fixture.tsx",
      "src/server/fixture.ts",
      "src/server/agent-chat-model.ts",
    ]) {
      await verifyEslintCases(webEslint, file, [
        {
          allowed: false,
          name: `${file} cannot compose HeyReach`,
          source: 'import "@provena/integrations/heyreach/connection";',
        },
        {
          allowed: false,
          name: `${file} cannot dynamically compose HeyReach`,
          ruleId: "no-restricted-syntax",
          source: 'void import("@provena/integrations/heyreach/connection");',
        },
      ]);
    }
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
        name: "workflows scoped HeyReach inbox",
        source: 'import "@provena/integrations/heyreach/inbox";',
      },
      {
        allowed: true,
        name: "workflows HeyReach delivery adapter",
        source: 'import "@provena/integrations/heyreach/delivery";',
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
      ...[
        "@provena/agent-tools/confirmation",
        applicationConfirmationSubpath,
      ].map((specifier) => ({
        allowed: false,
        name: `workflows cannot import the confirm door by ${specifier}`,
        source: `import "${specifier}";`,
      })),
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
