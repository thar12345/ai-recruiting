// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { GET } from "./route";

function getAsset(asset: string[]) {
  return GET(
    new Request(`https://provena.test/landing-assets/${asset.join("/")}`),
    {
      params: Promise.resolve({ asset }),
    },
  );
}

describe("landing assets", () => {
  it.each([
    [["styles.css"], "text/css"],
    [["site.js"], "text/javascript"],
    [["intelligence", "styles.css"], "text/css"],
    [["intelligence", "site.js"], "text/javascript"],
    [["assets", "provena-mark.svg"], "image/svg+xml"],
  ])("serves %j as %s", async (asset, contentType) => {
    const response = await getAsset(asset);

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toBe(contentType);
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  });

  it("serves the archived page its own stylesheet, not the home page's", async () => {
    const home = await (await getAsset(["styles.css"])).text();
    const archived = await (
      await getAsset(["intelligence", "styles.css"])
    ).text();

    expect(archived).not.toBe(home);
    expect(archived).toContain(".intelligence-request");
  });

  it.each([
    ["index.html"],
    ["intelligence", "index.html"],
    ["intelligence", "assets"],
    ["intelligence", "styles.css", "extra"],
    ["assets", "..%2Fsite.js"],
    ["assets", "README.md"],
    ["README.md"],
    ["film", "sequence.mjs"],
  ])("refuses %j", async (...asset) => {
    expect((await getAsset(asset)).status).toBe(404);
  });
});
