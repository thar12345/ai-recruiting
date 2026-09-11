// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const create = vi.hoisted(() =>
  vi.fn(() => ({
    enrichCompany: vi.fn(),
    provider: "crust",
    searchCompanies: vi.fn(),
  })),
);
vi.mock("@provena/integrations/crust", () => ({
  createCrustEmployerFacts: create,
}));
import { createEmployerFactsProvider } from "./employer-facts";

describe("employer facts production selection", () => {
  it.each([
    { a5EmployerFactsEnabled: false },
    { a5EmployerFactsEnabled: false, crustDataApiKey: "synthetic-key" },
    { a5EmployerFactsEnabled: true },
  ])("selects nothing without both the exact gate and the key", (config) => {
    create.mockClear();
    expect(createEmployerFactsProvider(config, { fetchApi: fetch })).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("selects the fixed-origin adapter only with both inputs", () => {
    create.mockClear();
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      createEmployerFactsProvider(
        { a5EmployerFactsEnabled: true, crustDataApiKey: "synthetic-key" },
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
