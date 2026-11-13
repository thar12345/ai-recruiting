// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { openAgentRuntimeGates } from "./agent-runtime-gates";

describe("openAgentRuntimeGates", () => {
  it("opens no gate while the Exa search flag is off", () => {
    const config = vi.fn(() => ({ exaSearchAvailable: false }) as never);
    expect(openAgentRuntimeGates(config)).toEqual([]);
    expect(config).toHaveBeenCalledOnce();
  });

  it("opens the exa_search gate when the flag is on", () => {
    expect(
      openAgentRuntimeGates(() => ({ exaSearchAvailable: true }) as never),
    ).toEqual(["exa_search"]);
  });

  it("counts a configuration that cannot be read as every gate closed", () => {
    expect(
      openAgentRuntimeGates(() => {
        throw new Error("Invalid web server configuration");
      }),
    ).toEqual([]);
  });
});
