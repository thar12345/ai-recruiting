// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { createSearchRequestHandler } from "./handler";

vi.mock("server-only", () => ({}));

const origin = "http://127.0.0.1:3100";
const requestId = "00000000-0000-4000-8000-000000000301";
const outboxEventId = "00000000-0000-4000-8000-000000000302";
const fields = {
  name: "Alex Example",
  email: "alex@example.test",
  company: "Example Inc.",
  website: "",
  role: "Engineer",
  stage: "Series A",
  timing: "As soon as possible",
  location: "Remote",
  notes: "",
};

function post(
  body: string,
  requestOrigin = origin,
  url = "http://localhost:3000",
  host = new URL(url).host,
) {
  return new Request(url + "/api/search-requests", {
    method: "POST",
    headers: {
      host,
      origin: requestOrigin,
      "content-type": "application/json",
    },
    body,
  });
}

function rig(appEnv: "local" | "test" = "test") {
  const enqueue = vi
    .fn()
    .mockResolvedValue({ outcome: "accepted", outboxEventId });
  const wake = vi.fn();
  const reportUnavailable = vi.fn();
  return {
    enqueue,
    wake,
    reportUnavailable,
    handle: createSearchRequestHandler({
      loadOriginConfig: () => ({ appEnv, appOrigin: origin }),
      enqueue,
      wake,
      reportUnavailable,
    }),
  };
}

describe("public search intake", () => {
  it.each([
    [{ email: "ALEX@example.test" }, { email: "alex@example.test" }],
    [
      { name: "  Alex Example  ", email: "ALEX@example.test" },
      { name: "Alex Example", email: "alex@example.test" },
    ],
    [
      { email: "alex@example.test", website: "" },
      { email: "alex@example.test" },
    ],
    [
      { email: "alex@example.test", website: "https://example.test" },
      { email: "alex@example.test", website: "https://example.test" },
    ],
  ])(
    "accepts a waitlist signup with an optional website",
    async (request, stored) => {
      const { enqueue, handle } = rig();
      expect(
        (await handle(post(JSON.stringify({ requestId, request })))).status,
      ).toBe(201);
      expect(enqueue).toHaveBeenCalledWith(
        requestId,
        expect.any(String),
        stored,
      );
    },
  );

  it.each([
    { email: "invalid" },
    { email: "alex@example.test", name: " " },
    { email: "alex@example.test", name: "x".repeat(101) },
    { email: "alex@example.test", website: "javascript:alert(1)" },
    { email: "alex@example.test", website: "https:example.test" },
    { email: "alex@example.test", website: "https://@example.test" },
    { email: "alex@example.test", website: "https://user:pass@example.test" },
    { email: "alex@example.test", role: "Engineer" },
  ])(
    "rejects invalid or partial waitlist submissions before enqueueing",
    async (request) => {
      const { enqueue, handle } = rig();
      expect(
        (await handle(post(JSON.stringify({ requestId, request })))).status,
      ).toBe(400);
      expect(enqueue).not.toHaveBeenCalled();
    },
  );

  it("stores validated data and wakes only after acceptance", async () => {
    const { enqueue, wake, handle } = rig();
    const response = await handle(
      post(JSON.stringify({ requestId, request: fields })),
    );
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({ outcome: "accepted" });
    expect(enqueue).toHaveBeenCalledWith(requestId, expect.any(String), fields);
    expect(wake).toHaveBeenCalledWith({
      correlationId: expect.any(String),
      outboxEventId,
    });
    expect(enqueue.mock.invocationCallOrder[0]).toBeLessThan(
      wake.mock.invocationCallOrder[0]!,
    );
  });

  it("refuses cross-origin, oversized and malformed submissions without touching the store", async () => {
    const { enqueue, handle } = rig();
    expect((await handle(post("{}", "https://outside.example"))).status).toBe(
      403,
    );
    expect((await handle(post(" ".repeat(8193)))).status).toBe(413);
    expect((await handle(post("null"))).status).toBe(400);
    expect(
      (
        await handle(
          post(
            JSON.stringify({
              requestId,
              request: { ...fields, website: "javascript:alert(1)" },
            }),
          ),
        )
      ).status,
    ).toBe(400);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("accepts same-origin submissions on a loopback development preview", async () => {
    const { enqueue, handle } = rig("local");
    const preview = "http://127.0.0.1:3217";
    const input = JSON.stringify({ requestId, request: fields });
    expect((await handle(post(input, origin, preview))).status).toBe(403);
    expect(
      (
        await handle(
          post(input, preview, "http://localhost:3217", "127.0.0.1:3217"),
        )
      ).status,
    ).toBe(201);
    expect(enqueue).toHaveBeenCalledOnce();
  });

  it.each([
    ["duplicate", 200],
    ["conflict", 409],
    ["rate_limited", 429],
  ])("returns %s without another wake", async (outcome, status) => {
    const { enqueue, wake, handle } = rig();
    enqueue.mockResolvedValue({ outcome });
    expect(
      (await handle(post(JSON.stringify({ requestId, request: fields }))))
        .status,
    ).toBe(status);
    expect(wake).not.toHaveBeenCalled();
  });

  it("keeps database failures and input details out of the response", async () => {
    const { enqueue, reportUnavailable, handle } = rig();
    enqueue.mockRejectedValue(new Error("synthetic database detail"));
    const result = await handle(
      post(JSON.stringify({ requestId, request: fields })),
    );
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ outcome: "unavailable" });
    expect(reportUnavailable).toHaveBeenCalledWith(expect.any(String));
  });
});
