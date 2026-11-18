export type ClientMailboxError =
  | "invalid"
  | "unavailable"
  | "provider_unavailable"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "role_archived"
  | "mailbox_in_use"
  | "ownership_conflict"
  | "pending_work";

export type ClientMailboxMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      connectionPath?: string;
      adminHelpPath?: string;
    }>
  | Readonly<{ status: "error"; code: ClientMailboxError }>;

export const idleClientMailboxMutationState = Object.freeze({
  status: "idle",
} as const);

export type PublicMailboxConnectionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "pending" }>
  | Readonly<{ status: "unavailable" }>;

export type ClientMailboxesData =
  | Readonly<{
      status: "ready";
      view: Extract<
        import("@provena/application").ClientMailboxList,
        { outcome: "loaded" }
      >;
    }>
  | Readonly<{ status: "not_found" | "unavailable" }>;

export type PublicMailboxInvitationData =
  | Readonly<{
      status: "ready";
      view: Extract<
        import("@provena/application").PublicClientMailboxInvitation,
        { outcome: "loaded" }
      >;
    }>
  | Readonly<{ status: "unavailable" }>;

export type ClientMailboxRemediationState =
  | Readonly<{ status: "idle" | "unavailable" }>
  | Readonly<{
      status: "ready";
      view: Extract<
        import("@provena/application").ClientMailboxRemediation,
        { outcome: "loaded" }
      >;
    }>;
