import { describe, expect, it } from "vitest";

import {
  createFakeSlackPort,
  fakeSlackFailures,
  slackPortMethods,
  unavailableSlackPort,
  type SlackPort,
  type SlackPortMethod,
} from "../src/index.ts";

type SampleCall = Readonly<{
  input: unknown;
  drive: (port: SlackPort) => Promise<unknown>;
}>;

function sample<Input>(
  input: Input,
  drive: (port: SlackPort, input: Input) => Promise<unknown>,
): SampleCall {
  return { input, drive: (port) => drive(port, input) };
}

/** One well-formed call per method, so a table test can drive the whole port. */
const sampleCalls: Readonly<Record<SlackPortMethod, SampleCall>> = {
  authTest: sample(undefined, (port) => port.authTest()),
  createPrivateChannel: sample({ name: "provena-warp" }, (port, input) =>
    port.createPrivateChannel(input),
  ),
  inviteSharedByEmail: sample(
    { channelId: "C0FAKE0001", email: "hm@warp.example" },
    (port, input) => port.inviteSharedByEmail(input),
  ),
  inviteSharedByUserIds: sample(
    { channelId: "C0FAKE0001", userIds: ["U0WARP01"] },
    (port, input) => port.inviteSharedByUserIds(input),
  ),
  inviteMembers: sample(
    { channelId: "C0FAKE0001", userIds: ["U0CPL01"] },
    (port, input) => port.inviteMembers(input),
  ),
  getChannelInfo: sample({ channelId: "C0FAKE0001" }, (port, input) =>
    port.getChannelInfo(input),
  ),
  unarchiveChannel: sample({ channelId: "C0FAKE0001" }, (port, input) =>
    port.unarchiveChannel(input),
  ),
  listChannelHistory: sample({ channelId: "C0FAKE0001" }, (port, input) =>
    port.listChannelHistory(input),
  ),
  listThreadReplies: sample(
    { channelId: "C0FAKE0001", threadTs: "1700000000.000001" },
    (port, input) => port.listThreadReplies(input),
  ),
  getUserInfo: sample({ userId: "U0WARP01" }, (port, input) =>
    port.getUserInfo(input),
  ),
  listTeamUsers: sample({ teamId: "T0WARP" }, (port, input) =>
    port.listTeamUsers(input),
  ),
  postMessage: sample(
    { channelId: "C0FAKE0001", text: "Priya Shah for Senior SDR" },
    (port, input) => port.postMessage(input),
  ),
  updateMessage: sample(
    { channelId: "C0FAKE0001", ts: "1700000000.000001", text: "updated" },
    (port, input) => port.updateMessage(input),
  ),
  postEphemeral: sample(
    { channelId: "C0FAKE0001", userId: "U0WARP01", text: "hi" },
    (port, input) => port.postEphemeral(input),
  ),
  openView: sample(
    { triggerId: "trigger", view: { type: "modal" } },
    (port, input) => port.openView(input),
  ),
  getPermalink: sample(
    { channelId: "C0FAKE0001", ts: "1700000000.000001" },
    (port, input) => port.getPermalink(input),
  ),
  findChannelByName: sample({ name: "provena-warp" }, (port, input) =>
    port.findChannelByName(input),
  ),
};

function call(port: SlackPort, method: SlackPortMethod): Promise<unknown> {
  return sampleCalls[method].drive(port);
}

describe("unavailableSlackPort", () => {
  it.each(slackPortMethods)("answers %s as not configured", async (method) => {
    expect(await call(unavailableSlackPort, method)).toStrictEqual({
      ok: false,
      error: "provider_not_configured",
    });
  });

  it("names every port method exactly once", () => {
    expect([...slackPortMethods].sort()).toStrictEqual(
      Object.keys(unavailableSlackPort).sort(),
    );
    expect(new Set(slackPortMethods).size).toBe(slackPortMethods.length);
  });
});

