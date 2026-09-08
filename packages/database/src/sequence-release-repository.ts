import {
  parseReleaseMembersCommand,
  parseReleaseMembersResult,
  type SequenceReleaseStore,
} from "@provena/application";

export type SequenceReleaseQueryExecutor = <T = unknown>(
  strings: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<readonly T[]>;

export class SequenceReleaseRepositoryError extends Error {
  readonly code: "invalid_input" | "invalid_result";

  constructor(code: "invalid_input" | "invalid_result") {
    super(code);
    this.name = "SequenceReleaseRepositoryError";
    this.code = code;
  }
}

/** Worker-only adapter. It issues one protected command and never retries an uncertain response. */
export function createSequenceReleaseRepository(
  execute: SequenceReleaseQueryExecutor,
): SequenceReleaseStore {
  return Object.freeze({
    async releaseMembers(input) {
      const command = parseReleaseMembersCommand(input);
      if (command === null)
        throw new SequenceReleaseRepositoryError("invalid_input");
      const rows = await execute`select
        released.outcome,
        released.batch_id as "batchId",
        released.released_count as "releasedCount",
        released.excluded_json as "excluded",
        released.ledger_day::text as "ledgerDay"
      from private.release_members(
        ${command.sendingInboxId}::uuid,
        ${command.providerCampaignId}::uuid,
        ${command.candidateMemberIds}::uuid[],
        ${command.runId}::uuid,
        ${command.slotKey}::text,
        ${command.correlationId}::uuid
      ) as released`;
      if (rows.length !== 1)
        throw new SequenceReleaseRepositoryError("invalid_result");
      const result = parseReleaseMembersResult(rows[0]);
      if (result === null)
        throw new SequenceReleaseRepositoryError("invalid_result");
      return result;
    },
  } satisfies SequenceReleaseStore);
}
