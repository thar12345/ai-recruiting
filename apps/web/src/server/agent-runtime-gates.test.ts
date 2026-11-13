// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { openAgentRuntimeGates } from "./agent-runtime-gates";

describe("openAgentRuntimeGates", () => {
  it("opens no gate while no tool needs one", () => {
    const config = vi.fn(() => ({}) as never);
    expect(openAgentRuntimeGates(config)).toEqual([]);
    expect(config).toHaveBeenCalledOnce();
  });

  it("counts a configuration that cannot be read as every gate closed", () => {
    expect(
      openAgentRuntimeGates(() => {
        throw new Error("Invalid web server configuration");
      }),
    ).toEqual([]);
  });
});
