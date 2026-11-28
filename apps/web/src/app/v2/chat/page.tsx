import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ChatScreen } from "@/features/v2/chat/screen/chat-screen";
import { parseChatFocus } from "@/features/v2/chat/screen/chat-focus";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("V2.Chat.screen");

  return { title: t("documentTitle") };
}

export default async function V2ChatPage(props: PageProps<"/v2/chat">) {
  const focus = parseChatFocus(await props.searchParams);

  return (
    <ChatScreen
      key={`${focus.companyId}:${focus.roleId}`}
      initialFocus={focus}
    />
  );
}
