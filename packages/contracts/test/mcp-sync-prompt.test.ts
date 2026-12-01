import { contextItemPartMaximumCharacters } from "@provena/domain";
import { describe, expect, it } from "vitest";

import {
  mcpSyncPromptDescription,
  mcpSyncPromptName,
  mcpSyncPromptText,
  mcpSyncPromptTitle,
} from "../src/mcp-sync-prompt.ts";

describe("the sync prompt", () => {
  it("has a name a client can list and a title a person can read", () => {
    expect(mcpSyncPromptName).toMatch(/^[a-z][a-z0-9_]{0,63}$/u);
    expect(mcpSyncPromptTitle).toBe("Sync context with Provena");
    expect(mcpSyncPromptDescription.length).toBeGreaterThan(20);
    expect(mcpSyncPromptDescription.length).toBeLessThan(200);
  });

  it("names the three tools in the order a sync uses them", () => {
    const start = mcpSyncPromptText.indexOf("provena_start_sync");
    const submit = mcpSyncPromptText.indexOf("provena_submit_context");
    const finish = mcpSyncPromptText.indexOf("provena_finish_request");
    expect(start).toBeGreaterThanOrEqual(0);
    expect(submit).toBeGreaterThan(start);
    expect(finish).toBeGreaterThan(submit);
  });

  it("asks for the words exactly, and for nothing outside the asks", () => {
    expect(mcpSyncPromptText).toContain("word for word");
    expect(mcpSyncPromptText).toContain(
      "Never summarise, shorten or rewrite it.",
    );
    expect(mcpSyncPromptText).toContain(
      "do not send anything no ask covers, unless I tell you to",
    );
  });

  it("states the per-part limit from the domain constant, formatted", () => {
    const formatted = contextItemPartMaximumCharacters.toLocaleString("en-US");
    expect(formatted).toBe("100,000");
    expect(mcpSyncPromptText).toContain(
      `longer than ${formatted} characters into consecutive parts of at most ${formatted} characters`,
    );
  });

  it("lists the four results a request can end with", () => {
    for (const outcome of [
      "found",
      "nothing_found",
      "source_unavailable",
      "declined",
    ]) {
      expect(mcpSyncPromptText).toContain(outcome);
    }
  });

  it("has no placeholder braces and stays short enough to paste", () => {
    expect(mcpSyncPromptText).not.toMatch(/[{}]/u);
    expect(mcpSyncPromptText.length).toBeLessThanOrEqual(2000);
    expect(mcpSyncPromptText).not.toMatch(/\n/u);
  });
});
