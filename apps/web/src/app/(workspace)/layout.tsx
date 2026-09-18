import type { ReactNode } from "react";

import { AppShell } from "@/components/product/app-shell";
import { SequenceDraftProvider } from "@/features/outreach/sequence-drafts";
import { loadTriageBadgeData } from "@/features/triage/badge-data";
import { loadTriageBadgeCountAction } from "@/features/triage/triage-actions";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { toTriageBadgeCount } from "@/features/triage/view-model";
import { requireActiveMember, requireMember } from "@/lib/auth/require-member";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const member = await requireMember();

  const activeMember = await requireActiveMember();
  // Closed, the gate makes no badge read at all.
  const triageOn = triageInboxEnabled();
  const triageUnread = triageOn
    ? toTriageBadgeCount(await loadTriageBadgeData())
    : null;
  return (
    <SequenceDraftProvider memberId={activeMember.id}>
      <AppShell
        member={member}
        readTriageUnread={triageOn ? loadTriageBadgeCountAction : null}
        triageUnread={triageUnread}
      >
        {children}
      </AppShell>
    </SequenceDraftProvider>
  );
}
