import {
  slackApproveActionId,
  slackPassActionId,
  slackApproveModalCallbackId,
  slackPassModalCallbackId,
  slackApproveNoteBlockId,
  slackApproveNoteActionId,
  slackPassNoteBlockId,
  slackPassNoteActionId,
  slackPassReasonsBlockId,
  slackPassReasonsActionId,
  type SlackBlockActions,
  type SlackViewSubmission,
} from "@provena/contracts";
import { parsePassReasonCode } from "@provena/domain";

function isSlackId(value: string): boolean {
  return /^[A-Z][A-Z0-9]{1,63}$/u.exec(value)?.[0] === value;
}
export type SlackInteractionIntent = Readonly<{
  reference: string;
  channelId: string;
  userId: string;
  teamId: string;
  displayName: string | null;
  decision: "approve" | "pass";
}>;
function actor(user: SlackBlockActions["user"]) {
  // The envelope's team is the app installation, not the Slack Connect actor.
  if (!isSlackId(user.id) || !user.team_id || !isSlackId(user.team_id))
    return null;
  return {
    userId: user.id,
    teamId: user.team_id,
    displayName: user.name?.trim() || user.username?.trim() || null,
  };
}
export function parseSlackButtonIntent(
  payload: SlackBlockActions,
): SlackInteractionIntent | null {
  const identity = actor(payload.user);
  const action = payload.actions[0];
  if (
    !identity ||
    payload.actions.length !== 1 ||
    !action?.value ||
    !payload.channel ||
    !isSlackId(payload.channel.id)
  )
    return null;
  const decision =
    action.action_id === slackApproveActionId
      ? "approve"
      : action.action_id === slackPassActionId
        ? "pass"
        : null;
  return decision === null
    ? null
    : {
        ...identity,
        decision,
        reference: action.value,
        channelId: payload.channel.id,
      };
}
/** No names or actor identity are carried in the modal's context. */
export function composeSlackModalMetadata(
  intent: Pick<SlackInteractionIntent, "reference" | "channelId">,
): string {
  return JSON.stringify({
    schemaVersion: 1,
    reference: intent.reference,
    channelId: intent.channelId,
  });
}
export type SlackViewIntent = SlackInteractionIntent &
  Readonly<{
    triggerId: string;
    noteText: string | null;
    reasonCodes: readonly string[];
    invalidField: string | null;
  }>;
export function parseSlackViewIntent(
  payload: SlackViewSubmission,
): SlackViewIntent | null {
  const identity = actor(payload.user);
  const installationId = payload.team?.id ?? payload.enterprise?.id;
  if (!identity || !installationId || !isSlackId(installationId)) return null;
  const decision =
    payload.view.callback_id === slackApproveModalCallbackId
      ? "approve"
      : payload.view.callback_id === slackPassModalCallbackId
        ? "pass"
        : null;
  if (!decision) return null;
  let metadata: unknown;
  try {
    metadata = JSON.parse(payload.view.private_metadata ?? "");
  } catch {
    return null;
  }
  if (
    typeof metadata !== "object" ||
    metadata === null ||
    Array.isArray(metadata) ||
    Object.keys(metadata).length !== 3 ||
    !("schemaVersion" in metadata) ||
    metadata.schemaVersion !== 1 ||
    !("reference" in metadata) ||
    typeof metadata.reference !== "string" ||
    metadata.reference.length > 2000 ||
    !("channelId" in metadata) ||
    typeof metadata.channelId !== "string" ||
    !isSlackId(metadata.channelId)
  )
    return null;
  const noteBlock =
    decision === "approve" ? slackApproveNoteBlockId : slackPassNoteBlockId;
  const noteAction =
    decision === "approve" ? slackApproveNoteActionId : slackPassNoteActionId;
  const note = payload.view.state.values[noteBlock]?.[noteAction];
  const reasons =
    payload.view.state.values[slackPassReasonsBlockId]?.[
      slackPassReasonsActionId
    ];
  const noteText = note?.value?.trim() || null;
  const reasonCodes =
    decision === "pass"
      ? (reasons?.selected_options?.map((option) => option.value) ?? [])
      : [];
  let invalidField: string | null = null;
  if (
    note &&
    (note.type !== "plain_text_input" || (noteText?.length ?? 0) > 4000)
  )
    invalidField = noteBlock;
  if (
    decision === "pass" &&
    ((reasons && reasons.type !== "checkboxes") ||
      reasonCodes.length > 10 ||
      new Set(reasonCodes).size !== reasonCodes.length ||
      reasonCodes.some((reason) => parsePassReasonCode(reason) === null))
  )
    invalidField = slackPassReasonsBlockId;
  return {
    ...identity,
    decision,
    reference: metadata.reference,
    channelId: metadata.channelId,
    // The view survives Slack retries and optional trigger_id omission. It is
    // scoped to the installation, never to an actor supplied by the metadata.
    triggerId: `slack:view:${installationId}:${payload.view.id}`,
    noteText,
    reasonCodes,
    invalidField,
  };
}
