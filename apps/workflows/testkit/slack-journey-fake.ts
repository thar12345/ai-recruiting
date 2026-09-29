import { randomUUID } from "node:crypto";
import { createFakeSlackPort, type SlackPort } from "@provena/application";

/** Only test factories import this; production never selects it from configuration. */
export function slackJourneyFake(failPosts = false) {
  const base = createFakeSlackPort();
  const calls: { method: string; input: unknown }[] = [];
  const port: SlackPort = {
    ...base,
    createPrivateChannel: async (input) => {
      calls.push({ method: "createPrivateChannel", input });
      return {
        ok: true,
        value: {
          channelId: `C${randomUUID().replaceAll("-", "").slice(0, 25).toUpperCase()}`,
        },
      };
    },
    getChannelInfo: async () => ({
      ok: true,
      value: {
        isPrivate: true,
        isExtShared: true,
        isArchived: false,
        sharedTeamIds: ["T0SYNTH01", "T0JOURNEYCLIENT"],
        name: null,
      },
    }),
    authTest: async () => ({
      ok: true,
      value: {
        teamId: "T0SYNTH01",
        enterpriseId: null,
        botUserId: "U0SYNTHBOT",
        teamName: "Synthetic Slack",
      },
    }),
    postMessage: async (input) => {
      calls.push({ method: "postMessage", input });
      if (failPosts) return { ok: false, error: "ratelimited" };
      return {
        ok: true,
        value: {
          // A 48-bit fake id stays within the callback contract's 16-digit
          // Slack timestamp seconds while remaining distinct across posts.
          ts: `${BigInt(`0x${randomUUID().replaceAll("-", "").slice(0, 12)}`).toString()}.000001`,
        },
      };
    },
    updateMessage: async (input) => {
      calls.push({ method: "updateMessage", input });
      return { ok: true, value: { ts: input.ts } };
    },
  };
  return { port, calls, baseCalls: base.calls };
}
