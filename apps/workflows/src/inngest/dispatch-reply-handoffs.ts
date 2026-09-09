import {
  dispatchReplyHandoffs,
  type PendingReplyHandoff,
  type ReplyHandoffAnnouncerPort,
  type ReplyHandoffStorePort,
} from "@provena/application";
import { replyClassificationRequestedEnvelopeSchema } from "@provena/contracts";
import { cron, type Inngest } from "inngest";

function announcerFor(inngest: Inngest): ReplyHandoffAnnouncerPort {
  return Object.freeze({
    async announce(handoff: PendingReplyHandoff) {
      const data = replyClassificationRequestedEnvelopeSchema.parse({
        candidacyId: handoff.candidacyId,
        causationId: null,
        companyId: handoff.companyId,
        correlationId: handoff.correlationId,
        dispatchGeneration: handoff.dispatchGeneration,
        outboxEventId: null,
        recordId: handoff.messageId,
        roleId: handoff.roleId,
        schemaVersion: 1,
      });
      try {
        await inngest.send({
          data,
          id: `reply-handoff:${handoff.messageId}:${handoff.dispatchGeneration}`,
          name: "provena/reply.classify.requested.v1",
        });
        return { ok: true } as const;
      } catch {
        return {
          errorCode: "reply_handoff_announce_failed",
          ok: false,
        } as const;
      }
    },
  });
}

export function createDispatchReplyHandoffs(
  inngest: Inngest,
  database: ReplyHandoffStorePort,
  now: () => Date = () => new Date(),
) {
  const announcer = announcerFor(inngest);
  return inngest.createFunction(
    {
      concurrency: 1,
      id: "dispatch-reply-handoffs-v1",
      name: "Dispatch reply handoffs",
      retries: 5,
      triggers: [cron("* * * * *")],
    },
    async ({ step }) =>
      step.run("dispatch-reply-handoffs", () =>
        dispatchReplyHandoffs({ announcer, store: database }, { now: now() }),
      ),
  );
}
