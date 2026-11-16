import type { ReactNode } from "react";

import { AppShell } from "@/components/product/app-shell";
import { SequenceDraftProvider } from "@/features/outreach/sequence-drafts";
import { loadTriageBadgeSnapshot } from "@/features/triage/badge-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { loadTasksBadgeSnapshot } from "@/features/tasks/tasks-data";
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
  const tasksOn = slackClientApprovalEnabled();
  const [triageBadge, tasksBadge] = await Promise.all([
    triageOn ? loadTriageBadgeSnapshot() : null,
    tasksOn ? loadTasksBadgeSnapshot() : null,
  ]);
  return (
    <SequenceDraftProvider memberId={activeMember.id}>
      <AppShell
        member={member}
        triageEnabled={triageOn}
        triageUnread={triageBadge?.count ?? null}
        triageReadAt={triageBadge?.readAt ?? 0}
        tasksEnabled={tasksOn}
        tasksOpen={tasksBadge?.count ?? null}
        tasksReadAt={tasksBadge?.readAt ?? 0}
      >
        {children}
      </AppShell>
    </SequenceDraftProvider>
  );
}
