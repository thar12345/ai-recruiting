import { describe, expect, it } from "vitest";

import { mcpServerInstructions, provenaMcpServerVersion } from "./instructions";
import { mcpToolCatalogue } from "./catalogue";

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

describe("server instructions", () => {
  it("say what Provena is and what the tools store, in about 400 characters", () => {
    expect(mcpServerInstructions).toMatch(/Provena is a hiring partner/u);
    expect(mcpServerInstructions).toMatch(/store only what you pass/u);
    expect(mcpServerInstructions).toContain("provena_connection_status");
    expect(mcpServerInstructions.length).toBeGreaterThan(300);
    expect(mcpServerInstructions.length).toBeLessThan(500);
  });

  it("name no other connector and do not steer the model to one", () => {
    for (const pattern of steering) {
      expect(mcpServerInstructions).not.toMatch(pattern);
    }
  });

  it("keep every tool description and title free of steering too", () => {
    for (const tool of mcpToolCatalogue) {
      for (const pattern of steering) {
        expect(tool.description).not.toMatch(pattern);
        expect(tool.title).not.toMatch(pattern);
      }
    }
  });

  it("declares the tool surface version", () => {
    expect(provenaMcpServerVersion).toBe("1.0.0");
  });
});
