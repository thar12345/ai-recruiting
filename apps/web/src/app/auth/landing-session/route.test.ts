// @vitest-environment node

import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const readActiveMember = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/require-member", () => ({ readActiveMember }));

import { GET, HEAD } from "./route";

const landing =
  "https://provena-cofounder-preview.stormy-auk-0564.chatgpt.site";
const endpoint = "https://os.provena.test/auth/landing-session";

function navigate(headers: Record<string, string> = {}, search = "") {
  return new NextRequest(`${endpoint}${search}`, {
    headers: {
      referer: `${landing}/`,
      "sec-fetch-mode": "navigate",
      "sec-fetch-dest": "document",
      ...headers,
    },
  });
}

describe("landing session handoff", () => {
  beforeEach(() => {
    readActiveMember.mockReset();
  });

  it("answers an anonymous probe only for the approved preview origin", () => {
    const probe = (origin: string) =>
      HEAD(new NextRequest(endpoint, { method: "HEAD", headers: { origin } }));
    const available = probe(landing);
    expect(available.status).toBe(204);
    expect(available.headers.get("access-control-allow-origin")).toBe(landing);
    expect(available.headers.has("access-control-allow-credentials")).toBe(
      false,
    );
    expect(probe("https://other.test").status).toBe(404);
    expect(readActiveMember).not.toHaveBeenCalled();
  });

  it.each(["active", "unauthenticated", "forbidden", "unavailable"])(
    "returns only the dashboard decision when Member status is %s",
    async (status) => {
      readActiveMember.mockResolvedValue({ status });
      const response = await GET(navigate());
      const state = status === "active" ? "active" : "inactive";
      expect(response.status).toBe(303);
      expect(response.headers.get("location")).toBe(
        `${landing}/#provena-session-${state}`,
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(await response.text()).toBe("");
    },
  );

  it("gives no session information to a different referrer", async () => {
    const response = await GET(navigate({ referer: `${landing}.other.test/` }));
    expect(response.headers.get("location")).toBe(
      `${landing}/#provena-session-inactive`,
    );
    expect(readActiveMember).not.toHaveBeenCalled();
  });

  it("returns visitors to the preview if the Member check fails unexpectedly", async () => {
    readActiveMember.mockRejectedValue(new Error("Member check failed"));
    const response = await GET(navigate());
    expect(response.headers.get("location")).toBe(
      `${landing}/#provena-session-inactive`,
    );
  });

  it("refuses embedded requests and query-supplied redirect destinations", async () => {
    const frame = await GET(navigate({ "sec-fetch-dest": "iframe" }));
    const redirect = await GET(navigate({}, "?next=https://other.test/"));
    expect(frame.status).toBe(404);
    expect(redirect.status).toBe(404);
    expect(frame.headers.has("location")).toBe(false);
    expect(redirect.headers.has("location")).toBe(false);
    expect(readActiveMember).not.toHaveBeenCalled();
  });
});
