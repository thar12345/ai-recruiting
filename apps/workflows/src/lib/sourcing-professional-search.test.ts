// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { unavailableProfessionalSearch } from "@provena/application";
vi.mock("server-only", () => ({}));
const create = vi.hoisted(() =>
  vi.fn(() => ({ provider: "crust", search: vi.fn() })),
);
vi.mock("@provena/integrations/crust", () => ({
  createCrustProfessionalSearch: create,
}));
import { createSourcingProfessionalSearchProvider } from "./sourcing-professional-search";

describe("sourcing professional Search production selection", () => {
  it.each([
    { a5RankedRouteEnabled: false, a5SourcingSearchEnabled: false },
    {
      a5RankedRouteEnabled: true,
      a5SourcingSearchEnabled: false,
      crustDataApiKey: "synthetic-key",
    },
    { a5RankedRouteEnabled: true, a5SourcingSearchEnabled: true },
  ])("fails closed without both gate and key", (config) => {
    create.mockClear();
    expect(
      createSourcingProfessionalSearchProvider(config, { fetchApi: fetch }),
    ).toBe(unavailableProfessionalSearch);
    expect(create).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "selects the reviewed fixed-origin adapter with the ranked gate %s",
    (a5RankedRouteEnabled) => {
      create.mockClear();
      const fetchApi = vi.fn<typeof fetch>();
      expect(
        createSourcingProfessionalSearchProvider(
          {
            a5RankedRouteEnabled,
            a5SourcingSearchEnabled: true,
            crustDataApiKey: "synthetic-key",
          },
          { fetchApi },
        ),
      ).not.toBe(unavailableProfessionalSearch);
      expect(create).toHaveBeenCalledExactlyOnceWith({
        apiKey: "synthetic-key",
        fetchApi,
        rankedRoutesEnabled: a5RankedRouteEnabled,
      });
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );
});
