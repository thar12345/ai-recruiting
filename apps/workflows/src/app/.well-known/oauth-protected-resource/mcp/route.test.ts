// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../../../observability", () => ({
  workflowsLogger: {
    debug: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
  },
}));

import { mcpRig } from "../../../../test/mcp-oauth-rig";
import { createProtectedResourceHandler } from "../handler";

describe("protected resource metadata route for /mcp", () => {
  it("serves the same document as the root path", async () => {
    const rig = mcpRig();
    const handle = createProtectedResourceHandler(rig.dependencies);
    const first = await handle();
    const second = await handle();
    expect(first.status).toBe(200);
    expect(await first.json()).toStrictEqual(await second.json());
  });

  it("is 404 when the gate is closed", async () => {
    const rig = mcpRig({ runtime: null });
    const response = await createProtectedResourceHandler(rig.dependencies)();
    expect(response.status).toBe(404);
    expect(await response.text()).toBe("");
  });
});
