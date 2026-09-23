"use server";

import "server-only";

import { z } from "zod";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { requireActiveMember } from "@/lib/auth/require-member";

import {
  refreshTriage,
  runTriageCommand,
} from "./triage-command-runner.server";
import { triageInboxEnabled } from "./triage-runtime-availability.server";

const inputSchema = z
  .object({
    submissionId: z.uuid(),
    decision: z.enum(["approve", "pass"]),
    noteText: z.string().trim().min(1).max(4000),
    expectedLockVersion: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER),
    idempotencyKey: z.uuid(),
  })
  .strict();

export type SubmissionCorrectionActionState =
  | Readonly<{ status: "success" }>
  | Readonly<{ status: "conflict" }>
  | Readonly<{
      status: "error";
      code:
        | "not_enabled"
        | "invalid"
        | "not_found"
        | "not_decided"
        | "note_required"
        | "correction_not_supported"
        | "unavailable";
    }>;

export async function recordSubmissionDecisionCorrectionAction(
  raw: unknown,
): Promise<SubmissionCorrectionActionState> {
  if (!triageInboxEnabled() || !slackClientApprovalEnabled())
    return { status: "error", code: "not_enabled" };
  const member = await requireActiveMember();
  const parsed = inputSchema.safeParse(raw);
  if (!parsed.success) return { status: "error", code: "invalid" };
  const state = await runTriageCommand<SubmissionCorrectionActionState>(
    member,
    "record_submission_correction",
    async (database, actor, correlationId) => {
      const result = await database.recordSubmissionDecisionCorrection({
        ...actor,
        ...parsed.data,
        correlationId,
      });
      switch (result.outcome) {
        case "recorded":
        case "replayed":
          return { status: "success" };
        case "conflict":
        case "idempotency_conflict":
          return { status: "conflict" };
        case "not_found":
        case "not_decided":
        case "note_required":
        case "correction_not_supported":
          return { status: "error", code: result.outcome };
        case "actor_forbidden":
          return { status: "error", code: "unavailable" };
      }
    },
    { status: "error", code: "unavailable" },
  );
  if (state.status === "success" || state.status === "conflict")
    refreshTriage();
  return state;
}
