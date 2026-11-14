import { agentConversationLimits } from "@provena/application";
import { notFound } from "next/navigation";
import { z } from "zod";

import { loadChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { requireChatPilot } from "@/features/chat/chat-pilot.server";
import { ConversationView } from "@/features/chat/components/conversation-view";
import { loadConversationData } from "@/features/chat/conversation-data";
import { loadJobWatchData } from "@/features/chat/job-watch-data";
import { loadSourcingReviewActor } from "@/features/roles/sourcing-chat-cards-data";
import { SourcingBriefProvider } from "@/features/chat/sourcing-brief-context";
import { loadSourcingBriefData } from "@/features/chat/sourcing-brief-data";
import { toConversationView } from "@/features/chat/conversation-view-model";
import { JobWatchPoller } from "@/features/chat/runtime/job-watch-poller";
import { requireMember } from "@/lib/auth/require-member";

export default async function ConversationPage(
  props: PageProps<"/chat/[conversationId]">,
) {
  await requireMember();
  await requireChatPilot();
  const { conversationId } = await props.params;
  const id = z.uuid().safeParse(conversationId);
  if (!id.success) notFound();

  const data = await loadConversationData(id.data);
  if (data.status === "not_found") notFound();
  if (data.status === "unavailable")
    throw new Error("The conversation is unavailable.");

  const view = toConversationView(data.page, data.focusNames);
  // Only the owner can change the focus, so only the owner needs the choices.
  const options = view.isOwner ? await loadChatFocusOptions() : null;
  const jobs = await loadJobWatchData(id.data);
  // Only the owner decides candidates in the pack panel, so only the owner needs the Member.
  const reviewer = view.isOwner ? await loadSourcingReviewActor() : null;
  const brief = await loadSourcingBriefData(
    id.data,
    data.page.conversation.roleId,
    view.isOwner,
  );

  return (
    <JobWatchPoller
      canMarkViewed={view.isOwner}
      conversationId={view.id}
      initial={jobs.watches}
    >
      <SourcingBriefProvider value={brief}>
        <ConversationView
          focusOptions={options?.status === "ready" ? options.options : null}
          messageMaximumCharacters={
            agentConversationLimits.memberMessageMaximumCharacters
          }
          packReviewer={reviewer}
          view={view}
        />
      </SourcingBriefProvider>
    </JobWatchPoller>
  );
}
