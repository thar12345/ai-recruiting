export type ClientConnectInviteErrorCode =
  | "invalid"
  | "forbidden"
  | "not_found"
  | "company_exists"
  | "conflict"
  | "unavailable";

export type ClientConnectInviteState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; connectionPath: string }>
  | Readonly<{ status: "error"; code: ClientConnectInviteErrorCode }>;

export type ClientConnectRevokeErrorCode =
  "invalid" | "forbidden" | "not_found" | "conflict" | "unavailable";

export type ClientConnectRevokeState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{ status: "error"; code: ClientConnectRevokeErrorCode }>;

export const idleClientConnectInviteState: ClientConnectInviteState =
  Object.freeze({ status: "idle" });
export const idleClientConnectRevokeState: ClientConnectRevokeState =
  Object.freeze({ status: "idle" });
