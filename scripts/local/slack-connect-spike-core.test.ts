import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";

import {
  approveActionId,
  approveModalCallbackId,
  buildCardBlocks,
  buildSpikeReport,
  encodeSlackForm,
  handleEvent,
  handleInteraction,
  passActionId,
  passModalCallbackId,
  passNoteActionId,
  passNoteBlockId,
  passReasonsActionId,
  passReasonsBlockId,
  readPassSubmission,
  redactName,
  verifySlackSignature,
  type CardState,
  type InteractionDependencies,
  type SpikeRecord,
} from "./slack-connect-spike-core.ts";

const secret = "synthetic-signing-secret";
const ownTeam = "T0PROVENA";
const clientTeam = "T0WARP";
const now = new Date("2026-09-22T10:00:00Z");

function sign(body: string, timestamp: number): string {
  return `v0=${createHmac("sha256", secret).update(`v0:${timestamp}:${body}`).digest("hex")}`;
}

const sampleCard = {
  roleTitle: "Senior AE",
  candidateName: "Alex Sample",
  headline: null,
  note: "Interested.",
  linkedinUrl: null,
  submittedBy: "the CPL",
};

function harness(initial: CardState | null) {
  const records: SpikeRecord[] = [];
  const calls: Array<{ method: string; payload: Record<string, unknown> }> = [];
  const cards = new Map<string, CardState>();
  if (initial) cards.set(initial.reference, initial);
  const dependencies: InteractionDependencies = {
    botToken: "xoxb-synthetic",
    fetchApi: async (input, init) => {
      calls.push({
        method: input.slice(input.lastIndexOf("/") + 1),
        payload: Object.fromEntries(new URLSearchParams(init.body)),
      });
      return {
        status: 200,
        headers: {
          get: (name) =>
            name === "x-oauth-scopes" ? "chat:write,groups:write" : null,
        },
        text: async () => JSON.stringify({ ok: true, ts: "1.2" }),
      };
    },
    now: () => now,
    record: (line) => records.push(line),
    ownTeamId: ownTeam,
    cardContent: sampleCard,
    cards: {
      get: (reference) => cards.get(reference),
      put: (card) => cards.set(card.reference, card),
    },
  };
  return { dependencies, records, calls, cards };
}

const pendingCard: CardState = {
  reference: "ref-1",
  channelId: "C1",
  messageTs: "100.1",
  candidateLabel: "Alex Sample",
  decided: null,
};

function press(actionId: string, teamId: string) {
  return {
    type: "block_actions",
    trigger_id: "trigger",
    user: { id: "U1", team_id: teamId, name: "jane" },
    channel: { id: "C1" },
    message: { ts: "100.1" },
    actions: [{ action_id: actionId, value: "ref-1" }],
    is_ext_shared_channel: true,
  };
}

function submitPass(
  values: Record<string, Record<string, unknown>>,
  teamId = clientTeam,
) {
  return {
    type: "view_submission",
    user: { id: "U1", team_id: teamId, name: "jane" },
    view: {
      callback_id: passModalCallbackId,
      private_metadata: "ref-1",
      state: { values },
    },
  } as Parameters<typeof handleInteraction>[1];
}

describe("verifySlackSignature", () => {
  it("accepts Slack's v0 signature over the raw body inside the window", () => {
    const timestamp = Math.floor(now.getTime() / 1000) - 10;
    const body = "payload=%7B%7D";
    const result = verifySlackSignature(
      secret,
      { signature: sign(body, timestamp), timestamp: String(timestamp) },
      body,
      now,
    );
    assert.deepEqual(result, { ok: true });
  });

  it("refuses a stale timestamp, a wrong secret and missing headers", () => {
    const stale = Math.floor(now.getTime() / 1000) - 600;
    assert.deepEqual(
      verifySlackSignature(
        secret,
        { signature: sign("b", stale), timestamp: String(stale) },
        "b",
        now,
      ),
      { ok: false, reason: "stale_timestamp" },
    );
    const fresh = Math.floor(now.getTime() / 1000);
    assert.deepEqual(
      verifySlackSignature(
        "other",
        { signature: sign("b", fresh), timestamp: String(fresh) },
        "b",
        now,
      ),
      { ok: false, reason: "bad_signature" },
    );
    assert.deepEqual(
      verifySlackSignature(
        secret,
        { signature: null, timestamp: null },
        "b",
        now,
      ),
      {
        ok: false,
        reason: "missing_headers",
      },
    );
  });
});

