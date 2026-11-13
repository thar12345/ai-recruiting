import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  defineAgentTool,
  selectOfferedTools,
  type ToolScope,
} from "../src/index.js";

function tool(
  name: string,
  scope: ToolScope,
  gates: readonly ("exa_search" | "triage_inbox")[] = [],
) {
  return defineAgentTool({
    description: "A fixture tool for selection.",
    gates,
    input: z.strictObject({}),
    modelOutput: z.strictObject({}),
    name,
    output: z.strictObject({}),
    personalData: "none",
    resultKind: "member_identity",
    run: () => Promise.resolve({ data: {}, replayed: false, status: "ok" }),
    scope,
    tier: "read",
    toModel: () => ({}),
    version: 1,
  });
}

const catalogue = [
  tool("open_tool", "none"),
  tool("company_tool", "company"),
  tool("role_tool", "role"),
  tool("gated_tool", "none", ["exa_search"]),
  tool("double_gated_tool", "none", ["exa_search", "triage_inbox"]),
];
const names = (offered: readonly { name: string }[]) =>
  offered.map((offered_tool) => offered_tool.name);

describe("selectOfferedTools", () => {
  it("offers only gate-free, scope-free tools with nothing in focus", () => {
    expect(
      names(
        selectOfferedTools({
          catalogue,
          focus: { companyId: null, roleId: null },
          gates: [],
        }),
      ),
    ).toEqual(["open_tool"]);
  });

  it("offers a Company tool with a Company in focus and a Role tool with a Role", () => {
    const focus = { companyId: "c", roleId: null };

    expect(names(selectOfferedTools({ catalogue, focus, gates: [] }))).toEqual([
      "open_tool",
      "company_tool",
    ]);
    expect(
      names(
        selectOfferedTools({
          catalogue,
          focus: { companyId: null, roleId: "r" },
          gates: [],
        }),
      ),
    ).toEqual(["open_tool", "role_tool"]);
  });

  it("needs every gate of a tool to be open", () => {
    const focus = { companyId: null, roleId: null };

    expect(
      names(selectOfferedTools({ catalogue, focus, gates: ["exa_search"] })),
    ).toEqual(["open_tool", "gated_tool"]);
    expect(
      names(
        selectOfferedTools({
          catalogue,
          focus,
          gates: ["exa_search", "triage_inbox"],
        }),
      ),
    ).toEqual(["open_tool", "gated_tool", "double_gated_tool"]);
  });
});
