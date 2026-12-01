import { describe, expect, it } from "vitest";

import { FakeMcpClientMetadataFetcher } from "../src/index.js";

describe("FakeMcpClientMetadataFetcher", () => {
  it("serves a document, a failure and an unlisted host, and records each request", async () => {
    const fake = new FakeMcpClientMetadataFetcher()
      .serve("https://client.example.test/a", { client_id: "a" })
      .fail("https://client.example.test/b", "too_large");
    await expect(
      fake.fetch("https://client.example.test/a"),
    ).resolves.toStrictEqual({
      ok: true,
      document: { client_id: "a" },
    });
    await expect(
      fake.fetch("https://client.example.test/b"),
    ).resolves.toStrictEqual({
      ok: false,
      reason: "too_large",
    });
    await expect(
      fake.fetch("https://client.example.test/c"),
    ).resolves.toStrictEqual({
      ok: false,
      reason: "fetch_failed",
    });
    expect(fake.requested).toStrictEqual([
      "https://client.example.test/a",
      "https://client.example.test/b",
      "https://client.example.test/c",
    ]);
  });
});
