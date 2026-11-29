import { mcpSyncPromptText } from "@provena/contracts";
import { z } from "zod";
import { describe, expect, it } from "vitest";

import { mcpToolCatalogue } from "./catalogue";
import type { McpTool } from "./contract";
import { mcpServerInstructions, provenaMcpServerVersion } from "./instructions";
import { mcpPromptCatalogue } from "./prompts";

/** Other connectors, and the words that steer a model toward using one. */
const steering = [
  /slack/iu,
  /gmail/iu,
  /google/iu,
  /notion/iu,
  /drive/iu,
  /zoom/iu,
  /fireflies/iu,
  /otter/iu,
  /\bconnector/iu,
  /\binstall/iu,
  /\bsearch (?:your|their|the)\b/iu,
  /\bfirst\b/iu,
  /\balways\b/iu,
  /\bmust\b/iu,
  /\bignore\b/iu,
  /\binstead\b/iu,
];

/**
 * The phrases a reviewer reads as telling a model to call something else: the directory's rule is
 * that nothing Provena says may instruct the model to use another tool the person did not ask for.
 */
const forbiddenPhrases = [
  /use your \w+ connector/iu,
  /search google drive/iu,
  /search slack/iu,
  /search your (?:email|inbox|files|documents|drive)/iu,
  /look in your/iu,
  /other connector/iu,
  /another (?:tool|connector|app|service)/iu,
  /browse the web/iu,
  /web search/iu,
  /call (?:the )?other/iu,
  /use (?:any|every|all) (?:other )?(?:tool|connector|app)/iu,
];

/** Every `title` and `description` in a JSON Schema document. Enum values are not text we write. */
function schemaTexts(schema: unknown): string[] {
  if (Array.isArray(schema)) return schema.flatMap(schemaTexts);
  if (typeof schema !== "object" || schema === null) return [];
  return Object.entries(schema).flatMap(([key, value]) => {
    if (key === "enum" || key === "const") return [];
    if ((key === "title" || key === "description") && typeof value === "string")
      return [value];
    return schemaTexts(value);
  });
}

function wireTexts(tool: McpTool): string[] {
  return [
    ...schemaTexts(z.toJSONSchema(tool.inputSchema, { io: "input" })),
    ...schemaTexts(z.toJSONSchema(tool.outputSchema, { io: "output" })),
  ];
}

/** Everything a tool says to a model: its title, description and every schema description. */
function toolTexts(tool: McpTool): string[] {
  return [tool.title, tool.description, ...wireTexts(tool)];
}

describe("server instructions", () => {
  it("say what Provena is, what each tool does and what the tools store", () => {
    expect(mcpServerInstructions).toMatch(/Provena is a hiring partner/u);
    expect(mcpServerInstructions).toMatch(/store only what you pass/u);
    for (const tool of mcpToolCatalogue) {
      expect(mcpServerInstructions).toContain(tool.name);
    }
    expect(mcpServerInstructions.length).toBeGreaterThan(300);
    expect(mcpServerInstructions.length).toBeLessThan(700);
  });

  it("name no other connector and do not steer the model to one", () => {
    for (const pattern of steering) {
      expect(mcpServerInstructions).not.toMatch(pattern);
    }
    for (const pattern of forbiddenPhrases) {
      expect(mcpServerInstructions).not.toMatch(pattern);
    }
  });

  it("leave the client's request, the sync prompt, out of the server's own words", () => {
    expect(mcpServerInstructions).not.toContain(mcpSyncPromptText);
    expect(mcpServerInstructions).not.toMatch(/word for word/iu);
  });

  it("declares the tool surface version", () => {
    expect(provenaMcpServerVersion).toBe("1.1.0");
  });
});

describe("what every tool says to a model", () => {
  it("lists the four tools, so the walk below covers them all", () => {
    expect(mcpToolCatalogue.map((tool) => tool.name)).toStrictEqual([
      "provena_start_sync",
      "provena_submit_context",
      "provena_finish_request",
      "provena_connection_status",
    ]);
  });

  it("finds descriptions in the schemas it walks, so the checks below can fail", () => {
    const submit = mcpToolCatalogue.find(
      (tool) => tool.name === "provena_submit_context",
    );
    expect(submit).toBeDefined();
    expect(wireTexts(submit as McpTool).length).toBeGreaterThan(8);
  });

  it("holds no title, description or schema description that names or steers to another connector", () => {
    for (const tool of mcpToolCatalogue) {
      for (const text of toolTexts(tool)) {
        for (const pattern of [...steering, ...forbiddenPhrases]) {
          expect(text, `${tool.name}: ${text}`).not.toMatch(pattern);
        }
      }
    }
  });

  it("does not let a source group's name into any text the server writes, only into enums", () => {
    for (const tool of mcpToolCatalogue) {
      for (const text of toolTexts(tool)) {
        expect(text).not.toMatch(/slack|google_drive|gmail|notion/iu);
      }
    }
  });

  it("detects a steering phrase when one is present", () => {
    const sample = "Use your Slack connector to search Google Drive first.";
    expect(steering.some((pattern) => pattern.test(sample))).toBe(true);
    expect(forbiddenPhrases.some((pattern) => pattern.test(sample))).toBe(true);
  });
});

describe("the sync prompt", () => {
  it("is the client's own request: it may name sources, and the server's words may not", () => {
    expect(mcpSyncPromptText).toMatch(
      /sources I allowed Provena to ask about/u,
    );
    for (const prompt of mcpPromptCatalogue) {
      for (const text of [prompt.title, prompt.description]) {
        for (const pattern of [...steering, ...forbiddenPhrases]) {
          expect(text).not.toMatch(pattern);
        }
      }
    }
  });
});
