export type LinkedInAccountHealthClaim = Readonly<{
  senderAccountId: string;
  companyId: string;
  providerConnectionId: string;
  providerWorkspaceId: string;
  providerAccountId: string;
  expectedProfileUrl: string;
  claimToken: string;
  generation: number;
}>;

export interface LinkedInAccountHealthPort {
  claimLinkedInAccountHealth(
    command: Readonly<{
      providerWorkspaceId: string;
      limit: number;
    }>,
  ): Promise<readonly LinkedInAccountHealthClaim[]>;
  settleLinkedInAccountHealth(
    command: Readonly<{
      senderAccountId: string;
      claimToken: string;
      generation: number;
      status: "connected" | "disconnected" | "unknown";
      profileUrl: string | null;
    }>,
  ): Promise<"settled" | "stale">;
}
