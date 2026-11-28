// @vitest-environment node

import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ loadWebServerConfig: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@provena/config/web-server", () => ({
  loadWebServerConfig: mocks.loadWebServerConfig,
}));

import {
  linkedInManualReplyEnabled,
  triageClassifierEnabled,
  triageInboxEnabled,
  triageReplySendEnabled,
} from "./triage-runtime-availability.server";

afterEach(() => vi.clearAllMocks());

describe.each([
  ["triageInboxEnabled", triageInboxEnabled],
  ["triageClassifierEnabled", triageClassifierEnabled],
  ["triageReplySendEnabled", triageReplySendEnabled],
  ["heyReachManualReplyEnabled", linkedInManualReplyEnabled],
] as const)("%s", (field, read) => {
  it.each([false, true])("returns the parsed web decision %s", (enabled) => {
    mocks.loadWebServerConfig.mockReturnValue({
      triageClassifierEnabled: !enabled,
      triageInboxEnabled: !enabled,
      triageReplySendEnabled: !enabled,
      heyReachManualReplyEnabled: !enabled,
      [field]: enabled,
    });

    expect(read()).toBe(enabled);
  });

  it("fails closed when runtime configuration cannot be read", () => {
    mocks.loadWebServerConfig.mockImplementation(() => {
      throw new Error("invalid runtime configuration");
    });

    expect(read()).toBe(false);
  });
});
