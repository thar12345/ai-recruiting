// @vitest-environment node

import { describe, expect, it } from "vitest";
import { slackEventCallbackSchema } from "@provena/contracts";

import { slackJourneyFake } from "../../testkit/slack-journey-fake";

describe("synthetic Slack journey timestamps", () => {
  it("keeps every fake card root valid in a Slack thread-edit callback", async () => {
    const { port } = slackJourneyFake();
    const seen = new Set<string>();

    for (let index = 0; index < 64; index += 1) {
      const post = await port.postMessage({
        channelId: "C0SYNTH01",
        text: "Synthetic card",
      });
      if (!post.ok) throw new Error("synthetic_post_failed");
      const cardTs = post.value.ts;
      expect(seen.has(cardTs)).toBe(false);
      seen.add(cardTs);

      const parsed = slackEventCallbackSchema.safeParse({
        type: "event_callback",
        team_id: "T0SYNTH01",
        event_id: `Ev${String(index).padStart(6, "0")}`,
        event_time: 1_700_000_000,
        event: {
          type: "message",
          channel: "C0SYNTH01",
          ts: "1700000001.000000",
          subtype: "message_changed",
          message: {
            ts: "1700000000.000001",
            thread_ts: cardTs,
            text: "Synthetic client edited the question.",
            edited: { ts: "1700000001.000000" },
          },
        },
      });
      expect(parsed.success).toBe(true);
    }
  });
});
