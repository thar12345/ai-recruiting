import { describe, expect, it, vi } from "vitest";
import { createCrustStrategyAutocomplete } from "../../src/crust/strategy-autocomplete.ts";
vi.mock("server-only", () => ({}));
const input = {
  field: "current_company_name" as const,
  requestedValue: "Synthetic Engines",
};
function adapter(
  body: unknown,
  headers: Record<string, string> = {},
  status = 200,
) {
  const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", ...headers },
    }),
  );
  return {
    fetchApi,
    provider: createCrustStrategyAutocomplete({
      apiKey: "synthetic-key",
      fetchApi,
    }),
  };
}
describe("Crust exact indexed values", () => {
  it("maps the documented autocomplete alias with one bounded fixed-origin request", async () => {
    const f = adapter({
      suggestions: [
        { value: "Synthetic Engines" },
        { value: "Synthetic Engines" },
      ],
    });
    expect(await f.provider.check(input)).toEqual({
      outcome: "answered",
      suggestions: ["Synthetic Engines"],
      creditsUsedMilli: null,
      retryAfterMs: null,
    });
    expect(f.fetchApi).toHaveBeenCalledTimes(1);
    const [url, options] = f.fetchApi.mock.calls[0]!;
    expect(url).toBe("https://api.crustdata.com/person/search/autocomplete");
    expect(options).toMatchObject({
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: { "x-api-version": "2025-11-01" },
    });
    expect(JSON.parse(String(options?.body))).toEqual({
      field: "experience.employment_details.current.name",
      query: "Synthetic Engines",
      limit: 10,
    });
  });
  it("empty suggestions stay answered without claiming an exhaustive vocabulary", async () => {
    expect(
      await adapter({ suggestions: [] }).provider.check(input),
    ).toMatchObject({
      outcome: "answered",
      suggestions: [],
      creditsUsedMilli: null,
    });
  });
  it.each([
    { suggestions: [{ value: "Known", email: "private@example.test" }] },
    { suggestions: Array.from({ length: 11 }, () => ({ value: "Known" })) },
    { suggestions: [{ value: "" }] },
  ])(
    "refuses unbounded or unexpected output without leaking raw fields",
    async (body) => {
      expect(await adapter(body).provider.check(input)).toEqual({
        outcome: "unverified",
        suggestions: [],
        creditsUsedMilli: null,
        retryAfterMs: null,
      });
    },
  );
  it("retains unexpected billing and cooldown while refusing free-endpoint success", async () => {
    const f = adapter(
      { suggestions: [{ value: "Synthetic Engines" }] },
      { "x-credits-used": "0.001", "x-ratelimit-reset": "10" },
    );
    expect(await f.provider.check(input)).toMatchObject({
      outcome: "unverified",
      suggestions: [],
      creditsUsedMilli: 1,
      retryAfterMs: 10000,
    });
  });
  it("reports the rate-window reset as a cooldown only once the window is spent", async () => {
    // The live account answers every autocomplete with a 60-second window
    // reset while 299 of 300 requests remain.
    const body = { suggestions: [{ value: "Synthetic Engines" }] };
    const open = adapter(body, {
      "x-ratelimit-limit": "300",
      "x-ratelimit-remaining": "299",
      "x-ratelimit-reset": "60",
    });
    expect(await open.provider.check(input)).toMatchObject({
      outcome: "answered",
      retryAfterMs: null,
    });
    const spent = adapter(body, {
      "x-ratelimit-remaining": "0",
      "x-ratelimit-reset": "60",
    });
    expect(await spent.provider.check(input)).toMatchObject({
      outcome: "answered",
      retryAfterMs: 60_000,
    });
  });
  it("never retries HTTP refusal or missing configuration", async () => {
    const f = adapter(
      { error: "PRIVATE_ERROR" },
      { "x-ratelimit-remaining": "12", "x-ratelimit-reset": "45" },
      429,
    );
    expect(await f.provider.check(input)).toMatchObject({
      outcome: "unverified",
      retryAfterMs: 45_000,
    });
    expect(f.fetchApi).toHaveBeenCalledTimes(1);
    await createCrustStrategyAutocomplete({
      apiKey: undefined,
      fetchApi: f.fetchApi,
    }).check(input);
    expect(f.fetchApi).toHaveBeenCalledTimes(1);
  });
  it("covers stalled body with the same deadline as fetch", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(new ReadableStream({ start() {} }), {
        headers: {
          "content-type": "application/json",
          "x-credits-used": "0.001",
        },
      }),
    );
    expect(
      await createCrustStrategyAutocomplete({
        apiKey: "synthetic",
        fetchApi,
        timeoutMs: 5,
      }).check(input),
    ).toMatchObject({ outcome: "unverified", creditsUsedMilli: 1 });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });
});
