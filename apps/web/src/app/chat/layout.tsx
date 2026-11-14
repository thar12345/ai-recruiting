import type { ReactNode } from "react";

import { slackClientApprovalEnabled } from "@/features/companies/company-slack-channel-data";
import { loadChatShellData } from "@/features/chat/chat-shell-data";
import { requireChatPilot } from "@/features/chat/chat-pilot.server";
import { ChatShell } from "@/features/chat/components/chat-shell";
import { ChatRuntimeProvider } from "@/features/chat/runtime/chat-runtime-provider";
import { triageInboxEnabled } from "@/features/triage/triage-runtime-availability.server";
import { requireMember } from "@/lib/auth/require-member";

/**
 * The chat's frame. It gates the whole segment on the pilot, so a Member who is
 * not enrolled never reaches a chat page, and keeps one runtime for the
 * segment so a turn survives the move from `/chat` to `/chat/[id]`.
 */
export default async function ChatLayout({
  children,
}: Readonly<{ children: ReactNode }>) {
  const member = await requireMember();
  await requireChatPilot();
  const shell = await loadChatShellData();

  return (
    <ChatRuntimeProvider>
      <ChatShell
        hasMoreRecent={shell.status === "ready" && shell.hasMore}
        member={member}
        recent={shell.status === "ready" ? shell.recent : null}
        recentCursor={shell.status === "ready" ? shell.nextCursor : null}
        tasksEnabled={slackClientApprovalEnabled()}
        triageEnabled={triageInboxEnabled()}
      >
        {children}
      </ChatShell>
    </ChatRuntimeProvider>
  );
}
