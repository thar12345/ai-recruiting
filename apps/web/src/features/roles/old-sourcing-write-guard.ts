import "server-only";

import type { ActiveMember } from "@provena/domain";

import { readChatPilot } from "@/features/chat/chat-pilot.server";

/**
 * What a stale old Sourcing tab gets back when it tries to start work for a
 * Member whose Sourcing tab is now the chat landing. Every old action's state
 * has this `unavailable` error, so the browser says it did not go through.
 */
export const oldSourcingWriteRefusal = Object.freeze({
  code: "unavailable",
  status: "error",
} as const);

/**
 * Whether the old tab's start-work actions must refuse this Member. They stay
 * open only for a Member who is not in the chat, and an unreadable chat state
 * refuses too, so a failed read never lets the old tab start a search. Stop,
 * rename, archive and the decision actions do not call this: finishing or
 * undoing what is already there stays possible.
 */
export async function refusesOldSourcingWrite(
  member: Pick<ActiveMember, "authUserId" | "id">,
): Promise<boolean> {
  return (await readChatPilot(member)) !== "not_enrolled";
}