describe("createFakeSlackPort", () => {
  it.each(slackPortMethods)(
    "succeeds on %s by default and records the call",
    async (method) => {
      const port = createFakeSlackPort();

      expect(await call(port, method)).toMatchObject({ ok: true });
      expect(port.calls).toStrictEqual([
        { method, input: sampleCalls[method].input },
      ]);
    },
  );

  it.each(slackPortMethods)(
    "fails %s when the script says so",
    async (method) => {
      const port = createFakeSlackPort({
        [method]: fakeSlackFailures.invalidAuth,
      });

      expect(await call(port, method)).toStrictEqual({
        ok: false,
        error: "invalid_auth",
      });
      for (const other of slackPortMethods) {
        if (other === method) continue;
        expect(await call(port, other)).toMatchObject({ ok: true });
      }
    },
  );

  it("carries every named failure verbatim, with the rate limit's retry delay", () => {
    expect(
      Object.values(fakeSlackFailures).map((failure) => failure.error),
    ).toStrictEqual([
      "name_taken",
      "channel_not_found",
      "invalid_auth",
      "ratelimited",
      "msg_too_long",
      "user_not_found",
    ]);
    expect(fakeSlackFailures.ratelimited.retryAfterSeconds).toBe(30);
    expect(fakeSlackFailures.nameTaken).not.toHaveProperty("retryAfterSeconds");
  });

  it("answers the same way for the same call sequence", async () => {
    const first = createFakeSlackPort();
    const second = createFakeSlackPort();
    for (const port of [first, second]) {
      await port.createPrivateChannel({ name: "provena-warp" });
      await port.postMessage({ channelId: "C0FAKE0001", text: "one" });
      await port.postMessage({ channelId: "C0FAKE0001", text: "two" });
    }

    expect(first.calls).toStrictEqual(second.calls);
    expect(
      await first.postMessage({ channelId: "C0FAKE0001", text: "three" }),
    ).toStrictEqual(
      await second.postMessage({ channelId: "C0FAKE0001", text: "three" }),
    );
  });

  it("finds a channel it created by name and describes it", async () => {
    const port = createFakeSlackPort();
    const created = await port.createPrivateChannel({ name: "provena-warp" });
    expect(created).toStrictEqual({
      ok: true,
      value: { channelId: "C0FAKE0001" },
    });

    expect(
      await port.findChannelByName({ name: "provena-warp" }),
    ).toStrictEqual({
      ok: true,
      value: { channelId: "C0FAKE0001" },
    });
    expect(
      await port.findChannelByName({ name: "provena-other" }),
    ).toStrictEqual({
      ok: true,
      value: { channelId: null },
    });
    expect(
      await port.getChannelInfo({ channelId: "C0FAKE0001" }),
    ).toMatchObject({
      ok: true,
      value: { isPrivate: true, isArchived: false, name: "provena-warp" },
    });
    expect(await port.getChannelInfo({ channelId: "C0UNKNOWN" })).toMatchObject(
      {
        ok: true,
        value: { name: null },
      },
    );
  });

  it("hands out increasing timestamps and a permalink that names them", async () => {
    const port = createFakeSlackPort();
    const first = await port.postMessage({
      channelId: "C0FAKE0001",
      text: "a",
    });
    const second = await port.postMessage({
      channelId: "C0FAKE0001",
      text: "b",
    });

    expect(first).toStrictEqual({
      ok: true,
      value: { ts: "1700000000.000001" },
    });
    expect(second).toStrictEqual({
      ok: true,
      value: { ts: "1700000000.000002" },
    });
    expect(
      await port.updateMessage({
        channelId: "C0FAKE0001",
        ts: "1700000000.000002",
        text: "b2",
      }),
    ).toStrictEqual({ ok: true, value: { ts: "1700000000.000002" } });
    expect(
      await port.getPermalink({
        channelId: "C0FAKE0001",
        ts: "1700000000.000002",
      }),
    ).toStrictEqual({
      ok: true,
      value: {
        permalink:
          "https://provena.slack.com/archives/C0FAKE0001/p1700000000000002",
      },
    });
  });
});
