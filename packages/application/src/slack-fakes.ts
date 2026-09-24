import {
  type SlackCallFailure,
  type SlackPort,
  type SlackPortMethod,
  type SlackResult,
  type SlackThreadMessage,
} from "./slack-port.ts";

/**
 * A scriptable Slack for tests: every call succeeds with a deterministic
 * answer unless the script names a failure for that method, and every call
 * is recorded so a test can assert what was asked and in what order.
 *
 * The answers are shaped so a test can read them back — a channel found by
 * name is one this fake created, and a permalink names its channel and
 * timestamp — without pretending to be Slack. Ids and timestamps count up
 * from fixed seeds so two fakes with the same call sequence answer alike.
 */

export type FakeSlackScript = Readonly<
  Partial<Record<SlackPortMethod, SlackCallFailure>>
>;

export type FakeSlackCall = Readonly<{
  method: SlackPortMethod;
  input: unknown;
}>;

export type FakeSlackPort = SlackPort &
  Readonly<{ calls: readonly FakeSlackCall[] }>;

export const fakeSlackTeamId = "T0PROVENA";
export const fakeSlackBotUserId = "U0PROVENABOT";

/** The Slack errors the product handles by name; a script uses these verbatim. */
export const fakeSlackFailures = Object.freeze({
  nameTaken: Object.freeze({ ok: false, error: "name_taken" }),
  channelNotFound: Object.freeze({ ok: false, error: "channel_not_found" }),
  invalidAuth: Object.freeze({ ok: false, error: "invalid_auth" }),
  ratelimited: Object.freeze({
    ok: false,
    error: "ratelimited",
    retryAfterSeconds: 30,
  }),
  msgTooLong: Object.freeze({ ok: false, error: "msg_too_long" }),
  userNotFound: Object.freeze({ ok: false, error: "user_not_found" }),
} satisfies Readonly<Record<string, SlackCallFailure>>);

function ok<T>(value: T): SlackResult<T> {
  return Object.freeze({ ok: true, value });
}

export function createFakeSlackPort(
  script: FakeSlackScript = {},
): FakeSlackPort {
  const calls: FakeSlackCall[] = [];
  const channelNamesById = new Map<string, string>();
  let channelCount = 0;
  let inviteCount = 0;
  let viewCount = 0;
  let messageCount = 0;
  const messages: { channelId: string; message: SlackThreadMessage }[] = [];

  function answer<T>(
    method: SlackPortMethod,
    input: unknown,
    value: () => T,
  ): Promise<SlackResult<T>> {
    calls.push(Object.freeze({ method, input }));
    const failure = script[method];
    return Promise.resolve(failure ?? ok(value()));
  }

  const nextTs = (): string => {
    messageCount += 1;
    return `1700000000.${String(messageCount).padStart(6, "0")}`;
  };

  const port: SlackPort = {
    authTest: () =>
      answer("authTest", undefined, () => ({
        teamId: fakeSlackTeamId,
        enterpriseId: null,
        botUserId: fakeSlackBotUserId,
        teamName: "Provena",
      })),
    createPrivateChannel: (input) =>
      answer("createPrivateChannel", input, () => {
        channelCount += 1;
        const channelId = `C0FAKE${String(channelCount).padStart(4, "0")}`;
        channelNamesById.set(channelId, input.name);
        return { channelId };
      }),
    inviteSharedByEmail: (input) =>
      answer("inviteSharedByEmail", input, () => {
        inviteCount += 1;
        return { inviteId: `I0FAKE${String(inviteCount).padStart(4, "0")}` };
      }),
    inviteSharedByUserIds: (input) =>
      answer("inviteSharedByUserIds", input, () => {
        inviteCount += 1;
        return { inviteId: `I0FAKE${String(inviteCount).padStart(4, "0")}` };
      }),
    inviteMembers: (input) => answer("inviteMembers", input, () => ({})),
    getChannelInfo: (input) =>
      answer("getChannelInfo", input, () => ({
        isPrivate: true,
        isExtShared: false,
        isArchived: false,
        sharedTeamIds: [],
        name: channelNamesById.get(input.channelId) ?? null,
      })),
    unarchiveChannel: (input) => answer("unarchiveChannel", input, () => ({})),
    listChannelHistory: (input) =>
      answer("listChannelHistory", input, () => ({
        messages: messages
          .filter(
            (row) =>
              row.channelId === input.channelId &&
              row.message.threadTs === null,
          )
          .map((row) => row.message),
        nextCursor: null,
        hasMore: false,
      })),
    listThreadReplies: (input) =>
      answer("listThreadReplies", input, () => ({
        messages: messages
          .filter(
            (row) =>
              row.channelId === input.channelId &&
              row.message.threadTs === input.threadTs,
          )
          .map((row) => row.message),
        nextCursor: null,
      })),
    getUserInfo: (input) =>
      answer("getUserInfo", input, () => ({
        teamId: fakeSlackTeamId,
        isStranger: false,
        displayName: "Fake Member",
        realName: "Fake Member",
      })),
    listTeamUsers: (input) =>
      answer("listTeamUsers", input, () => ({ users: [], nextCursor: null })),
    postMessage: (input) =>
      answer("postMessage", input, () => {
        const ts = nextTs();
        messages.push({
          channelId: input.channelId,
          message: {
            ts,
            userId: fakeSlackBotUserId,
            botId: "B0FAKE",
            text: input.text,
            edited: false,
            threadTs: input.threadTs ?? null,
            files: [],
            ...(input.metadata === undefined
              ? {}
              : { metadata: input.metadata }),
          },
        });
        return { ts };
      }),
    updateMessage: (input) =>
      answer("updateMessage", input, () => ({ ts: input.ts })),
    postEphemeral: (input) => answer("postEphemeral", input, () => ({})),
    openView: (input) =>
      answer("openView", input, () => {
        viewCount += 1;
        return { viewId: `V0FAKE${String(viewCount).padStart(4, "0")}` };
      }),
    getPermalink: (input) =>
      answer("getPermalink", input, () => ({
        permalink: `https://provena.slack.com/archives/${input.channelId}/p${input.ts.replace(".", "")}`,
      })),
    findChannelByName: (input) =>
      answer("findChannelByName", input, () => {
        for (const [channelId, name] of channelNamesById) {
          if (name === input.name) return { channelId };
        }
        return { channelId: null };
      }),
  };

  return Object.freeze({ ...port, calls });
}
