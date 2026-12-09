import {
  readSourcingCompensationPolicy,
  type SourcingCompensationPolicyReadPort,
} from "@provena/application";
import {
  normalizeUuidInput,
  readMember,
  readSingleRow,
  type TriageQueryExecutor,
} from "./triage-repository-values.ts";

export function createSourcingCompensationPolicyRepository(
  execute: TriageQueryExecutor,
  createError: () => Error,
): SourcingCompensationPolicyReadPort {
  return {
    async loadSourcingCompensationPolicy(query) {
      const ids = [
        query.actorMemberId,
        query.actorAuthUserId,
        query.roleId,
      ].map(normalizeUuidInput);
      if (
        ids.some((id) => id === null) ||
        (query.runId !== null && normalizeUuidInput(query.runId) === null)
      )
        return { outcome: "not_found" };
      try {
        const row = readSingleRow(
          await execute`select outcome, policy_json as "policyJson" from private.load_sourcing_compensation_policy(${ids[0]}::uuid,${ids[1]}::uuid,${ids[2]}::uuid,${query.runId === null ? null : normalizeUuidInput(query.runId)}::uuid)`,
          ["outcome", "policyJson"],
        );
        const outcome = readMember(row.outcome, [
          "loaded",
          "actor_forbidden",
          "not_found",
        ] as const);
        if (outcome !== "loaded") return { outcome };
        const policy = readSourcingCompensationPolicy(row.policyJson);
        if (row.policyJson !== null && policy === null) throw createError();
        return { outcome, policy };
      } catch {
        throw createError();
      }
    },
  };
}
