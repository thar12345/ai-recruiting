/**
 * What a Slack channel command tells the CPL. Every refusal the database
 * answers by name is mapped to a code the card renders by name; two the CPL
 * cannot act on (a replayed key with different content, an input the form
 * could not have produced) read as one generic failure.
 */

export type SlackChannelActionKind = "request" | "resend" | "member" | "check";

export type SlackChannelActionErrorCode =
  | "name-invalid"
  | "email-invalid"
  | "name-claimed"
  | "request-open"
  | "channel-live"
  | "company-archived"
  | "forbidden"
  | "not-found"
  | "too-soon"
  | "not-pending"
  | "not-connected"
  | "not-configured"
  | "unavailable";

export type SlackChannelFormField = "channelName" | "inviteEmail";

export type SlackChannelActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      action: SlackChannelActionKind;
      code: SlackChannelActionErrorCode;
      field: SlackChannelFormField | null;
      status: "error";
    }>
  | Readonly<{
      action: SlackChannelActionKind;
      status: "success";
      wasReplayed: boolean;
    }>;

export const idleSlackChannelActionState: SlackChannelActionState =
  Object.freeze({ status: "idle" });

/** The request command's own check on a channel name, after lowercasing and trimming. */
export const slackChannelNamePattern = /^[a-z0-9][a-z0-9-]{0,79}$/u;

export function normalizeSlackChannelName(value: string): string {
  return value.trim().toLowerCase();
}

/**
 * A coarse shape check for the invitation address: one `@`, something on each
 * side, no whitespace. The database normalizes the address itself; this only
 * stops a blank or obviously malformed field before a round trip.
 */
export const slackInviteEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export type SlackDirectoryPerson = Readonly<{
  /** The real name, or the display name when Slack has no real one; never blank. */
  name: string;
  title: string | null;
  userId: string;
}>;

export type SlackDirectorySearchResult =
  | Readonly<{ people: readonly SlackDirectoryPerson[]; status: "ok" }>
  | Readonly<{
      status: "not_configured" | "not_connected" | "unavailable";
    }>;
