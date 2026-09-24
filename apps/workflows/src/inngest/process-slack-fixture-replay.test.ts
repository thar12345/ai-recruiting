// @vitest-environment node
import { readFileSync } from "node:fs";
import path from "node:path";
import { InngestTestEngine } from "@inngest/test";
import { Inngest } from "inngest";
import assert from "node:assert/strict";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  slackInboxEventType,
  type ClaimedSlackEvent,
  type SlackInboxProcessingStore,
} from "@provena/application";
import { slackEventCallbackSchema } from "@provena/contracts";
import { createProcessSlackInbox } from "./process-slack-inbox";

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function rig(name: string) {
  const vector: unknown = JSON.parse(
    readFileSync(
      path.resolve(
        import.meta.dirname,
        `../../../../packages/contracts/test/fixtures/slack-phase1/${name}.json`,
      ),
      "utf8",
    ),
  );
  assert.ok(typeof vector === "object" && vector !== null);
  assert.ok(
    "provenance" in vector && vector.provenance === "sanitized-reconstruction",
  );
  assert.ok("body" in vector && typeof vector.body === "string");
  assert.ok("timestamp" in vector && typeof vector.timestamp === "string");
  const payload: unknown = JSON.parse(vector.body);
  const callback = slackEventCallbackSchema.parse(payload);
  const now = new Date(Number(vector.timestamp) * 1000);
  const claimed: ClaimedSlackEvent = {
    attemptCount: 1,
    claimToken: id(2),
    correlationId: id(3),
    eventType: slackInboxEventType(callback),
    id: id(1),
    payload,
    provider: "slack",
    providerConnectionId: id(4),
    receivedAt: now,
  };
  let finalized = false;
  const store: SlackInboxProcessingStore = {
    claimSlackEvents: vi.fn(async () => (finalized ? [] : [claimed])),
    finalizeSlackEvent: vi.fn(async () => {
      finalized = true;
      return "finalized" as const;
    }),
    recordSlackEventFailure: vi.fn(async () => "recorded" as const),
    recordSlackInviteEvent: vi.fn(async () => ({
      outcome: "recorded" as const,
      slackChannelId: id(5),
    })),
    raise: vi.fn(async () => undefined),
  };
  const telemetry = vi.fn();
  const fn = createProcessSlackInbox(
    new Inngest({ id: "slack-fixture-replay", isDev: true }),
    store,
    { claimToken: () => id(2), now: () => now },
    { record: telemetry },
  );
  const run = () =>
    new InngestTestEngine({ function: fn }).execute({
      events: [
        {
          name: "provena/webhook.process.requested.v1",
          data: {
            schemaVersion: 1,
            recordId: id(1),
            outboxEventId: id(6),
            correlationId: id(3),
            causationId: null,
            providerConnectionId: id(4),
            candidacyId: null,
            companyId: null,
            roleId: null,
          },
        },
      ],
    });
  return { store, telemetry, run };
}

describe("phase-1 reconstructed event processor replay", () => {
  it.each([
    ["invite-accepted", "invite_accepted"],
    ["member-joined", "member_joined"],
  ])(
    "routes %s using the installation and external actor identities, then ignores a duplicate wake",
    async (name, kind) => {
      const r = rig(name);
      const first = await r.run();
      expect(first.error).toBeUndefined();
      expect(first.result).toMatchObject({ applied: 1 });
      expect(r.store.recordSlackInviteEvent).toHaveBeenCalledExactlyOnceWith({
        channelExternalId: "C0CHANNEL1",
        installationTeamId: "T0PROVENA",
        externalTeamId: "T0WARP",
        externalUserId: "U0CLIENT1",
        kind,
        correlationId: id(3),
      });
      const replay = await r.run();
      expect(replay.error).toBeUndefined();
      expect(replay.result).toMatchObject({ applied: 0 });
      expect(r.store.recordSlackInviteEvent).toHaveBeenCalledTimes(1);
      expect(r.store.finalizeSlackEvent).toHaveBeenCalledTimes(1);
      expect(r.store.recordSlackEventFailure).not.toHaveBeenCalled();
      expect(r.store.raise).not.toHaveBeenCalled();
      expect(
        JSON.stringify([first.result, replay.result, r.telemetry.mock.calls]),
      ).not.toMatch(/U0CLIENT1|C0CHANNEL1|client.synthetic|recipient_email/u);
    },
  );
});
