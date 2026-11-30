import type { CandidateCompensation } from "@provena/contracts";

export type CandidateCompensationRow = Readonly<{
  resultId: string;
  status: "pending" | "estimated" | "unavailable";
  estimate: CandidateCompensation | null;
  estimatedAt: string | null;
}>;

export type CompensationReadPort = Readonly<{
  loadCandidateCompensations: (
    command: Readonly<{
      actorAuthUserId: string;
      actorMemberId: string;
      roleId: string;
      resultIds: readonly string[];
      source: "regular" | "autonomous";
    }>,
  ) => Promise<
    | Readonly<{ outcome: "loaded"; rows: readonly CandidateCompensationRow[] }>
    | Readonly<{ outcome: "actor_forbidden" | "invalid_request" | "not_found" }>
  >;
}>;
