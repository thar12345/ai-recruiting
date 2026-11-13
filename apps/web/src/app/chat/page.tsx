import { agentConversationLimits } from "@provena/application";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { loadChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import { requireChatPilot } from "@/features/chat/chat-pilot.server";
import { ChatHome } from "@/features/chat/components/chat-home";
import { requireMember } from "@/lib/auth/require-member";

export default async function ChatHomePage() {
  await requireMember();
  await requireChatPilot();
  const t = await getTranslations("Product.Chat.shell");
  const options = await loadChatFocusOptions();

  return (
    <>
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <ChatHome
        messageMaximumCharacters={
          agentConversationLimits.memberMessageMaximumCharacters
        }
        options={options.status === "ready" ? options.options : null}
      />
    </>
  );
}
