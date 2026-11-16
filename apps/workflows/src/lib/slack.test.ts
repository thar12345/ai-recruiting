// @vitest-environment node

import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { info } = vi.hoisted(() => ({ info: vi.fn() }));
vi.mock("../observability", () => ({ workflowsLogger: { info } }));

import { unavailableSlackPort } from "@provena/application";

import { createInternalSlack, createSlack, recordSlackCall } from "./slack";

const token = "xoxb-synthetic-bot-token-000000";

describe("Slack composition root", () => {
  it("selects the unavailable port while the gate is off, even with a token", async () => {
    const fetchApi = vi.fn();
    const port = createSlack(
      { slackBotToken: token, slackClientApprovalEnabled: false },
      { fetchApi },
    );

    expect(port).toBe(unavailableSlackPort);
    expect(await port.authTest()).toEqual({
      error: "provider_not_configured",
      ok: false,
    });
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("selects the unavailable port with the gate on and no token", () => {
    const fetchApi = vi.fn();

    expect(
      createSlack({ slackClientApprovalEnabled: true }, { fetchApi }),
    ).toBe(unavailableSlackPort);
    expect(fetchApi).not.toHaveBeenCalled();
  });

  it("constructs the Web API client only with the gate and token, and logs no token or id", async () => {
    const fetchApi = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe(
        `Bearer ${token}`,
      );
      return Response.json({
        ok: true,
        team: "Provena",
        team_id: "T0SYNTHETIC",
        user_id: "U0SYNTHETICBOT",
      });
    });
    const port = createSlack(
      { slackBotToken: token, slackClientApprovalEnabled: true },
      { fetchApi },
    );

    expect(port).not.toBe(unavailableSlackPort);
    const identity = await port.authTest();
    expect(identity).toMatchObject({ ok: true });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledTimes(1);
    const [fields, message] = info.mock.calls[0] ?? [];
    expect(message).toBe("slack_call");
    expect(fields).toEqual({
      elapsed_ms: expect.any(Number),
      error: null,
      method: "auth.test",
      ok: true,
    });
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).not.toContain(token);
    expect(logged).not.toContain("T0SYNTHETIC");
    expect(logged).not.toContain("U0SYNTHETICBOT");
  });

  it("builds the internal alert client from the token and channel, without the client-approval gate", async () => {
    const fetchApi = vi.fn(async () =>
      Response.json({
        ok: true,
        channel: "C0INTERNAL1",
        ts: "1700000000.000100",
      }),
    );
    const port = createInternalSlack(
      { slackBotToken: token, slackInterestedReplyChannelId: "C0INTERNAL1" },
      { fetchApi },
    );
    expect(port).not.toBe(unavailableSlackPort);
    await port.postMessage({ channelId: "C0INTERNAL1", text: "synthetic" });
    expect(fetchApi).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ slackInterestedReplyChannelId: "C0INTERNAL1" }],
    [{ slackBotToken: token }],
    [{}],
  ])(
    "selects the unavailable internal port without both the token and the channel",
    (config) => {
      const fetchApi = vi.fn();
      expect(createInternalSlack(config, { fetchApi })).toBe(
        unavailableSlackPort,
      );
      expect(fetchApi).not.toHaveBeenCalled();
    },
  );

  it("records a refused call by its error token alone", () => {
    info.mockClear();
    recordSlackCall({
      elapsedMs: 12,
      error: "ratelimited",
      method: "conversations.info",
      ok: false,
    });

    expect(info).toHaveBeenCalledExactlyOnceWith(
      {
        elapsed_ms: 12,
        error: "ratelimited",
        method: "conversations.info",
        ok: false,
      },
      "slack_call",
    );
  });
});
