import type { ReactNode } from "react";

import { deploymentEnvironmentAccent } from "@/design-system/environment-accent";
import { loadChatShellData } from "@/features/chat/chat-shell-data";
import { ChatShell } from "@/features/chat/components/chat-shell";
import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { SequenceDraftProvider } from "@/features/outreach/sequence-drafts";
import { linkedInTasksEnabled } from "@/features/tasks/linkedin-tasks-runtime.server";
import { loadTasksBadgeSnapshot } from "@/features/tasks/tasks-data";
import { loadTriageBadgeSnapshot } from "@/features/triage/badge-data";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { requireActiveMember, requireMember } from "@/lib/auth/require-member";

export default async function WorkspaceLayout({
  children,
}: {
  children: ReactNode;
}) {
  const member = await requireMember();

  const activeMember = await requireActiveMember();
  const triageEnabled = triageInboxEnabled();
  const tasksEnabled = slackClientApprovalEnabled() || linkedInTasksEnabled();
  const [shell, triageBadge, tasksBadge] = await Promise.all([
    loadChatShellData(),
    triageEnabled ? loadTriageBadgeSnapshot() : null,
    tasksEnabled ? loadTasksBadgeSnapshot() : null,
  ]);
  return (
    <SequenceDraftProvider memberId={activeMember.id}>
      <ChatShell
        environment={deploymentEnvironmentAccent}
        hasMoreRecent={shell.status === "ready" && shell.hasMore}
        member={member}
        recent={shell.status === "ready" ? shell.recent : null}
        recentCursor={shell.status === "ready" ? shell.nextCursor : null}
        tasksEnabled={tasksEnabled}
        tasksOpen={tasksBadge?.count ?? null}
        tasksReadAt={tasksBadge?.readAt ?? 0}
        triageEnabled={triageEnabled}
        triageUnread={triageBadge?.count ?? null}
        triageReadAt={triageBadge?.readAt ?? 0}
      >
        {children}
      </ChatShell>
    </SequenceDraftProvider>
  );
}
