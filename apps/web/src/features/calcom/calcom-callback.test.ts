// @vitest-environment node
import { createHash, randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/a2-outbox-wake", () => ({
  scheduleCommittedOutboxWake: vi.fn(),
}));
vi.mock("@provena/config/web-server", () => ({ loadWebServerConfig: vi.fn() }));
vi.mock("@provena/database", () => ({ createDatabase: vi.fn() }));

import { createCalcomSecretCipher } from "@provena/integrations/calcom/ingress";

import { createHandleCalcomCallback } from "./calcom-callback.server";

const token = "t".repeat(43);
const state = "s".repeat(43);
const id = "00000000-0000-4000-8000-000000000001";
const cipher = createCalcomSecretCipher([
  { version: 1, key: randomBytes(32).toString("base64") },
]);

function rig(
  result: unknown = {
    outcome: "accepted",
    outboxEventId: id,
    correlationId: id,
  },
) {
  const complete = vi.fn().mockResolvedValue(result);
  const wake = vi.fn();
  const handle = createHandleCalcomCallback({
    createStore: () => ({
      completeCalcomOAuth: complete,
      close: vi.fn().mockResolvedValue(undefined),
    }),
    runtime: () => ({
      cipher,
      oauth: { clientId: "c", redirectUri: "https://a.example/cb" },
    }),
    wake,
  });
  return { complete, wake, handle };
}

const request = (query: string, cookie = `provena_calcom_connect=${token}`) =>
  new Request(`https://app.example.test/connect/calcom/callback?${query}`, {
    headers: { cookie },
  });

describe("cal.com OAuth callback", () => {
  it("stores the encrypted code under the hashed state and returns to the link", async () => {
    const r = rig();
    const response = await r.handle(
      request(`code=one-time-code&state=${state}`),
    );
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      `https://app.example.test/connect/calcom/${token}`,
    );
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
    const [stateHash, envelope] = r.complete.mock.calls[0] ?? [];
    expect(stateHash).toBe(createHash("sha256").update(state).digest("hex"));
    expect(envelope).not.toContain("one-time-code");
    expect(cipher.decrypt("authorization_code", envelope)).toBe(
      "one-time-code",
    );
    expect(r.wake).toHaveBeenCalledWith({
      correlationId: id,
      outboxEventId: id,
    });
  });

  it("stores nothing for a denial, a malformed state or a missing cookie", async () => {
    const r = rig();
    expect(
      (await r.handle(request(`error=access_denied&state=${state}`))).status,
    ).toBe(303);
    expect((await r.handle(request("code=x&state=short"))).status).toBe(303);
    expect(r.complete).not.toHaveBeenCalled();
    expect((await r.handle(request(`code=x&state=${state}`, ""))).status).toBe(
      400,
    );
  });

  it("still returns to the link when the state was already used", async () => {
    const r = rig({ outcome: "unavailable" });
    const response = await r.handle(request(`code=x&state=${state}`));
    expect(response.status).toBe(303);
    expect(r.wake).not.toHaveBeenCalled();
  });
});
