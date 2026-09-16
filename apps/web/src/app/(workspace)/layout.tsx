import type { ReactNode } from "react";

import { AppShell } from "@/components/product/app-shell";
import { SequenceDraftProvider } from "@/features/outreach/sequence-drafts";
import { requireActiveMember, requireMember } from "@/lib/auth/require-member";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const member = await requireMember();

  const activeMember = await requireActiveMember();
  return (
    <SequenceDraftProvider memberId={activeMember.id}>
      <AppShell member={member}>{children}</AppShell>
    </SequenceDraftProvider>
  );
}
