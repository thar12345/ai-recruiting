import "server-only";

import { loadChatPilotEnrollment } from "@provena/application";
import { loadWebServerConfig } from "@provena/config/web-server";
import { createDatabase } from "@provena/database";
import type { ActiveMember } from "@provena/domain";
import { notFound } from "next/navigation";

import { requireActiveMember } from "@/lib/auth/require-member";

export type ChatPilotRead = "enrolled" | "not_enrolled" | "unavailable";

/**
 * Whether the Member is enrolled in the chat pilot. A failed read is its own
 * answer so the landing can fall back to `/roles` while every chat boundary
 * still fails closed.
 */
export async function readChatPilot(
  member: Pick<ActiveMember, "authUserId" | "id">,
): Promise<ChatPilotRead> {
  try {
    const database = createDatabase(loadWebServerConfig().databaseUrl, {
      runtime: "web",
    });
    try {
      const result = await loadChatPilotEnrollment(database, {
        actorAuthUserId: member.authUserId,
        actorMemberId: member.id,
      });
      if (result.outcome !== "loaded") return "unavailable";
      return result.enrolled ? "enrolled" : "not_enrolled";
    } finally {
      await database.close().catch(() => undefined);
    }
  } catch {
    return "unavailable";
  }
}

/** The current Member's pilot state, for a page that only needs to route. */
export async function readCurrentMemberChatPilot(): Promise<ChatPilotRead> {
  return readChatPilot(await requireActiveMember());
}

/**
 * The gate for a chat boundary that already holds the active Member, such as a
 * Server Action. A Member who is not enrolled gets not found, and an unreadable
 * pilot state raises instead of guessing.
 */
export async function assertChatPilot(
  member: Pick<ActiveMember, "authUserId" | "id">,
): Promise<void> {
  const pilot = await readChatPilot(member);
  if (pilot === "not_enrolled") notFound();
  if (pilot === "unavailable") throw new Error("Chat is unavailable.");
}

/**
 * The gate for every chat page. Call it after the route's own
 * `requireMember()`.
 */
export async function requireChatPilot(): Promise<ActiveMember> {
  const member = await requireActiveMember();
  await assertChatPilot(member);
  return member;
}
