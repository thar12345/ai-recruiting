// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const create = vi.hoisted(() =>
  vi.fn(() => ({ enrich: vi.fn(), provider: "crust" })),
);
vi.mock("@provena/integrations/crust", () => ({
  createCrustPersonEnrich: create,
}));
import { createSourcingPersonEnrichProvider } from "./sourcing-person-enrich";

describe("Person Enrich production selection", () => {
  it.each([
    { a5PersonEnrichEnabled: false },
    { a5PersonEnrichEnabled: false, crustDataApiKey: "synthetic-key" },
    { a5PersonEnrichEnabled: true },
  ])("selects nothing without both the exact gate and the key", (config) => {
    create.mockClear();
    expect(
      createSourcingPersonEnrichProvider(config, { fetchApi: fetch }),
    ).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("selects the fixed-origin adapter only with both inputs", () => {
    create.mockClear();
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      createSourcingPersonEnrichProvider(
        { a5PersonEnrichEnabled: true, crustDataApiKey: "synthetic-key" },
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
