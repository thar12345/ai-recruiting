// @vitest-environment node
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import {
  signActionReference,
  type AuthorizeSlackActionResult,
  type RecordSubmissionDecisionResult,
  type SlackClientDecision,
  type SlackDecisionIngressPort,
  type SlackPort,
} from "@provena/application";
import {
  slackApproveActionId,
  slackPassActionId,
  slackApproveModalCallbackId,
  slackPassModalCallbackId,
} from "@provena/contracts";
import {
  createSlackEventsHandler,
  type SlackEventsHandlerDependencies,
} from "./handler";

const key = "public-synthetic-interaction-test-key";
const now = new Date("2026-09-23T10:00:00Z");
const id = "11111111-1111-4111-8111-111111111111";
const nonce = "22222222-2222-4222-8222-222222222222";
const decision: SlackClientDecision = {
  id,
  decision: "approve",
  externalActorId: id,
  actorName: "Jane Sample",
  workspaceId: "TCLIENT",
  occurredAt: now.toISOString(),
  note: null,
  reasonCodes: [],
  reasonLabels: [],
  roleBrainVersionId: id,
};
const authorized: AuthorizeSlackActionResult = {
  schemaVersion: 1,
  outcome: "ok",
  submissionId: id,
  candidateName: "Alex Sample",
  roleTitle: "Engineer",
  cplFirstName: "Hayk",
  roleBrainVersionId: id,
  antiPatterns: [{ itemId: id, label: "Only agencies" }],
  externalActorId: id,
};
const committed: RecordSubmissionDecisionResult = {
  schemaVersion: 1,
  outcome: "recorded",
  decision,
  feedbackEventId: null,
  suppressionId: null,
  outboxEventId: id,
};
async function rig() {
  const reference = await signActionReference(
    { submissionId: id, nonce, expiresAt: new Date(now.getTime() + 60000) },
    key,
  );
  const authorizeSlackAction = vi.fn<
    SlackDecisionIngressPort["authorizeSlackAction"]
  >(async () => authorized);
  const recordSubmissionDecision = vi.fn<
    SlackDecisionIngressPort["recordSubmissionDecision"]
  >(async () => committed);
  const openView = vi.fn<SlackPort["openView"]>(async () => ({
    ok: true as const,
    value: { viewId: "VVIEW" },
  }));
  const postEphemeral = vi.fn<SlackPort["postEphemeral"]>(async () => ({
    ok: true as const,
    value: {},
  }));
  const close = vi.fn(async () => undefined);
  const tasks: (() => Promise<void>)[] = [];
  const deps: SlackEventsHandlerDependencies = {
    loadConfig: () => ({
      databaseUrl:
        "postgresql://provena_web_login:synthetic@localhost:55922/postgres",
      slackClientApprovalEnabled: true,
      slackSigningSecret: key,
      slackBotToken: "synthetic",
    }),
    scheduleOutboxWake: vi.fn(),
    createDecisionStore: vi.fn(() => ({
      authorizeSlackAction,
      recordSubmissionDecision,
      close,
    })),
    createStore: vi.fn(),
    createInteractive: vi.fn(() => ({ openView, postEphemeral })),
    now: () => now,
    randomId: () => id,
    log: vi.fn(),
    schedule: (task) => {
      tasks.push(task);
    },
  };
  const handle = createSlackEventsHandler(deps);
  const user = { id: "UCLIENT", team_id: "TCLIENT", name: "Client Sample" };
  function button(kind: "approve" | "pass" = "approve", ref = reference) {
    return {
      type: "block_actions",
      team: { id: "TPROVENA" },
      user,
      channel: { id: "CCHANNEL" },
      trigger_id: "trigger.synthetic",
      actions: [
        {
          type: "button",
          action_id:
            kind === "approve" ? slackApproveActionId : slackPassActionId,
          value: ref,
        },
      ],
    };
  }
  function view(
    kind: "approve" | "pass" = "approve",
    reasons: readonly string[] = [],
    note: string | null = null,
  ) {
    const noteBlock = kind === "approve" ? "approve_note" : "pass_note";
    return {
      type: "view_submission",
      team: { id: "TPROVENA" },
      user,
      view: {
        id: "VVIEW",
        callback_id:
          kind === "approve"
            ? slackApproveModalCallbackId
            : slackPassModalCallbackId,
        private_metadata: JSON.stringify({
          schemaVersion: 1,
          reference,
          channelId: "CCHANNEL",
        }),
        state: {
          values: {
            [noteBlock]: { note: { type: "plain_text_input", value: note } },
            pass_reasons: {
              reasons: {
                type: "checkboxes",
                selected_options: reasons.map((value) => ({ value })),
              },
            },
          },
        },
      },
    };
  }
  async function send(payload: unknown) {
    const body = new URLSearchParams({
      payload: JSON.stringify(payload),
    }).toString();
    const timestamp = String(now.getTime() / 1000);
    const signature = `v0=${createHmac("sha256", key).update(`v0:${timestamp}:${body}`).digest("hex")}`;
    return handle(
      new Request("https://web.example.invalid/api/slack/events", {
        method: "POST",
        body,
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "x-slack-request-timestamp": timestamp,
          "x-slack-signature": signature,
        },
      }),
    );
  }
  async function drain() {
    for (const task of tasks.splice(0)) await task();
  }
  return {
    reference,
    authorizeSlackAction,
    recordSubmissionDecision,
    openView,
    postEphemeral,
    close,
    tasks,
    deps,
    button,
    view,
    send,
    drain,
  };
}

