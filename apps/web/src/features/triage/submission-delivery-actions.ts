"use server";

import "server-only";

import { z } from "zod";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";
import { scheduleCommittedOutboxWake } from "@/server/a2-outbox-wake";

import type { SubmissionDeliveryActionState } from "./submission-delivery-state";
import {
  refreshTriage,
  runTriageCommand,
} from "./triage-command-runner.server";
import { triageInboxEnabled } from "./triage-runtime-availability.server";

const retryInput = z
  .object({ submissionId: z.uuid(), idempotencyKey: z.uuid() })
  .strict();
const withdrawInput = retryInput
  .extend({
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
  })
  .strict();
const unavailable = { status: "error", code: "unavailable" } as const;

export async function withdrawSubmissionAction(
  raw: unknown,
): Promise<SubmissionDeliveryActionState> {
  if (!triageInboxEnabled() || !slackClientApprovalEnabled())
    return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  const input = withdrawInput.safeParse(raw);
  if (!input.success) return { status: "error", code: "invalid" };
  const state = await runTriageCommand<SubmissionDeliveryActionState>(
    member,
    "withdraw_submission",
    async (database, actor, correlationId) => {
      const result = await database.withdrawSubmission({
        ...actor,
        ...input.data,
        correlationId,
      });
      switch (result.outcome) {
        case "withdrawn":
          if (result.outboxEventId !== null)
            scheduleCommittedOutboxWake({
              correlationId,
              outboxEventId: result.outboxEventId,
            });
          return { status: "success" };
        case "conflict":
        case "idempotency_conflict":
          return { status: "conflict" };
        case "not_found":
        case "not_pending":
          return { status: "error", code: result.outcome };
        case "actor_forbidden":
          return unavailable;
      }
    },
    unavailable,
  );
  if (state.status === "success" || state.status === "conflict")
    refreshTriage();
  return state;
}

export async function retrySubmissionDeliveryAction(
  raw: unknown,
): Promise<SubmissionDeliveryActionState> {
  if (!triageInboxEnabled() || !slackClientApprovalEnabled())
    return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  const input = retryInput.safeParse(raw);
  if (!input.success) return { status: "error", code: "invalid" };
  const state = await runTriageCommand<SubmissionDeliveryActionState>(
    member,
    "retry_submission_delivery",
    async (database, actor, correlationId) => {
      const result = await database.retrySubmissionDelivery({
        ...actor,
        ...input.data,
        correlationId,
      });
      switch (result.outcome) {
        case "requested":
          scheduleCommittedOutboxWake({
            correlationId,
            outboxEventId: result.outboxEventId,
          });
          return { status: "success" };
        case "channel_unhealthy":
          return {
            status: "error",
            code: "channel_unhealthy",
            reason: result.refusalReason,
          };
        case "idempotency_conflict":
          return { status: "conflict" };
        case "not_found":
        case "not_failed":
          return { status: "error", code: result.outcome };
        case "actor_forbidden":
          return unavailable;
      }
    },
    unavailable,
  );
  if (state.status === "success" || state.status === "conflict")
    refreshTriage();
  return state;
}
