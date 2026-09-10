// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { unavailableCandidateImportLookup } from "@provena/application";
import { createCandidateImportLookupProvider } from "./candidate-import-lookup";

vi.mock("server-only", () => ({}));

describe("candidate import production composition", () => {
  it.each([
    { a5SourcingSearchEnabled: false },
    { a5SourcingSearchEnabled: false, crustDataApiKey: "synthetic-key" },
    { a5SourcingSearchEnabled: true },
  ])("requires the exact Search gate and workflows key together", (config) => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(createCandidateImportLookupProvider(config, { fetchApi })).toBe(
      unavailableCandidateImportLookup,
    );
    expect(fetchApi).not.toHaveBeenCalled();
  });
  it("selects the bounded production adapter without making a call during composition", () => {
    const fetchApi = vi.fn<typeof fetch>();
    expect(
      createCandidateImportLookupProvider(
        { a5SourcingSearchEnabled: true, crustDataApiKey: "synthetic-key" },
        { fetchApi },
      ),
    ).not.toBe(unavailableCandidateImportLookup);
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