describe("signed Slack decisions", () => {
  it.each(["recorded", "replayed"] as const)(
    "schedules an IDs-only wake after %s without waiting for its send",
    async (outcome) => {
      const r = await rig();
      r.recordSubmissionDecision.mockResolvedValue({ ...committed, outcome });
      let finish: () => void = () => undefined;
      const slowSend = new Promise<void>((resolve) => {
        finish = resolve;
      });
      const send = vi.fn(() => slowSend);
      vi.mocked(r.deps.scheduleOutboxWake).mockImplementation((wake) => {
        r.deps.schedule(async () => {
          expect(wake).toEqual({ correlationId: id, outboxEventId: id });
          await send();
        });
      });
      expect(await (await r.send(r.view())).text()).toBe("");
      expect(r.deps.scheduleOutboxWake).toHaveBeenCalledExactlyOnceWith({
        correlationId: id,
        outboxEventId: id,
      });
      expect(send).not.toHaveBeenCalled();
      const completing = r.drain();
      expect(send).toHaveBeenCalledOnce();
      finish();
      await completing;
    },
  );
  it("preserves the successful ACK if immediate wake scheduling fails", async () => {
    const r = await rig();
    vi.mocked(r.deps.scheduleOutboxWake).mockImplementation(() => {
      throw new Error("private transport detail");
    });
    expect(await (await r.send(r.view())).text()).toBe("");
    expect(r.postEphemeral).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(r.deps.log).mock.calls)).not.toContain(
      "private transport detail",
    );
    await r.drain();
  });
  it("does not wake for missing event receipts or refused decisions", async () => {
    const r = await rig();
    r.recordSubmissionDecision
      .mockResolvedValueOnce({ ...committed, outboxEventId: null })
      .mockResolvedValueOnce({ ...committed, outcome: "already_decided" })
      .mockResolvedValueOnce({ schemaVersion: 1, outcome: "withdrawn" });
    for (let index = 0; index < 3; index++)
      expect((await r.send(r.view())).status).toBe(200);
    expect(r.deps.scheduleOutboxWake).not.toHaveBeenCalled();
    await r.drain();
  });

  it("refuses before a write if preprocessing consumed its reserved commit window", async () => {
    const r = await rig();
    let elapsed = 0;
    vi.spyOn(r.deps, "now").mockImplementation(
      () => new Date(now.getTime() + elapsed),
    );
    const config = r.deps.loadConfig();
    vi.spyOn(r.deps, "loadConfig").mockImplementation(() => {
      elapsed = 600;
      return config;
    });
    expect(await (await r.send(r.view())).text()).toBe("");
    expect(r.deps.createDecisionStore).not.toHaveBeenCalled();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledOnce();
  });
  it.each(["empty_pass", "invalid_reason"] as const)(
    "keeps a SQL %s refusal inside the Pass modal",
    async (outcome) => {
      const r = await rig();
      r.recordSubmissionDecision.mockResolvedValue({
        schemaVersion: 1,
        outcome,
      });
      const response = await r.send(r.view("pass", ["too_senior"]));
      expect(await response.json()).toEqual({
        response_action: "errors",
        errors: {
          pass_reasons:
            outcome === "empty_pass"
              ? "Pick a reason or tell us why below."
              : "Please check this field and try again.",
        },
      });
      expect(r.postEphemeral).not.toHaveBeenCalled();
      await r.drain();
    },
  );

  it("caps views.open by the remaining ACK budget and never opens after the deadline", async () => {
    const r = await rig();
    let elapsed = 0;
    vi.spyOn(r.deps, "now").mockImplementation(
      () => new Date(now.getTime() + elapsed),
    );
    r.authorizeSlackAction.mockImplementation(async () => {
      elapsed = 2_100;
      return authorized;
    });
    expect((await r.send(r.button())).status).toBe(200);
    expect(r.deps.createInteractive).toHaveBeenCalledWith("synthetic", 400);
    await r.drain();
    elapsed = 0;
    r.authorizeSlackAction.mockImplementation(async () => {
      elapsed = 2_600;
      return authorized;
    });
    expect((await r.send(r.button())).status).toBe(200);
    expect(r.openView).toHaveBeenCalledOnce();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Provena could not record that just now. Please try again in a minute.",
      }),
    );
  });
  it("returns SL22 for failed modal opening or authorization without writing a decision", async () => {
    const r = await rig();
    r.openView.mockResolvedValueOnce({
      ok: false,
      error: "expired_trigger_id",
    });
    await r.send(r.button());
    r.authorizeSlackAction.mockRejectedValueOnce(
      new Error("private database detail"),
    );
    await r.send(r.button());
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledTimes(2);
    expect(r.recordSubmissionDecision).not.toHaveBeenCalled();
  });

  it.each(["approve", "pass"] as const)(
    "opens the %s modal synchronously from trusted authorization",
    async (kind) => {
      const r = await rig();
      expect((await r.send(r.button(kind))).status).toBe(200);
      expect(r.authorizeSlackAction).toHaveBeenCalledWith({
        submissionId: id,
        actionNonce: nonce,
        channelId: "CCHANNEL",
        teamId: "TCLIENT",
        userId: "UCLIENT",
      });
      expect(r.openView).toHaveBeenCalledTimes(1);
      const input = r.openView.mock.calls[0]?.[0];
      expect(input).toMatchObject({
        triggerId: "trigger.synthetic",
        view: {
          callback_id:
            kind === "approve"
              ? slackApproveModalCallbackId
              : slackPassModalCallbackId,
        },
      });
      expect(JSON.stringify(input)).toContain("Alex Sample");
      expect(JSON.stringify(input)).not.toContain("Client Sample");
      if (kind === "pass") {
        expect(JSON.stringify(input)).not.toContain("Only agencies");
        expect(JSON.stringify(input)).not.toContain("brain:");
      }
      expect(r.recordSubmissionDecision).not.toHaveBeenCalled();
      expect(r.close).not.toHaveBeenCalled();
      await r.drain();
      expect(r.close).toHaveBeenCalledOnce();
    },
  );
  it.each([
    [
      { schemaVersion: 1, outcome: "provena_member", companyName: "Warp" },
      "Only the client decides on a candidate. If Warp told you their decision, record it in Provena OS.",
    ],
    [
      {
        schemaVersion: 1,
        outcome: "not_pending",
        candidateName: "Alex Sample",
        decision,
      },
      "Alex Sample was already approved by Jane Sample.",
    ],
    [
      {
        schemaVersion: 1,
        outcome: "not_pending",
        candidateName: "Alex Sample",
        decision: { ...decision, decision: "pass", note: "Not a fit" },
      },
      "Alex Sample was already passed on by Jane Sample.",
    ],
    [
      { schemaVersion: 1, outcome: "withdrawn", candidateName: "Alex Sample" },
      "Provena withdrew Alex Sample. No decision is needed.",
    ],
    [
      { schemaVersion: 1, outcome: "channel_mismatch" },
      "Provena could not record that just now. Please try again in a minute.",
    ],
    [
      { schemaVersion: 1, outcome: "stale_reference" },
      "Provena could not record that just now. Please try again in a minute.",
    ],
  ] as const)("privately refuses %j after ACK", async (outcome, text) => {
    const r = await rig();
    r.authorizeSlackAction.mockResolvedValue(outcome);
    expect(await (await r.send(r.button())).text()).toBe("");
    expect(r.postEphemeral).not.toHaveBeenCalled();
    expect(r.openView).not.toHaveBeenCalled();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledWith({
      channelId: "CCHANNEL",
      userId: "UCLIENT",
      text,
    });
    expect(r.recordSubmissionDecision).not.toHaveBeenCalled();
  });
  it("verifies the action reference and actor team before opening a database", async () => {
    const r = await rig();
    await r.send(r.button("approve", "bad-reference"));
    const missingTeam = { ...r.button(), user: { id: "UCLIENT" } };
    await r.send(missingTeam);
    const expired = await signActionReference(
      { submissionId: id, nonce, expiresAt: new Date(now.getTime() - 1000) },
      key,
    );
    await r.send(r.button("approve", expired));
    expect(r.deps.createDecisionStore).not.toHaveBeenCalled();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledTimes(3);
  });
  it("does not acknowledge a decision until the protected command commits", async () => {
    const r = await rig();
    let release: (result: RecordSubmissionDecisionResult) => void = () =>
      undefined;
    const committedLater = new Promise<RecordSubmissionDecisionResult>(
      (resolve) => {
        release = resolve;
      },
    );
    r.recordSubmissionDecision.mockReturnValue(committedLater);
    let acknowledged = false;
    const response = r.send(r.view()).then((value) => {
      acknowledged = true;
      return value;
    });
    await vi.waitFor(() =>
      expect(r.recordSubmissionDecision).toHaveBeenCalledOnce(),
    );
    expect(acknowledged).toBe(false);
    release(committed);
    expect(await (await response).text()).toBe("");
    expect(r.openView).not.toHaveBeenCalled();
    expect(r.postEphemeral).not.toHaveBeenCalled();
    expect(r.authorizeSlackAction).not.toHaveBeenCalled();
    expect(r.close).not.toHaveBeenCalled();
    await r.drain();
  });
  it("reuses the installation-scoped view identity without trigger_id on repeated delivery", async () => {
    const r = await rig();
    r.recordSubmissionDecision
      .mockResolvedValueOnce(committed)
      .mockResolvedValueOnce({ ...committed, outcome: "replayed" });
    for (let i = 0; i < 2; i++)
      expect(
        await (
          await r.send(r.view("pass", ["too_senior"], "  Context  "))
        ).text(),
      ).toBe("");
    expect(r.recordSubmissionDecision).toHaveBeenCalledTimes(2);
    expect(r.recordSubmissionDecision.mock.calls[0]?.[0]).toEqual(
      r.recordSubmissionDecision.mock.calls[1]?.[0],
    );
    expect(r.recordSubmissionDecision).toHaveBeenCalledWith({
      submissionId: id,
      actionNonce: nonce,
      channelId: "CCHANNEL",
      teamId: "TCLIENT",
      userId: "UCLIENT",
      displayName: "Client Sample",
      triggerId: "slack:view:TPROVENA:VVIEW",
      decision: "pass",
      reasonCodes: ["too_senior"],
      noteText: "Context",
      correlationId: id,
    });
    await r.drain();
  });
  it("keeps an empty Pass open against the reasons field and records nothing", async () => {
    const r = await rig();
    const response = await r.send(r.view("pass", [], "  "));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      response_action: "errors",
      errors: { pass_reasons: "Pick a reason or tell us why below." },
    });
    expect(r.deps.createDecisionStore).not.toHaveBeenCalled();
  });
  it("accepts note-only Pass and rejects invented or duplicate reasons without database access", async () => {
    const r = await rig();
    expect(
      await (await r.send(r.view("pass", [], "Different direction"))).text(),
    ).toBe("");
    expect(r.recordSubmissionDecision).toHaveBeenCalledOnce();
    for (const reasons of [["invented"], ["too_senior", "too_senior"]])
      expect(
        await (await r.send(r.view("pass", reasons))).json(),
      ).toMatchObject({
        response_action: "errors",
        errors: { pass_reasons: expect.any(String) },
      });
    expect(r.recordSubmissionDecision).toHaveBeenCalledOnce();
    await r.drain();
  });
  it("answers a raced decision before the private identity read or reply runs", async () => {
    const r = await rig();
    r.recordSubmissionDecision.mockResolvedValue({
      ...committed,
      outcome: "already_decided",
    });
    r.authorizeSlackAction.mockResolvedValue({
      schemaVersion: 1,
      outcome: "not_pending",
      candidateName: "Alex Sample",
      decision,
    });
    expect(await (await r.send(r.view())).text()).toBe("");
    expect(r.authorizeSlackAction).not.toHaveBeenCalled();
    expect(r.postEphemeral).not.toHaveBeenCalled();
    expect(r.close).not.toHaveBeenCalled();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Alex Sample was already approved by Jane Sample.",
      }),
    );
    expect(r.close).toHaveBeenCalledOnce();
  });
  it("returns SL22 on database failure, without leaking diagnostics or waiting for private work", async () => {
    const r = await rig();
    r.recordSubmissionDecision.mockRejectedValue(
      new Error("private SQL and body"),
    );
    expect(await (await r.send(r.view())).text()).toBe("");
    expect(r.postEphemeral).not.toHaveBeenCalled();
    await r.drain();
    expect(r.postEphemeral).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "Provena could not record that just now. Please try again in a minute.",
      }),
    );
    expect(JSON.stringify(vi.mocked(r.deps.log).mock.calls)).not.toContain(
      "private SQL",
    );
  });
  it("keeps gates closed before any interaction store or provider is created", async () => {
    const r = await rig();
    const current = r.deps.loadConfig();
    vi.spyOn(r.deps, "loadConfig").mockReturnValue({
      ...current,
      slackClientApprovalEnabled: false,
    });
    expect((await r.send(r.button())).status).toBe(503);
    expect(r.deps.createDecisionStore).not.toHaveBeenCalled();
    expect(r.deps.createInteractive).not.toHaveBeenCalled();
  });
});
