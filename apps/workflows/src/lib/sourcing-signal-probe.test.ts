// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const create = vi.hoisted(() =>
  vi.fn(() => ({ probe: vi.fn(), provider: "crust" })),
);
vi.mock("@provena/integrations/crust", () => ({
  createCrustSignalProbe: create,
}));
import { createSourcingSignalProbeProvider } from "./sourcing-signal-probe";

describe("signal probe production selection", () => {
  it.each([
    { a5SignalProbeEnabled: false },
    { a5SignalProbeEnabled: false, crustDataApiKey: "synthetic-key" },
    { a5SignalProbeEnabled: true },
  ])("selects nothing without both the exact gate and the key", (config) => {
    create.mockClear();
    expect(
      createSourcingSignalProbeProvider(config, { fetchApi: fetch }),
    ).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("selects the fixed-origin adapter only with both inputs", () => {
    create.mockClear();
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      createSourcingSignalProbeProvider(
        { a5SignalProbeEnabled: true, crustDataApiKey: "synthetic-key" },
        { fetchApi },
      ),
    ).not.toBeNull();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      apiKey: "synthetic-key",
      fetchApi,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
