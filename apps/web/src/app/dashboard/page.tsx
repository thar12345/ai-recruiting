import { redirect } from "next/navigation";

import { readCurrentMemberChatPilot } from "@/features/chat/chat-pilot.server";
import { requireMember } from "@/lib/auth/require-member";

/**
 * A failed pilot read sends the Member to `/roles`. The chat route checks
 * enrollment again before serving the workspace.
 */
export default async function Dashboard() {
  await requireMember();
  redirect(
    (await readCurrentMemberChatPilot()) === "enrolled" ? "/chat" : "/roles",
  );
}
