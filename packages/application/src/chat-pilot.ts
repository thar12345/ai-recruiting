/**
 * Whether the acting Member is enrolled in the chat pilot. The database owns
 * the answer; this command only refuses a malformed actor before the port call.
 * Enrolling and withdrawing are operator actions with no application command.
 */

export type ChatPilotActor = Readonly<{
  actorAuthUserId: string;
  actorMemberId: string;
}>;

export type LoadChatPilotEnrollmentResult =
  | Readonly<{ enrolled: boolean; outcome: "loaded" }>
  | Readonly<{ outcome: "actor_forbidden" | "invalid_request" }>;

export interface ChatPilotPort {
  readonly loadChatPilotEnrollment: (
    actor: ChatPilotActor,
  ) => Promise<LoadChatPilotEnrollmentResult>;
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export async function loadChatPilotEnrollment(
  port: ChatPilotPort,
  actor: ChatPilotActor,
): Promise<LoadChatPilotEnrollmentResult> {
  if (
    !uuidPattern.test(actor.actorMemberId) ||
    !uuidPattern.test(actor.actorAuthUserId)
  )
    return Object.freeze({ outcome: "invalid_request" });
  return port.loadChatPilotEnrollment({
    actorAuthUserId: actor.actorAuthUserId,
    actorMemberId: actor.actorMemberId,
  });
}
