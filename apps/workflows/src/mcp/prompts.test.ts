import { ProtocolError } from "@modelcontextprotocol/server";
import {
  mcpSyncPromptDescription,
  mcpSyncPromptName,
  mcpSyncPromptText,
  mcpSyncPromptTitle,
} from "@provena/contracts";
import { describe, expect, it } from "vitest";

import { getMcpPrompt, mcpPromptCatalogue } from "./prompts";

describe("the prompt catalogue", () => {
  it("offers exactly the sync prompt, with no argument", () => {
    expect(mcpPromptCatalogue).toStrictEqual([
      {
        name: mcpSyncPromptName,
        title: mcpSyncPromptTitle,
        description: mcpSyncPromptDescription,
      },
    ]);
    expect(Object.keys(mcpPromptCatalogue[0] ?? {})).not.toContain("arguments");
  });

  it("answers the sync prompt with one user message holding the contract text", () => {
    expect(getMcpPrompt(mcpSyncPromptName)).toStrictEqual({
      description: mcpSyncPromptDescription,
      messages: [
        { role: "user", content: { type: "text", text: mcpSyncPromptText } },
      ],
    });
  });

  it.each(["", "SYNC_CONTEXT_WITH_PROVENA", "sync_context_with_provena ", "x"])(
    "refuses the unknown name %j as a protocol error",
    (name) => {
      expect(() => getMcpPrompt(name)).toThrow(ProtocolError);
      expect(() => getMcpPrompt(name)).toThrow("Unknown prompt.");
    },
  );
});
