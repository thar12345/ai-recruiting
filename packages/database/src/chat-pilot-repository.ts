import type {
  ChatPilotPort,
  LoadChatPilotEnrollmentResult,
} from "@provena/application";

/**
 * Adapts the chat pilot enrollment read to the application port. The result is
 * read with exact keys and a closed outcome, so a database revision this adapter
 * was not written for is refused instead of half-read.
 */
export type ChatPilotQueryExecutor = (
  query: TemplateStringsArray,
  ...values: readonly unknown[]
) => Promise<unknown>;

const resultKeys = ["enrolled", "outcome"] as const;

function readEnrollment(value: unknown): LoadChatPilotEnrollmentResult {
  const row = Array.isArray(value) && value.length === 1 ? value[0] : undefined;
  if (
    typeof row !== "object" ||
    row === null ||
    Array.isArray(row) ||
    Object.keys(row).sort().join() !== resultKeys.join()
  )
    throw new TypeError("Invalid chat pilot result.");
  const fields = row as Record<(typeof resultKeys)[number], unknown>;
  if (fields.outcome === "loaded") {
    if (typeof fields.enrolled !== "boolean")
      throw new TypeError("Invalid chat pilot result.");
    return Object.freeze({ enrolled: fields.enrolled, outcome: "loaded" });
  }
  if (fields.outcome === "actor_forbidden" && fields.enrolled === null)
    return Object.freeze({ outcome: "actor_forbidden" });
  throw new TypeError("Invalid chat pilot result.");
}

export function createChatPilotRepository(
  execute: ChatPilotQueryExecutor,
  createError: () => Error,
): ChatPilotPort {
  return Object.freeze({
    loadChatPilotEnrollment: async (actor) => {
      try {
        return readEnrollment(
          await execute`select outcome, enrolled
            from private.load_chat_pilot_enrollment(
              ${actor.actorMemberId}::uuid, ${actor.actorAuthUserId}::uuid)`,
        );
      } catch {
        throw createError();
      }
    },
  } satisfies ChatPilotPort);
}
