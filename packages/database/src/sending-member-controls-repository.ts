import {
  parseStopEnrollmentCommand,
  parseStopEnrollmentResult,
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
          ${command.enrollmentId}::uuid,${command.correlationId}::uuid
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
