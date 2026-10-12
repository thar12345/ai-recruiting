import { slackPortMethods } from "@provena/application";
import { describe, expect, it, vi } from "vitest";

import {
  createSlackClient,
  encodeSlackForm,
  type SlackCallRecord,
} from "../../src/slack/execution/index.ts";
import { createSlackInteractive } from "../../src/slack/interactive/index.ts";

const token = "xoxb-synthetic-bot-token-000";

function jsonResponse(
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function harness(...responses: Response[]) {
  const fetchApi = vi.fn<typeof fetch>();
  for (const response of responses) fetchApi.mockResolvedValueOnce(response);
  const calls: SlackCallRecord[] = [];
  let tick = 1_000;
  const client = createSlackClient({
    botToken: token,
    fetchApi,
    recordCall: (call) => calls.push(call),
    now: () => (tick += 7),
  });
  return { calls, client, fetchApi };
}

function sentRequest(
  fetchApi: ReturnType<typeof vi.fn<typeof fetch>>,
  index = 0,
) {
  const call = fetchApi.mock.calls[index];
  if (call === undefined) throw new Error("no request was sent");
  const [url, init] = call;
  if (init === undefined) throw new Error("no request init was sent");
  const headers = new Headers(init.headers);
  return {
    url: String(url),
    method: init.method,
    body: String(init.body),
    authorization: headers.get("authorization"),
    contentType: headers.get("content-type"),
  };
}

/** Walks every string in a value, so a token can be searched for anywhere. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (typeof value === "object" && value !== null) {
    return Object.values(value).flatMap(strings);
  }
  return [];
}

describe("encodeSlackForm", () => {
  it("carries strings as they are, nested values as JSON, and drops nullish ones", () => {
    expect(
      encodeSlackForm({
        channel: "C0WARP1",
        is_private: true,
        limit: 200,
        blocks: [{ type: "divider" }],
        cursor: undefined,
        thread_ts: null,
      }),
    ).toBe(
      "channel=C0WARP1&is_private=true&limit=200&blocks=%5B%7B%22type%22%3A%22divider%22%7D%5D",
    );
  });
});

describe("createSlackClient", () => {
  it("implements exactly the port's methods", () => {
    const { client } = harness();
    expect(Object.keys(client).sort()).toEqual([...slackPortMethods].sort());
  });

  it("posts conversations.create as the exact form body with the bearer header", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({
        ok: true,
        channel: { id: "C0NEW1", name: "warp-provena" },
      }),
    );

    const result = await client.createPrivateChannel({ name: "warp-provena" });

    expect(result).toEqual({ ok: true, value: { channelId: "C0NEW1" } });
    expect(sentRequest(fetchApi)).toEqual({
      url: "https://slack.com/api/conversations.create",
      method: "POST",
      body: "name=warp-provena&is_private=true",
      authorization: `Bearer ${token}`,
      contentType: "application/x-www-form-urlencoded; charset=utf-8",
    });
  });

  it("posts chat.postEphemeral as the exact form body", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({ ok: true, message_ts: "1758542400.000200" }),
    );

    const result = await client.postEphemeral({
      channelId: "C0SHARED1",
      userId: "U0WARP1",
      text: "Provena withdrew Ada Sample. No decision is needed.",
    });

    expect(result).toEqual({ ok: true, value: {} });
    expect(sentRequest(fetchApi).body).toBe(
      "channel=C0SHARED1&user=U0WARP1&text=Provena+withdrew+Ada+Sample.+No+decision+is+needed.",
    );
  });

  it("carries blocks, thread_ts and metadata on chat.postMessage as JSON fields", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({ ok: true, channel: "C0SHARED1", ts: "1758542400.000300" }),
    );

    const result = await client.postMessage({
      channelId: "C0SHARED1",
      text: "Ada Sample for Head of Design",
      blocks: [{ type: "divider" }],
      threadTs: "1758542400.000100",
      metadata: {
        eventType: "provena_submission",
        eventPayload: { nonce: "n1" },
      },
    });

    expect(result).toEqual({ ok: true, value: { ts: "1758542400.000300" } });
    const form = new URLSearchParams(sentRequest(fetchApi).body);
    expect([...form.keys()]).toEqual([
      "channel",
      "text",
      "blocks",
      "thread_ts",
      "metadata",
    ]);
    expect(JSON.parse(form.get("blocks") ?? "")).toEqual([{ type: "divider" }]);
    expect(form.get("thread_ts")).toBe("1758542400.000100");
    expect(JSON.parse(form.get("metadata") ?? "")).toEqual({
      event_type: "provena_submission",
      event_payload: { nonce: "n1" },
    });
  });

  it("maps HTTP 429 to ratelimited with Slack's Retry-After and does not retry", async () => {
    const { calls, client, fetchApi } = harness(
      new Response("", { status: 429, headers: { "retry-after": "30" } }),
    );

    const result = await client.getUserInfo({ userId: "U0WARP1" });

    expect(result).toEqual({
      ok: false,
      error: "ratelimited",
      retryAfterSeconds: 30,
    });
    expect(fetchApi).toHaveBeenCalledTimes(1);
    expect(calls).toEqual([
      { method: "users.info", ok: false, error: "ratelimited", elapsedMs: 7 },
    ]);
  });

  it("omits retryAfterSeconds when the 429 carries no usable header", async () => {
    const { client } = harness(new Response("", { status: 429 }));
    expect(await client.getUserInfo({ userId: "U0WARP1" })).toEqual({
      ok: false,
      error: "ratelimited",
    });
  });

  it("maps Slack's own { ok: false, error } to the failure token verbatim", async () => {
    const { calls, client } = harness(
      jsonResponse({ ok: false, error: "name_taken" }),
    );

    expect(await client.createPrivateChannel({ name: "warp-provena" })).toEqual(
      {
        ok: false,
        error: "name_taken",
      },
    );
    expect(calls).toEqual([
      {
        method: "conversations.create",
        ok: false,
        error: "name_taken",
        elapsedMs: 7,
      },
    ]);
  });

  it("names a body that is not JSON or not the method's shape without throwing", async () => {
    const { client } = harness(
      new Response("<html>gateway timeout</html>", { status: 504 }),
      jsonResponse({ ok: true, unexpected: "shape" }),
    );

    expect(await client.authTest()).toEqual({
      ok: false,
      error: "response_not_json",
    });
    expect(await client.authTest()).toEqual({
      ok: false,
      error: "response_malformed",
    });
  });

  it("never lets the token into a returned failure, a call record or a thrown error", async () => {
    const { calls, client } = harness(
      jsonResponse({ ok: false, error: "invalid_auth" }),
    );
    const failure = await client.authTest();
    expect(strings(failure).some((value) => value.includes(token))).toBe(false);
    expect(strings(calls).some((value) => value.includes(token))).toBe(false);

    const fetchApi = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    const failing = createSlackClient({ botToken: token, fetchApi });
    await expect(failing.authTest()).rejects.toThrow("fetch failed");
    await expect(failing.authTest()).rejects.not.toThrow(token);
  });

  it("records a call whose transport failed before rethrowing", async () => {
    const calls: SlackCallRecord[] = [];
    const client = createSlackClient({
      botToken: token,
      fetchApi: vi
        .fn<typeof fetch>()
        .mockRejectedValueOnce(new TypeError("fetch failed")),
      recordCall: (call) => calls.push(call),
      now: () => 5,
    });
    await expect(client.authTest()).rejects.toThrow("fetch failed");
    expect(calls).toEqual([
      {
        method: "auth.test",
        ok: false,
        error: "transport_failed",
        elapsedMs: 0,
      },
    ]);
  });

  it("maps the read methods to the port's shapes", async () => {
    const { client } = harness(
      jsonResponse({
        ok: true,
        team_id: "T0PROVENA",
        user_id: "U0BOT1",
        team: "",
      }),
      jsonResponse({
        ok: true,
        channel: {
          id: "C0SHARED1",
          is_private: true,
          is_ext_shared: true,
          is_archived: false,
          name: "warp-provena",
          shared_team_ids: ["T0PROVENA", "T0WARP"],
        },
      }),
      jsonResponse({
        ok: true,
        user: {
          id: "U0WARP1",
          team_id: "T0WARP",
          is_stranger: true,
          real_name: "Jo Client",
          profile: { display_name: "" },
        },
      }),
      jsonResponse({
        ok: true,
        messages: [
          {
            ts: "1758542400.000100",
            user: "U0WARP1",
            text: "Looks good",
            thread_ts: "1758542400.000100",
            edited: { ts: "1758542500.000000" },
            files: [{ name: "cv.pdf", mimetype: "application/pdf" }],
          },
          { ts: "1758542400.000200", bot_id: "B0PROVENA" },
        ],
        response_metadata: { next_cursor: "" },
      }),
      jsonResponse({ ok: true, view: { id: "V0SYNTH1" } }),
      jsonResponse({
        ok: true,
        channel: "C0SHARED1",
        permalink:
          "https://provena.slack.com/archives/C0SHARED1/p1758542400000100",
      }),
    );

    expect(await client.authTest()).toEqual({
      ok: true,
      value: {
        teamId: "T0PROVENA",
        enterpriseId: null,
        botUserId: "U0BOT1",
        teamName: null,
      },
    });
    expect(await client.getChannelInfo({ channelId: "C0SHARED1" })).toEqual({
      ok: true,
      value: {
        isPrivate: true,
        isExtShared: true,
        isArchived: false,
        sharedTeamIds: ["T0PROVENA", "T0WARP"],
        name: "warp-provena",
      },
    });
    expect(await client.getUserInfo({ userId: "U0WARP1" })).toEqual({
      ok: true,
      value: {
        teamId: "T0WARP",
        isStranger: true,
        displayName: null,
        realName: "Jo Client",
      },
    });
    expect(
      await client.listThreadReplies({
        channelId: "C0SHARED1",
        threadTs: "1758542400.000100",
      }),
    ).toEqual({
      ok: true,
      value: {
        messages: [
          {
            ts: "1758542400.000100",
            userId: "U0WARP1",
            botId: null,
            text: "Looks good",
            edited: true,
            editedAt: "1758542500.000000",
            threadTs: "1758542400.000100",
            files: [
              { name: "cv.pdf", mimetype: "application/pdf", permalink: null },
            ],
          },
          {
            ts: "1758542400.000200",
            userId: null,
            botId: "B0PROVENA",
            text: "",
            edited: false,
            editedAt: null,
            threadTs: null,
            files: [],
          },
        ],
        nextCursor: null,
        hasMore: false,
      },
    });
    expect(
      await client.openView({
        triggerId: "123.456.synthetic",
        view: { type: "modal" },
      }),
    ).toEqual({ ok: true, value: { viewId: "V0SYNTH1" } });
    expect(
      await client.getPermalink({
        channelId: "C0SHARED1",
        ts: "1758542400.000100",
      }),
    ).toEqual({
      ok: true,
      value: {
        permalink:
          "https://provena.slack.com/archives/C0SHARED1/p1758542400000100",
      },
    });
  });

  it("invites by email and by user id without limiting the external member", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({ ok: true, invite_id: "I0SYNTH1" }),
      jsonResponse({ ok: true, invite_id: "I0SYNTH2" }),
      jsonResponse({ ok: true }),
    );

    expect(
      await client.inviteSharedByEmail({
        channelId: "C0SHARED1",
        email: "jo@warp.example",
      }),
    ).toEqual({ ok: true, value: { inviteId: "I0SYNTH1" } });
    expect(
      await client.inviteSharedByUserIds({
        channelId: "C0SHARED1",
        userIds: ["U0WARP1"],
      }),
    ).toEqual({ ok: true, value: { inviteId: "I0SYNTH2" } });
    expect(
      await client.inviteMembers({
        channelId: "C0SHARED1",
        userIds: ["U0CPL1", "U0CPL2"],
      }),
    ).toEqual({ ok: true, value: {} });

    expect(sentRequest(fetchApi, 0).body).toBe(
      "channel=C0SHARED1&emails=%5B%22jo%40warp.example%22%5D&external_limited=false",
    );
    expect(sentRequest(fetchApi, 1).body).toBe(
      "channel=C0SHARED1&user_ids=%5B%22U0WARP1%22%5D&external_limited=false",
    );
    expect(sentRequest(fetchApi, 2)).toMatchObject({
      url: "https://slack.com/api/conversations.invite",
      body: "channel=C0SHARED1&users=U0CPL1%2CU0CPL2",
    });
  });

  it("finds a private channel by name across pages and answers null when absent", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({
        ok: true,
        channels: [{ id: "C0OTHER", name: "other" }],
        response_metadata: { next_cursor: "page2" },
      }),
      jsonResponse({
        ok: true,
        channels: [{ id: "C0FOUND", name: "warp-provena" }],
        response_metadata: { next_cursor: "" },
      }),
      jsonResponse({ ok: true, channels: [], response_metadata: {} }),
    );

    expect(await client.findChannelByName({ name: "Warp-Provena" })).toEqual({
      ok: true,
      value: { channelId: "C0FOUND" },
    });
    expect(sentRequest(fetchApi, 0).body).toBe(
      "types=private_channel&exclude_archived=false&limit=1000",
    );
    expect(sentRequest(fetchApi, 1).body).toBe(
      "types=private_channel&exclude_archived=false&limit=1000&cursor=page2",
    );
    expect(await client.findChannelByName({ name: "missing" })).toEqual({
      ok: true,
      value: { channelId: null },
    });
  });
});

describe("createSlackInteractive", () => {
  it("aborts a slow interaction transport for the ingress to handle", async () => {
    const fetchApi = vi.fn<typeof fetch>(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => reject(new Error("synthetic abort")),
            { once: true },
          );
        }),
    );
    const interactive = createSlackInteractive({
      botToken: token,
      fetchApi,
      timeoutMs: 5,
    });
    const response = interactive.openView({
      triggerId: "synthetic",
      view: { type: "modal" },
    });
    await expect(response).rejects.toThrow("synthetic abort");
    expect(fetchApi.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it("bounds interaction HTTP requests with an abort signal and refuses unsafe bounds", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValue(jsonResponse({ ok: true, view: { id: "VVIEW" } }));
    const interactive = createSlackInteractive({
      botToken: token,
      fetchApi,
      timeoutMs: 1_000,
    });
    await interactive.openView({
      triggerId: "synthetic",
      view: { type: "modal" },
    });
    expect(fetchApi.mock.calls[0]?.[1]?.signal).toBeInstanceOf(AbortSignal);
    for (const timeoutMs of [0, 2501, NaN, 1.5])
      expect(() =>
        createSlackInteractive({ botToken: token, fetchApi, timeoutMs }),
      ).toThrow(RangeError);
  });

  it("exposes only listTeamUsers, openView and postEphemeral over the same client", async () => {
    const fetchApi = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        jsonResponse({ ok: true, view: { id: "V0SYNTH1" } }),
      );
    const interactive = createSlackInteractive({ botToken: token, fetchApi });

    expect(Object.keys(interactive).sort()).toEqual([
      "listTeamUsers",
      "openView",
      "postEphemeral",
    ]);
    expect(
      await interactive.openView({
        triggerId: "123.456.synthetic",
        view: { type: "modal" },
      }),
    ).toEqual({ ok: true, value: { viewId: "V0SYNTH1" } });
    expect(sentRequest(fetchApi).url).toBe("https://slack.com/api/views.open");
  });

  it("lists the installation workspace's people, named and filtered, through the same users.list call the client makes", async () => {
    const fetchApi = vi.fn<typeof fetch>().mockResolvedValueOnce(
      jsonResponse({
        ok: true,
        members: [
          {
            id: "U0CLIENT1",
            team_id: "T0CLIENT1",
            real_name: "Tom Becker",
            profile: { display_name: "tom", title: "Co-founder" },
          },
          {
            id: "U0CLIENT2",
            profile: { display_name: "ada", real_name: "", title: "" },
          },
          { id: "U0CLIENT3", real_name: "Gone Person", deleted: true },
          { id: "U0CLIENT4", real_name: "A Bot", is_bot: true },
          { id: "USLACKBOT", real_name: "Slackbot" },
          { id: "U0CLIENT5", profile: { display_name: "", title: "Ghost" } },
        ],
        response_metadata: { next_cursor: "" },
      }),
    );
    const interactive = createSlackInteractive({ botToken: token, fetchApi });

    expect(await interactive.listTeamUsers({ teamId: "T0CLIENT1" })).toEqual({
      ok: true,
      value: {
        users: [
          {
            userId: "U0CLIENT1",
            teamId: "T0CLIENT1",
            realName: "Tom Becker",
            displayName: "tom",
            title: "Co-founder",
          },
          {
            userId: "U0CLIENT2",
            teamId: null,
            realName: null,
            displayName: "ada",
            title: null,
          },
        ],
        nextCursor: null,
      },
    });
    const request = sentRequest(fetchApi);
    expect(request.url).toBe("https://slack.com/api/users.list");
    expect(request.body).toBe("team_id=T0CLIENT1&limit=200");
    expect(request.authorization).toBe(`Bearer ${token}`);
  });
});

describe("submission recovery and frozen email text", () => {
  it("reads complete metadata pages with an explicit completeness signal", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({
        ok: true,
        has_more: true,
        messages: [
          {
            ts: "1758542400.000100",
            bot_id: "B0PROVENA",
            metadata: {
              event_type: "provena_submission",
              event_payload: { nonce: "opaque", extra: { ignored: true } },
            },
          },
        ],
        response_metadata: { next_cursor: "next-page" },
      }),
    );
    const result = await client.listChannelHistory({
      channelId: "C0SYNTH",
      cursor: "page-1",
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        hasMore: true,
        nextCursor: "next-page",
        messages: [
          {
            metadata: {
              eventType: "provena_submission",
              eventPayload: { nonce: "opaque" },
            },
          },
        ],
      },
    });
    const request = sentRequest(fetchApi);
    const form = new URLSearchParams(request.body);
    expect(request.url).toMatch(/conversations.history$/u);
    expect(form.get("include_all_metadata")).toBe("true");
    expect(form.get("cursor")).toBe("page-1");
  });
  it("turns off mrkdwn, mention parsing and unfurls for transcript messages", async () => {
    const { client, fetchApi } = harness(
      jsonResponse({ ok: true, channel: "C0SYNTH", ts: "1758542400.000100" }),
    );
    await client.postMessage({
      channelId: "C0SYNTH",
      threadTs: "1758542400.000001",
      text: "<@U0SYNTH> *private email* https://example.test",
      plainText: true,
    });
    const form = new URLSearchParams(sentRequest(fetchApi).body);
    expect(form.get("mrkdwn")).toBe("false");
    expect(form.get("parse")).toBe("none");
    expect(form.get("link_names")).toBe("false");
    expect(form.get("unfurl_links")).toBe("false");
    expect(form.get("unfurl_media")).toBe("false");
    expect(form.get("text")).toContain("<@U0SYNTH>");
  });
});
