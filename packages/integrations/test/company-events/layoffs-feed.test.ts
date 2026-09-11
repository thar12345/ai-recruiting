import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { unavailableCompanyEventsFeed } from "@provena/application";

import {
  companyEventsFeedByteLimit,
  createLayoffsCompanyEventsFeed,
} from "../../src/company-events/layoffs-feed.ts";

const context = () =>
  Object.freeze({
    correlationId: "feed-test",
    deadline: new Date(Date.now() + 10_000),
  });

describe("layoffs company events feed", () => {
  it.each([null, "http://feeds.example.test/layoffs.csv", "not a url"])(
    "is unavailable without an HTTPS address (%s)",
    (url) => {
      expect(createLayoffsCompanyEventsFeed({ fetchApi: vi.fn(), url })).toBe(
        unavailableCompanyEventsFeed,
      );
    },
  );

  it("reads one bounded CSV without credentials or redirects", async () => {
    const fetchApi = vi.fn(
      async () =>
        new Response("Company,Date\nSynthetic Layoff Co,2026-08-01\n", {
          headers: { "content-type": "text/csv; charset=utf-8" },
        }),
    );
    const feed = createLayoffsCompanyEventsFeed({
      fetchApi,
      url: "https://feeds.example.test/layoffs.csv",
    });
    await expect(feed.fetchCsv(context())).resolves.toEqual({
      outcome: "fetched",
      text: "Company,Date\nSynthetic Layoff Co,2026-08-01\n",
    });
    expect(fetchApi).toHaveBeenCalledWith(
      "https://feeds.example.test/layoffs.csv",
      expect.objectContaining({
        credentials: "omit",
        method: "GET",
        redirect: "error",
      }),
    );
  });

  it.each([
    [new Response("x", { status: 503 }), "feed_unavailable"],
    [
      new Response("<html>", { headers: { "content-type": "text/html" } }),
      "feed_response_malformed",
    ],
    [
      new Response(new Uint8Array(companyEventsFeedByteLimit + 1), {
        headers: { "content-type": "text/csv" },
      }),
      "feed_response_oversized",
    ],
    [
      new Response(new Uint8Array([0xff, 0xfe, 0xfd]), {
        headers: { "content-type": "text/csv" },
      }),
      "feed_response_malformed",
    ],
  ] as const)("fails closed on a bad response", async (response, errorCode) => {
    const feed = createLayoffsCompanyEventsFeed({
      fetchApi: vi.fn(async () => response),
      url: "https://feeds.example.test/layoffs.csv",
    });
    await expect(feed.fetchCsv(context())).resolves.toEqual({
      errorCode,
      outcome: "failed",
    });
  });

  it("does not start past the deadline", async () => {
    const fetchApi = vi.fn();
    const feed = createLayoffsCompanyEventsFeed({
      fetchApi,
      url: "https://feeds.example.test/layoffs.csv",
    });
    await expect(
      feed.fetchCsv({
        correlationId: "late",
        deadline: new Date(Date.now() - 1),
      }),
    ).resolves.toEqual({ errorCode: "feed_timeout", outcome: "failed" });
    expect(fetchApi).not.toHaveBeenCalled();
  });
});
