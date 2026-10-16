import { afterEach, describe, expect, it, vi } from "vitest";

import { loadSendingDomainSuggestions } from "./sending-domain-suggestions";

afterEach(() => vi.unstubAllGlobals());

describe("domain suggestions fetch", () => {
  it("fetches suggestions independently of the Server Action queue", async () => {
    const fetchApi = vi.fn().mockResolvedValue(
      Response.json({
        outcome: "suggestions",
        suggestions: ["northwindhiring.com"],
      }),
    );
    vi.stubGlobal("fetch", fetchApi);
    expect(await loadSendingDomainSuggestions("northwindcareers.com")).toEqual([
      "northwindhiring.com",
    ]);
    expect(fetchApi).toHaveBeenCalledWith(
      "/api/sending-domain-suggestions",
      expect.objectContaining({
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          domainName: "northwindcareers.com",
          mode: "suggestions",
        }),
      }),
    );
  });

  it.each([
    { outcome: "available" },
    { outcome: "unverified", reason: "rate_limited" },
    { outcome: "suggestions", suggestions: ["untrusted.net"] },
    { outcome: "suggestions", suggestions: ["northwindhiring.com"], price: 10 },
  ])("omits invalid or unavailable suggestions: %j", async (body) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json(body)));
    expect(await loadSendingDomainSuggestions("northwindcareers.com")).toEqual(
      [],
    );
  });

  it("omits suggestions after a network timeout", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new DOMException("Timed out", "TimeoutError")),
    );
    expect(await loadSendingDomainSuggestions("northwindcareers.com")).toEqual(
      [],
    );
  });

  it("omits suggestions after an authentication refusal", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response(null, { status: 401 })),
    );
    expect(await loadSendingDomainSuggestions("northwindcareers.com")).toEqual(
      [],
    );
  });
});
