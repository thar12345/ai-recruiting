// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireActiveMember: vi.fn(),
  requestSendingOrderCheck: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/require-member", () => ({
  requireActiveMember: mocks.requireActiveMember,
}));
vi.mock("@/lib/workflows/sending-orders-client", () => ({
  requestSendingOrderCheck: mocks.requestSendingOrderCheck,
}));

import { POST } from "./route";

function request(body: unknown, contentType = "application/json") {
  return new Request("http://localhost/api/sending-domain-suggestions", {
    method: "POST",
    headers: { "content-type": contentType },
    body: JSON.stringify(body),
  });
}
const input = { domainName: "northwindcareers.com", mode: "suggestions" };

describe("POST /api/sending-domain-suggestions", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.requireActiveMember.mockResolvedValue({ id: "synthetic-member" });
    mocks.requestSendingOrderCheck.mockResolvedValue({
      outcome: "suggestions",
      suggestions: ["northwindhiring.com"],
    });
  });

  it("requires an active Member before parsing or calling workflows", async () => {
    mocks.requireActiveMember.mockRejectedValue(new Error("NEXT_REDIRECT"));
    const submitted = request(input);
    const parse = vi.spyOn(submitted, "json");
    await expect(POST(submitted)).rejects.toThrow("NEXT_REDIRECT");
    expect(parse).not.toHaveBeenCalled();
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });

  it("normalizes the domain and returns private, uncached suggestions", async () => {
    const response = await POST(
      request({ ...input, domainName: " NorthwindCareers.com " }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual({
      outcome: "suggestions",
      suggestions: ["northwindhiring.com"],
    });
    expect(mocks.requestSendingOrderCheck).toHaveBeenCalledWith(
      input,
      expect.any(String),
    );
  });

  it.each([
    { ...input, mode: "domain" },
    { ...input, domainName: "https://invalid" },
    { ...input, actorMemberId: "forged" },
    null,
  ])("refuses invalid input without a provider request: %j", async (body) => {
    const response = await POST(request(body));
    expect(response.status).toBe(400);
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });

  it("rejects cross-origin simple request content types", async () => {
    const response = await POST(request(input, "text/plain"));
    expect(response.status).toBe(415);
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });

  it("refuses malformed JSON", async () => {
    const response = await POST(
      new Request("http://localhost/api/sending-domain-suggestions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
    );
    expect(response.status).toBe(400);
    expect(mocks.requestSendingOrderCheck).not.toHaveBeenCalled();
  });

  it("carries an unavailable suggestions response without inventing a domain verdict", async () => {
    const unavailable = {
      outcome: "unverified",
      reason: "provider_unavailable",
    };
    mocks.requestSendingOrderCheck.mockResolvedValue(unavailable);
    expect(await (await POST(request(input))).json()).toEqual(unavailable);
  });
});
