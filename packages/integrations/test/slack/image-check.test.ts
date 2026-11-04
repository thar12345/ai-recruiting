import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { createSlackImageChecker } from "../../src/slack/image-check/index.ts";

type Answer = Readonly<{
  headers?: Readonly<Record<string, string>>;
  statusCode: number;
}>;

const publicAddress = Object.freeze({
  address: "93.184.216.34",
  family: 4 as const,
});

function checker(
  answers: Readonly<Record<string, Answer | Error>>,
  addresses: Readonly<
    Record<string, readonly { address: string; family: 4 | 6 }[]>
  > = {},
) {
  const requested: string[] = [];
  const closed: string[] = [];
  const resolver = {
    lookup: vi.fn(async (hostname: string) => {
      if (hostname === "missing.example.test") throw new Error("ENOTFOUND");
      return addresses[hostname] ?? [publicAddress];
    }),
  };
  const transport = {
    request: vi.fn(async ({ url }: { url: URL }) => {
      requested.push(url.href);
      const answer = answers[url.href];
      if (answer === undefined || answer instanceof Error) {
        throw answer ?? new Error("unexpected request");
      }
      return {
        body: (async function* () {})(),
        close: () => closed.push(url.href),
        connectedAddress: publicAddress.address,
        headers: answer.headers ?? {},
        statusCode: answer.statusCode,
      };
    }),
  };
  return {
    check: createSlackImageChecker({ resolver, transport }).check,
    closed,
    requested,
    transport,
  };
}

const png = { "content-type": "image/png" };

describe("createSlackImageChecker", () => {
  it.each([
    ["a PNG", png],
    ["a JPEG with a charset", { "content-type": "image/jpeg; charset=binary" }],
    ["a GIF", { "content-type": "IMAGE/GIF" }],
  ])("accepts %s answered 200", async (_name, headers) => {
    const { check, closed } = checker({
      "https://images.example.test/a": { headers, statusCode: 200 },
    });
    await expect(check("https://images.example.test/a")).resolves.toBe(
      "accepted",
    );
    expect(closed).toEqual(["https://images.example.test/a"]);
  });

  it.each([
    ["a 404 with an image body, which a browser still draws", 404, png],
    ["an HTML page", 200, { "content-type": "text/html" }],
    ["an SVG", 200, { "content-type": "image/svg+xml" }],
    [
      "a favicon type Slack does not document",
      200,
      { "content-type": "image/x-icon" },
    ],
    ["an answer with no type", 200, {}],
  ])("refuses %s", async (_name, statusCode, headers) => {
    const { check } = checker({
      "https://images.example.test/a": { headers, statusCode },
    });
    await expect(check("https://images.example.test/a")).resolves.toBe(
      "refused",
    );
  });

  it("follows a redirect to an image", async () => {
    const { check, requested } = checker({
      "https://images.example.test/a": {
        headers: { location: "/b.png" },
        statusCode: 302,
      },
      "https://images.example.test/b.png": { headers: png, statusCode: 200 },
    });
    await expect(check("https://images.example.test/a")).resolves.toBe(
      "accepted",
    );
    expect(requested).toEqual([
      "https://images.example.test/a",
      "https://images.example.test/b.png",
    ]);
  });

  it("refuses a redirect off https and a redirect chain past the limit", async () => {
    const offHttps = checker({
      "https://images.example.test/a": {
        headers: { location: "http://images.example.test/b" },
        statusCode: 301,
      },
    });
    await expect(offHttps.check("https://images.example.test/a")).resolves.toBe(
      "refused",
    );
    const loop = checker({
      "https://images.example.test/a": {
        headers: { location: "https://images.example.test/a" },
        statusCode: 302,
      },
    });
    await expect(loop.check("https://images.example.test/a")).resolves.toBe(
      "refused",
    );
    expect(loop.transport.request).toHaveBeenCalledTimes(4);
  });

  it.each([
    "http://images.example.test/a.png",
    "https://user:secret@images.example.test/a.png",
    "https://images.example.test:8443/a.png",
    "not a url",
  ])("refuses %s without a request", async (imageUrl) => {
    const { check, transport } = checker({});
    await expect(check(imageUrl)).resolves.toBe("refused");
    expect(transport.request).not.toHaveBeenCalled();
  });

  it("never connects to a host that resolves only to private addresses", async () => {
    const { check, transport } = checker(
      {},
      {
        "internal.example.test": [
          { address: "10.0.0.5", family: 4 },
          { address: "::1", family: 6 },
        ],
      },
    );
    await expect(check("https://internal.example.test/a.png")).resolves.toBe(
      "refused",
    );
    expect(transport.request).not.toHaveBeenCalled();
  });

  it("is unverified when the host cannot be resolved or answered", async () => {
    const { check } = checker({
      "https://images.example.test/a": new Error("timeout"),
    });
    await expect(check("https://missing.example.test/a.png")).resolves.toBe(
      "unverified",
    );
    await expect(check("https://images.example.test/a")).resolves.toBe(
      "unverified",
    );
  });
});
