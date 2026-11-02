// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { InngestTestEngine, mockCtx } from "@inngest/test";
import { Inngest } from "inngest";
import { updateSubmissionDecisionCard } from "@provena/application";
import { testUuid } from "@provena/testkit";
import {
  slackThreadRig,
  threadRootTs,
} from "../../testkit/slack-thread-fixture";
import {
  submissionFixtureId,
  submissionCorrelationId,
} from "../test/slack-submission-fixture";
import { createUpdateSubmissionCard } from "./update-submission-card";
const calls = (r: ReturnType<typeof slackThreadRig>, method: string) =>
  r.slack.calls.filter((call) => call.method === method);
describe("decided Slack card", () => {
  it.each(["approve", "pass"] as const)(
    "renders immutable %s with original mention and posts one notice across duplicate events",
    async (decision) => {
      const r = slackThreadRig();
      r.store.decision = {
        ...r.store.decision!,
        decision,
        reasonCodes: decision === "pass" ? ["location"] : [],
        reasonLabels: decision === "pass" ? ["Location"] : [],
      };
      const worker = createUpdateSubmissionCard(
        new Inngest({ id: "slack-thread-test" }),
        r.ports,
        r.ports,
      );
      for (let index = 0; index < 2; index++) {
        const run = await new InngestTestEngine({ function: worker }).execute({
          events: [
            {
              name: "provena/submission.card.update.requested.v1",
              data: {
                schemaVersion: 1,
                recordId: submissionFixtureId,
                outboxEventId: testUuid(0x1131 + index),
                correlationId: submissionCorrelationId,
                causationId: null,
                companyId: testUuid(0x1133),
                roleId: testUuid(0x1134),
                candidacyId: testUuid(0x1135),
                reason: "decision",
              },
            },
          ],
          transformCtx: mockCtx,
        });
        expect(run.error).toBeUndefined();
        expect(JSON.stringify(run.result)).not.toContain("Synthetic");
      }
      expect(calls(r, "updateMessage")).toHaveLength(1);
      expect(calls(r, "postMessage")).toHaveLength(1);
      expect(r.store.marked).toBe(true);
      expect(JSON.stringify(calls(r, "updateMessage")[0]?.input)).toContain(
        "<@U0CLIENT>",
      );
      expect(JSON.stringify(calls(r, "updateMessage")[0]?.input)).not.toContain(
        "action_id",
      );
    },
  );
  it("recovers a notice posted before its response was lost without posting twice", async () => {
    const r = slackThreadRig();
    let first = true;
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        postMessage: async (
          input: Parameters<typeof r.slack.postMessage>[0],
        ) => {
          const posted = await r.slack.postMessage(input);
          if (first) {
            first = false;
            throw new Error("Synthetic lost response");
          }
          return posted;
        },
      },
    };
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("updated");
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("settled");
    expect(calls(r, "postMessage")).toHaveLength(1);
    expect(calls(r, "updateMessage")).toHaveLength(1);
  });
  it("repeats an ambiguous immutable update safely and never accepts a refused database receipt", async () => {
    const r = slackThreadRig();
    let first = true;
    const ports = {
      ...r.ports,
      slack: {
        ...r.slack,
        updateMessage: async (
          input: Parameters<typeof r.slack.updateMessage>[0],
        ) => {
          const updated = await r.slack.updateMessage(input);
          if (first) {
            first = false;
            throw new Error("Synthetic lost response");
          }
          return updated;
        },
      },
    };
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("retry");
    r.advance();
    r.store.rejectMarker = true;
    expect(
      await updateSubmissionDecisionCard(ports, submissionFixtureId),
    ).toMatchObject({
      outcome: "retry",
      reasonCode: "decision_receipt_refused",
    });
    r.store.rejectMarker = false;
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("updated");
    expect(calls(r, "updateMessage")).toHaveLength(2);
    expect(calls(r, "postMessage")).toHaveLength(1);
    expect(calls(r, "updateMessage")[0]?.input).toEqual(
      calls(r, "updateMessage")[1]?.input,
    );
  });
  it("allows repaired permissions to retry definite card refusals and respects durable 429 delay", async () => {
    const r = slackThreadRig();
    let rate = true;
    const update = vi.fn(async () =>
      rate
        ? { ok: false as const, error: "ratelimited", retryAfterSeconds: 3600 }
        : { ok: true as const, value: { ts: threadRootTs } },
    );
    const ports = { ...r.ports, slack: { ...r.slack, updateMessage: update } };
    expect(
      await updateSubmissionDecisionCard(ports, submissionFixtureId),
    ).toMatchObject({ outcome: "retry", retryAfterSeconds: 3600 });
    rate = false;
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("retry");
    expect(update).toHaveBeenCalledTimes(1);
    r.store.state = { ...r.store.state, resumeAfter: null };
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("updated");
    const x = slackThreadRig();
    let refuse = true;
    const p = {
      ...x.ports,
      slack: {
        ...x.slack,
        updateMessage: async () =>
          refuse
            ? { ok: false as const, error: "not_in_channel" }
            : { ok: true as const, value: { ts: threadRootTs } },
      },
    };
    expect(
      (await updateSubmissionDecisionCard(p, submissionFixtureId)).outcome,
    ).toBe("retry");
    refuse = false;
    expect(
      (await updateSubmissionDecisionCard(p, submissionFixtureId)).outcome,
    ).toBe("updated");
  });
  it("re-sends a decided card refused with invalid_blocks once without images", async () => {
    const r = slackThreadRig();
    r.store.state = {
      ...r.store.state,
      presentation: {
        version: 3,
        photoUrl: "https://media.example.invalid/person.jpg",
        employerName: "Example Labs",
        employerLogoUrl:
          "https://www.google.com/s2/favicons?domain=example.invalid&sz=64",
      },
    };
    const update = vi.fn(
      async (input: Parameters<typeof r.slack.updateMessage>[0]) =>
        JSON.stringify(input).includes('"type":"image"')
          ? { ok: false as const, error: "invalid_blocks" }
          : r.slack.updateMessage(input),
    );
    const ports = { ...r.ports, slack: { ...r.slack, updateMessage: update } };
    expect(
      (await updateSubmissionDecisionCard(ports, submissionFixtureId)).outcome,
    ).toBe("updated");
    expect(update).toHaveBeenCalledTimes(2);
    const sent = calls(r, "updateMessage");
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0]?.input)).toContain("Example Labs");
    expect(JSON.stringify(sent[0]?.input)).toContain("<@U0CLIENT>");
  });
  it("keeps retrying a decided card refused with invalid_blocks when it has no image", async () => {
    const r = slackThreadRig();
    const update = vi.fn(async () => ({
      ok: false as const,
      error: "invalid_blocks",
    }));
    const ports = { ...r.ports, slack: { ...r.slack, updateMessage: update } };
    expect(
      await updateSubmissionDecisionCard(ports, submissionFixtureId),
    ).toMatchObject({ outcome: "retry", reasonCode: "invalid_blocks" });
    expect(update).toHaveBeenCalledTimes(1);
  });
  it("makes no read or provider call with the gate off", async () => {
    const r = slackThreadRig();
    const load = vi.spyOn(r.store, "loadSubmissionDelivery");
    expect(
      (
        await updateSubmissionDecisionCard(
          { ...r.ports, enabled: false },
          submissionFixtureId,
        )
      ).outcome,
    ).toBe("held");
    expect(load).not.toHaveBeenCalled();
    expect(r.slack.calls).toEqual([]);
  });
});
