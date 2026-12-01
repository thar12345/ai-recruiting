import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

// Every model call is priced: adapters report usage, commands price it from the
// one dated table in packages/domain. A new call site fails here until it is
// reviewed and added to the list, so spend cannot be added without a cost.
const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

const providerCall =
  /\b(?:responses\s*\.\s*(?:create|stream|parse)|streamText|generateText|streamObject|generateObject|chat\s*\.\s*completions)\b/u;

/** Responses API adapters: each reads usage through `readResponsesUsage`. */
const responsesAdapters = [
  "packages/integrations/src/compensation/openai-compensation.ts",
  "packages/integrations/src/autonomous-sourcing/openai-fit-judge.ts",
  "packages/integrations/src/autonomous-sourcing/openai-learning-agent.ts",
  "packages/integrations/src/autonomous-sourcing/openai-move-reader.ts",
  "packages/integrations/src/autonomous-sourcing/openai-persona-agent.ts",
  "packages/integrations/src/autonomous-sourcing/openai-profile-judge.ts",
  "packages/integrations/src/autonomous-sourcing/openai-role-persona-writer.ts",
  "packages/integrations/src/autonomous-sourcing/openai-target-company-agent.ts",
  "packages/integrations/src/campaign-copy/openai-campaign-copy.ts",
  "packages/integrations/src/company-brain/openai-company-brain.ts",
  "packages/integrations/src/context-brain/openai-context-composition.ts",
  "packages/integrations/src/context-brain/openai-context-extraction.ts",
  "packages/integrations/src/market-news/openai-market-news.ts",
  "packages/integrations/src/role-brain/openai-role-brain-diff.ts",
  "packages/integrations/src/role-brain/openai-role-brain.ts",
  "packages/integrations/src/sourcing-chat/openai-sourcing-chat.ts",
  "packages/integrations/src/sourcing-judgement/openai-sourcing-profile-judge.ts",
  "packages/integrations/src/triage/openai-message-drafter.ts",
  "packages/integrations/src/triage/openai-reply-classifier.ts",
] as const;

/** The streaming agent adapter prices through the turn runner. */
const otherCallSites = [
  "packages/integrations/src/agent-chat/ai-sdk-agent-model.ts",
] as const;

async function sourceFiles(directory: string): Promise<string[]> {
  const found: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "generated") continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...(await sourceFiles(full)));
    else if (
      /\.(?:ts|tsx)$/u.test(entry.name) &&
      !/\.test\.tsx?$/u.test(entry.name) &&
      !full.includes(`${path.sep}test${path.sep}`)
    )
      found.push(full);
  }
  return found;
}

async function productSources(): Promise<string[]> {
  const roots: string[] = [];
  for (const group of ["packages", "apps"]) {
    for (const entry of await readdir(path.join(repositoryRoot, group), {
      withFileTypes: true,
    })) {
      const source = path.join(repositoryRoot, group, entry.name, "src");
      if (entry.isDirectory() && existsSync(source)) roots.push(source);
    }
  }
  return (await Promise.all(roots.map(sourceFiles))).flat();
}

const relative = (file: string) =>
  path.relative(repositoryRoot, file).split(path.sep).join("/");

describe("model call pricing", () => {
  it("allows provider calls only in the reviewed adapters", async () => {
    const found: string[] = [];
    for (const file of await productSources()) {
      if (providerCall.test(await readFile(file, "utf8")))
        found.push(relative(file));
    }
    assert.deepEqual(
      found.sort(),
      [...responsesAdapters, ...otherCallSites].sort(),
      "a new model call site must report usage and be priced by its command before it is added here",
    );
  });

  it("has every Responses adapter read usage through the shared reader", async () => {
    for (const adapter of responsesAdapters) {
      const source = await readFile(path.join(repositoryRoot, adapter), "utf8");
      assert.match(source, /\breadResponsesUsage\b/u, adapter);
    }
  });

  it("keeps adapters and commands free of prices and cents", async () => {
    for (const file of await productSources()) {
      const name = relative(file);
      const source = await readFile(file, "utf8");
      if (
        name.startsWith("packages/integrations/src/") ||
        name.startsWith("packages/application/src/")
      ) {
        assert.doesNotMatch(source, /\bcostMinor\b/u, `${name} writes cents`);
      }
      if (name.startsWith("packages/integrations/src/")) {
        assert.doesNotMatch(
          source,
          /\b(?:priceModelUsage|modelPriceAt|aiModelPrices|latestModelPrice)\b/u,
          `${name} prices usage; only commands price`,
        );
      }
    }
  });

  it("keeps price constants in packages/domain and removes the old local table", async () => {
    assert.equal(
      existsSync(
        path.join(repositoryRoot, "scripts/local/openai-model-prices.ts"),
      ),
      false,
    );
    const scripts = await sourceFiles(path.join(repositoryRoot, "scripts"));
    for (const file of [...scripts, ...(await productSources())]) {
      const name = relative(file);
      if (name.startsWith("packages/domain/")) continue;
      assert.doesNotMatch(
        await readFile(file, "utf8"),
        /\bwebSearchCallNanoUsd\b|\b(?:shortInput|longInput|shortOutput|longOutput)\b/u,
        `${name} defines model prices outside packages/domain`,
      );
    }
  });
});
