import { afterEach, describe, expect, it, vi } from "vitest";

import { WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES } from "../src/internal/runtime-env.js";
import { WEB_PUBLIC_ENVIRONMENT_NAMES } from "../src/internal/web-public-env.js";
import { hostedWebEnv, hostedWebPublicEnv } from "./fixtures.js";

vi.mock("server-only", () => ({}));

const webEnvironmentNames = [
  ...WEB_SERVER_RUNTIME_ENVIRONMENT_NAMES,
  ...WEB_PUBLIC_ENVIRONMENT_NAMES,
];

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("web server configuration loader", () => {
  it("defers fail-closed validation until request composition", async () => {
    for (const name of webEnvironmentNames) {
      vi.stubEnv(name, undefined);
    }
    vi.stubEnv("APP_VERSION", hostedWebEnv.APP_VERSION);
    for (const [name, value] of Object.entries(hostedWebPublicEnv)) {
      vi.stubEnv(name, value);
    }

    const { loadWebServerConfig } = await import("../src/web-server.js");

    expect(() => loadWebServerConfig()).toThrow(
      /Invalid web server configuration/u,
    );
  });
});
