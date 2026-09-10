import {
  parseStopEnrollmentCommand,
  parseStopEnrollmentResult,
  parseResumeEnrollmentResult,
  parseReassignEnrollmentCommand,
  parseReassignEnrollmentResult,
  parseResumeMailboxSendsCommand,
  parseResumeMailboxSendsResult,
  type ReassignEnrollmentPort,
  type ResumeEnrollmentPort,
  type ResumeMailboxSendsPort,
  type StopEnrollmentPort,
} from "@provena/application";

import type { CampaignPublicationQueryExecutor } from "./campaign-publication-repository.ts";

export function createStopEnrollmentRepository(
  execute: CampaignPublicationQueryExecutor,
): StopEnrollmentPort {
  return {
    async stopEnrollment(input) {
      const command = parseStopEnrollmentCommand(input);
      if (command === null) return { outcome: "not_found" };
      try {
        const rows = await execute`select private.stop_enrollment(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid,${command.enrollmentId}::uuid,
          ${command.correlationId}::uuid
        ) as result`;
        if (!Array.isArray(rows) || rows.length !== 1)
          return { outcome: "unavailable" };
        const row: unknown = rows[0];
        if (
          typeof row !== "object" ||
          row === null ||
          Array.isArray(row) ||
          Object.keys(row).length !== 1 ||
          !("result" in row)
        )
          return { outcome: "unavailable" };
        return (
          parseStopEnrollmentResult(row.result) ?? { outcome: "unavailable" }
        );
      } catch {
        return { outcome: "unavailable" };
      }
    },
  };
}

export function createResumeEnrollmentRepository(
  execute: CampaignPublicationQueryExecutor,
): ResumeEnrollmentPort {
  return {
    async resumeEnrollment(input) {
      const command = parseStopEnrollmentCommand(input);
      if (command === null) return { outcome: "not_found" };
      try {
        const rows = await execute`select private.resume_enrollment(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
          ${command.roleId}::uuid,${command.enrollmentId}::uuid,
          ${command.correlationId}::uuid
        ) as result`;
        const row: unknown =
          Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        return typeof row === "object" &&
          row !== null &&
          !Array.isArray(row) &&
          Object.keys(row).length === 1 &&
          "result" in row
          ? (parseResumeEnrollmentResult(row.result) ?? {
              outcome: "unavailable",
            })
          : { outcome: "unavailable" };
      } catch {
        return { outcome: "unavailable" };
      }
    },
  };
}

export function createReassignEnrollmentRepository(
  execute: CampaignPublicationQueryExecutor,
): ReassignEnrollmentPort {
  return {
    async reassignEnrollment(input) {
      const command = parseReassignEnrollmentCommand(input);
      if (command === null) return { outcome: "not_found" };
      try {
        const rows = await execute`select private.reassign_enrollment(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
          ${command.enrollmentId}::uuid,${command.targetInboxId}::uuid,
          ${command.acknowledged}::boolean,${command.correlationId}::uuid
        ) as result`;
        const row: unknown =
          Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        return typeof row === "object" &&
          row !== null &&
          !Array.isArray(row) &&
          Object.keys(row).length === 1 &&
          "result" in row
          ? (parseReassignEnrollmentResult(row.result) ?? {
              outcome: "unavailable",
            })
          : { outcome: "unavailable" };
      } catch {
        return { outcome: "unavailable" };
      }
    },
  };
}

export function createResumeMailboxSendsRepository(
  execute: CampaignPublicationQueryExecutor,
): ResumeMailboxSendsPort {
  return {
    async resumeMailboxSends(input) {
      const command = parseResumeMailboxSendsCommand(input);
      if (command === null) return { outcome: "not_found" };
      try {
        const rows = await execute`select private.resume_mailbox_sends(
          ${command.actorMemberId}::uuid,${command.actorAuthUserId}::uuid,
          ${command.sendingInboxId}::uuid,${command.correlationId}::uuid
        ) as result`;
        const row: unknown =
          Array.isArray(rows) && rows.length === 1 ? rows[0] : null;
        return typeof row === "object" &&
          row !== null &&
          !Array.isArray(row) &&
          Object.keys(row).length === 1 &&
          "result" in row
          ? (parseResumeMailboxSendsResult(row.result) ?? {
              outcome: "unavailable",
            })
          : { outcome: "unavailable" };
      } catch {
        return { outcome: "unavailable" };
      }
    },
  };
}