describe("readPassSubmission", () => {
  it("refuses an empty Pass against the reasons field", () => {
    const result = readPassSubmission({
      [passReasonsBlockId]: { [passReasonsActionId]: { selected_options: [] } },
      [passNoteBlockId]: { [passNoteActionId]: { value: "   " } },
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.ok(passReasonsBlockId in result.errors);
  });

  it("accepts a reason alone and text alone", () => {
    const withReason = readPassSubmission({
      [passReasonsBlockId]: {
        [passReasonsActionId]: { selected_options: [{ value: "too_senior" }] },
      },
    });
    assert.deepEqual(withReason, {
      ok: true,
      value: { reasons: ["too_senior"], note: "" },
    });
    const withText = readPassSubmission({
      [passNoteBlockId]: { [passNoteActionId]: { value: " no " } },
    });
    assert.deepEqual(withText, {
      ok: true,
      value: { reasons: [], note: "no" },
    });
  });
});

describe("handleInteraction", () => {
  it("opens the Pass modal for a client-side press and records it as external", async () => {
    const { dependencies, records, calls } = harness(pendingCard);
    const response = await handleInteraction(
      dependencies,
      press(passActionId, clientTeam),
    );
    assert.equal(response.status, 200);
    assert.equal(calls[0]?.method, "views.open");
    assert.equal(calls[0]?.payload.trigger_id, "trigger");
    const line = records.find((record) => record.kind === "interaction");
    assert.equal(line?.kind === "interaction" && line.outcome, "modal_opened");
    assert.equal(line?.kind === "interaction" && line.external, true);
  });

  it("refuses a Provena member privately and opens nothing", async () => {
    const { dependencies, records, calls } = harness(pendingCard);
    await handleInteraction(dependencies, press(approveActionId, ownTeam));
    assert.deepEqual(
      calls.map((call) => call.method),
      ["chat.postEphemeral"],
    );
    const line = records.find((record) => record.kind === "interaction");
    assert.equal(
      line?.kind === "interaction" && line.outcome,
      "refused_provena_member",
    );
  });

  it("answers an already-decided card privately without a second decision", async () => {
    const { dependencies, calls, cards } = harness({
      ...pendingCard,
      decided: { decision: "pass", byUserId: "U9" },
    });
    await handleInteraction(dependencies, press(approveActionId, clientTeam));
    assert.deepEqual(
      calls.map((call) => call.method),
      ["chat.postEphemeral"],
    );
    assert.equal(cards.get("ref-1")?.decided?.byUserId, "U9");
  });

  it("returns field errors for an empty Pass and records no decision", async () => {
    const { dependencies, calls, cards } = harness(pendingCard);
    const response = await handleInteraction(dependencies, submitPass({}));
    assert.equal(JSON.parse(response.body).response_action, "errors");
    assert.equal(calls.length, 0);
    assert.equal(cards.get("ref-1")?.decided, null);
  });

  it("records a Pass, updates the card and posts one thread line", async () => {
    const { dependencies, calls, cards, records } = harness(pendingCard);
    const response = await handleInteraction(
      dependencies,
      submitPass({
        [passReasonsBlockId]: {
          [passReasonsActionId]: {
            selected_options: [{ value: "too_senior" }],
          },
        },
        [passNoteBlockId]: { [passNoteActionId]: { value: "Not this time" } },
      }),
    );
    assert.equal(response.body, "");
    assert.deepEqual(
      calls.map((call) => call.method),
      ["chat.update", "chat.postMessage"],
    );
    assert.equal(cards.get("ref-1")?.decided?.decision, "pass");
    const line = records.find((record) => record.kind === "interaction");
    assert.equal(line?.kind === "interaction" && line.reasonCount, 1);
    assert.equal(
      line?.kind === "interaction" && line.noteLength,
      "Not this time".length,
    );
    assert.ok(!JSON.stringify(records).includes("Not this time"));
  });

  it("records an Approve with its optional note length", async () => {
    const { dependencies, cards } = harness(pendingCard);
    await handleInteraction(dependencies, {
      type: "view_submission",
      user: { id: "U1", team_id: clientTeam },
      view: {
        callback_id: approveModalCallbackId,
        private_metadata: "ref-1",
        state: { values: {} },
      },
    });
    assert.equal(cards.get("ref-1")?.decided?.decision, "approve");
  });
});

describe("handleEvent", () => {
  it("answers the URL challenge", () => {
    const seen = new Set<string>();
    const response = handleEvent(
      {
        ownTeamId: ownTeam,
        botUserId: "UBOT",
        now: () => now,
        record: () => undefined,
        seenEventIds: seen,
      },
      { type: "url_verification", challenge: "abc" },
    );
    assert.equal(JSON.parse(response.body).challenge, "abc");
  });

  it("records a thread message by length only, marks bot posts and duplicates", () => {
    const records: SpikeRecord[] = [];
    const seen = new Set<string>();
    const dependencies = {
      ownTeamId: ownTeam,
      botUserId: "UBOT",
      now: () => now,
      record: (line: SpikeRecord) => records.push(line),
      seenEventIds: seen,
    };
    const envelope = {
      type: "event_callback",
      event_id: "Ev1",
      is_ext_shared_channel: true,
      event: {
        type: "message",
        user: "U1",
        user_team: clientTeam,
        channel: "C1",
        ts: "101.1",
        thread_ts: "100.1",
        text: "secret words",
      },
    };
    handleEvent(dependencies, envelope);
    handleEvent(dependencies, envelope);
    handleEvent(dependencies, {
      type: "event_callback",
      event_id: "Ev2",
      event: {
        type: "message",
        user: "UBOT",
        channel: "C1",
        ts: "102.1",
        text: "bot",
      },
    });
    assert.ok(!JSON.stringify(records).includes("secret words"));
    assert.equal(
      records[0]?.kind === "event" && records[0].textLength,
      "secret words".length,
    );
    assert.equal(records[0]?.kind === "event" && records[0].external, true);
    assert.equal(records[1]?.kind === "event" && records[1].duplicate, true);
    assert.equal(records[2]?.kind === "event" && records[2].fromBot, true);
  });
});

describe("buildSpikeReport", () => {
  it("is incomplete with nothing recorded and fails on a failed modal open", () => {
    assert.equal(buildSpikeReport([]).verdict, "incomplete");
    const failed: SpikeRecord = {
      kind: "interaction",
      interactionType: "block_actions",
      actionId: passActionId,
      callbackId: null,
      userId: "U1",
      userTeamId: clientTeam,
      external: true,
      channelId: "C1",
      messageTs: "1",
      isExtSharedChannel: true,
      outcome: "modal_open_failed",
      decision: null,
      reasonCount: 0,
      noteLength: 0,
      ackMs: 120,
      observedAt: now.toISOString(),
    };
    const report = buildSpikeReport([failed]);
    assert.equal(report.checks.S1.outcome, "fail");
    assert.equal(report.checks.S4.outcome, "pass");
    assert.equal(report.verdict, "fail");
    assert.equal(report.slowestAckMs, 120);
  });

  it("lets a manual mark override a derived outcome", () => {
    const report = buildSpikeReport([
      {
        kind: "mark",
        check: "S3",
        outcome: "blocked",
        note: "admin approval required",
        observedAt: now.toISOString(),
      },
    ]);
    assert.equal(report.checks.S3.outcome, "blocked");
    assert.equal(report.checks.S3.evidence, "marked: admin approval required");
  });
});

describe("encodeSlackForm", () => {
  it("form-encodes strings as they are and nested values as JSON text", () => {
    const encoded = new URLSearchParams(
      encodeSlackForm({
        channel: "C1",
        blocks: [{ type: "divider" }],
        skip: null,
      }),
    );
    assert.equal(encoded.get("channel"), "C1");
    assert.deepEqual(JSON.parse(encoded.get("blocks") ?? ""), [
      { type: "divider" },
    ]);
    assert.equal(encoded.has("skip"), false);
  });
});

describe("card and redaction", () => {
  it("puts only the opaque reference on the buttons", () => {
    const blocks = buildCardBlocks("opaque-ref", {
      ...sampleCard,
      linkedinUrl: "https://www.linkedin.com/in/x",
    });
    const actions = blocks.find((block) => block.type === "actions");
    assert.ok(actions && "elements" in actions);
    for (const element of actions.elements) {
      assert.ok("value" in element);
      assert.equal(element.value, "opaque-ref");
    }
    assert.ok(JSON.stringify(blocks).includes("No LinkedIn on file") === false);
  });

  it("redacts a display name to its first character", () => {
    assert.equal(redactName("Jane Doe"), "J***");
    assert.equal(redactName("  "), "<empty>");
  });
});
