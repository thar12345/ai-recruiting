export type DisconnectClientConnectionErrorCode =
  | "invalid"
  | "forbidden"
  | "not_found"
  | "stale"
  | "already_inactive"
  | "unavailable";

export type DisconnectClientConnectionState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{ status: "error"; code: DisconnectClientConnectionErrorCode }>;

export type NarrowClientConnectionSourcesErrorCode =
  | "invalid"
  | "forbidden"
  | "not_found"
  | "stale"
  | "inactive"
  | "cannot_widen"
  | "unavailable";

export type NarrowClientConnectionSourcesState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; changed: boolean }>
  | Readonly<{
      status: "error";
      code: NarrowClientConnectionSourcesErrorCode;
    }>;

export const idleDisconnectClientConnectionState: DisconnectClientConnectionState =
  Object.freeze({ status: "idle" });
export const idleNarrowClientConnectionSourcesState: NarrowClientConnectionSourcesState =
  Object.freeze({ status: "idle" });
