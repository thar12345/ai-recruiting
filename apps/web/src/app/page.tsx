import { redirect } from "next/navigation";

import { readCurrentMemberChatPilot } from "@/features/chat/chat-pilot.server";
import { requireMember } from "@/lib/auth/require-member";

/**
 * The landing is not a security boundary, so a pilot read that fails lands on
 * `/roles`; `/chat` itself fails closed.
 */
export default async function Home() {
  await requireMember();
  redirect(
    (await readCurrentMemberChatPilot()) === "enrolled" ? "/chat" : "/roles",
  );
}
