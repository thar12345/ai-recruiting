// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import type { SlackInboxIntakePort } from "@provena/application";
import {
  createSlackEventsHandler,
  type SlackEventsHandlerDependencies,
} from "./handler";

const fixtureSchema = z
  .object({
    provenance: z.literal("sanitized-reconstruction"),
    contentType: z.string(),
    timestamp: z.string(),
    signature: z.string(),
    body: z.string(),
  })
  .strict();
function fixture(name: string) {
  return fixtureSchema.parse(
    JSON.parse(
      readFileSync(
        path.resolve(
          import.meta.dirname,
          `../../../../../../../packages/contracts/test/fixtures/slack-phase1/${name}.json`,
        ),
        "utf8",
      ),
    ),
  );
}
const key = "synthetic-slack-phase1-fixture-key";
const id = "00000000-0000-4000-8000-000000005801";
function rig(signingKey = key, clockOffsetSeconds = 0) {
  const accepted = new Map<
    string,
    Parameters<SlackInboxIntakePort["acceptSlackEvent"]>[0]
  >();
  const acceptSlackEvent = vi.fn<SlackInboxIntakePort["acceptSlackEvent"]>(
    async (input) => {
      const duplicate = accepted.has(input.externalEventId);
      if (!duplicate) accepted.set(input.externalEventId, input);
      return duplicate
        ? { outcome: "duplicate", webhookInboxId: id }
        : { outcome: "accepted", webhookInboxId: id, outboxEventId: id };
    },
  );
  const postEphemeral = vi.fn(async () => ({ ok: true as const, value: {} }));
  const scheduled: (() => Promise<void>)[] = [];
  const deps: SlackEventsHandlerDependencies = {
    loadConfig: () => ({
      databaseUrl:
        "postgresql://provena_web_login:synthetic@localhost:55922/postgres",
      slackClientApprovalEnabled: true,
      slackSigningSecret: signingKey,
      slackBotToken: "xoxb-synthetic-phase1",
    }),
    createStore: vi.fn(() => ({
      acceptSlackEvent,
      close: async () => undefined,
    })),
    createInteractive: () => ({ postEphemeral, openView: vi.fn() }),
    scheduleOutboxWake: vi.fn(),
    createDecisionStore: vi.fn(),
    log: vi.fn(),
    now: () =>
      new Date(
        (Number(fixture("invite-accepted").timestamp) + clockOffsetSeconds) *
          1000,
      ),
    randomId: () => id,
    schedule: (run) => {
      scheduled.push(run);
    },
  };
  return {
    handle: createSlackEventsHandler(deps),
    deps,
    accepted,
    acceptSlackEvent,
    postEphemeral,
    scheduled,
  };
}
function request(
  name: string,
  body?: string,
  timestamp?: string,
  retry = false,
) {
  const value = fixture(name);
  return new Request("https://web.example.invalid/api/slack/events", {
    method: "POST",
    body: body ?? value.body,
    headers: {
      "content-type": value.contentType,
      "x-slack-request-timestamp": timestamp ?? value.timestamp,
      "x-slack-signature": value.signature,
      ...(retry
        ? { "x-slack-retry-num": "1", "x-slack-retry-reason": "http_timeout" }
        : {}),
    },
  });
}

describe("stored phase-1 signed request vectors", () => {
  it.each(["invite-accepted", "member-joined"])(
    "acknowledges duplicate %s callbacks with exact verified payload bytes",
    async (name) => {
      const r = rig();
      for (const retry of [false, true]) {
        const response = await r.handle(
          request(name, undefined, undefined, retry),
        );
        expect(response.status).toBe(202);
        expect(await response.text()).toBe("");
      }
      expect(r.acceptSlackEvent).toHaveBeenCalledTimes(2);
      expect(r.accepted.size).toBe(1);
      const input = r.acceptSlackEvent.mock.calls[0]?.[0];
      expect(input?.payload).toEqual(JSON.parse(fixture(name).body));
      expect(input?.payloadSha256).toBe(
        createHash("sha256").update(fixture(name).body, "utf8").digest("hex"),
      );
      expect(r.scheduled).toHaveLength(0);
      expect(r.postEphemeral).not.toHaveBeenCalled();
    },
  );
  it.each(["invite-accepted", "member-joined"])(
    "refuses JSON reserialization of signed %s before opening a store",
    async (name) => {
      const r = rig();
      const compact = JSON.stringify(JSON.parse(fixture(name).body));
      expect(compact).not.toBe(fixture(name).body);
      expect((await r.handle(request(name, compact))).status).toBe(401);
      expect(r.deps.createStore).not.toHaveBeenCalled();
    },
  );
  it.each(["approve-button", "pass-button"])(
    "acknowledges %s before its SL22 private reply and writes no intent",
    async (name) => {
      const r = rig();
      const response = await r.handle(request(name));
      expect(response.status).toBe(200);
      expect(await response.text()).toBe("");
      expect(r.deps.createStore).not.toHaveBeenCalled();
      expect(r.postEphemeral).not.toHaveBeenCalled();
      expect(r.scheduled).toHaveLength(1);
      await r.scheduled[0]?.();
      expect(r.postEphemeral).toHaveBeenCalledExactlyOnceWith({
        channelId: "C0CHANNEL1",
        userId: "U0CLIENT1",
        text: "Provena could not record that just now. Please try again in a minute.",
      });
    },
  );
  it("refuses semantically equivalent form encoding with the original signature", async () => {
    const r = rig();
    const original = fixture("approve-button").body;
    const changed = original.replaceAll("+", "%20");
    expect(new URLSearchParams(changed).get("payload")).toBe(
      new URLSearchParams(original).get("payload"),
    );
    expect(changed).not.toBe(original);
    expect((await r.handle(request("approve-button", changed))).status).toBe(
      401,
    );
    expect(r.scheduled).toHaveLength(0);
    expect(r.deps.createStore).not.toHaveBeenCalled();
  });
  it("refuses a different signing key and a timestamp outside the replay window", async () => {
    const wrong = rig("different-synthetic-key");
    expect((await wrong.handle(request("member-joined"))).status).toBe(401);
    expect(wrong.deps.createStore).not.toHaveBeenCalled();
    const stale = rig(key, 301);
    expect((await stale.handle(request("member-joined"))).status).toBe(401);
    expect(stale.deps.createStore).not.toHaveBeenCalled();
  });
});
