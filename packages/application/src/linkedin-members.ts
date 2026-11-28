import type {
  LinkedInMemberFacts,
  LinkedInMemberStage,
  LinkedInMemberHold,
} from "@provena/domain";
import type { OutreachActor } from "./outreach-sending.ts";

export type LinkedInMemberFactsRead = Readonly<{
  companyId: string;
  roleId: string;
  observedAt: Date;
  members: readonly LinkedInMemberFacts[];
  summary: Readonly<{
    totalMembers: number;
    pendingCount: number;
    stageCounts: Readonly<Record<LinkedInMemberStage, number>>;
    holdCounts: Readonly<Record<LinkedInMemberHold, number>>;
  }>;
}>;
export interface LinkedInMembersPort {
  loadLinkedInMemberFacts(
    actor: OutreachActor,
    command: Readonly<{ roleId: string; membershipIds: readonly string[] }>,
  ): Promise<
    | Readonly<{ outcome: "loaded"; value: LinkedInMemberFactsRead }>
    | Readonly<{ outcome: "actor_forbidden" | "not_found" | "invalid_request" }>
  >;
}
