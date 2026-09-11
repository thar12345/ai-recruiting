// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const create = vi.hoisted(() =>
  vi.fn(() => ({ fetchCsv: vi.fn(), source: "layoffs_fyi" })),
);
vi.mock("@provena/integrations/company-events/layoffs-feed", () => ({
  createLayoffsCompanyEventsFeed: create,
}));
import { createCompanyEventsFeedProvider } from "./company-events-feed";

describe("company events feed production selection", () => {
  it.each([
    { a5CompanyEventsFeedEnabled: false },
    {
      a5CompanyEventsFeedEnabled: false,
      a5CompanyEventsFeedUrl: "https://feeds.example.test/layoffs.csv",
    },
    { a5CompanyEventsFeedEnabled: true },
  ])("selects no feed without both the gate and the address", (config) => {
    create.mockClear();
    expect(
      createCompanyEventsFeedProvider(config, { fetchApi: fetch }),
    ).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("selects the bounded feed only with both inputs", () => {
    create.mockClear();
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      createCompanyEventsFeedProvider(
        {
          a5CompanyEventsFeedEnabled: true,
          a5CompanyEventsFeedUrl: "https://feeds.example.test/layoffs.csv",
        },
        { fetchApi },
      ),
    ).not.toBeNull();
    expect(create).toHaveBeenCalledExactlyOnceWith({
      fetchApi,
      url: "https://feeds.example.test/layoffs.csv",
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
