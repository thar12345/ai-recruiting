import { getTranslations } from "next-intl/server";

import { requireChatPilot } from "@/features/chat/chat-pilot.server";
import { requireMember } from "@/lib/auth/require-member";

export default async function ChatHomePage() {
  await requireMember();
  await requireChatPilot();
  const t = await getTranslations("Product.Chat.shell.home");

  return (
    <main className="flex min-h-svh flex-col gap-6 p-6">
      <h1 className="type-page-title">{t("heading")}</h1>
    </main>
  );
}
