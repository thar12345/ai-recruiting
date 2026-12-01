export type ClientConnectConsentErrorCode =
  "invalid" | "no_source" | "unavailable" | "invite_required";

export type ClientConnectConsentState =
  | Readonly<{ status: "idle" | "needs_review" }>
  | Readonly<{ status: "error"; code: ClientConnectConsentErrorCode }>;

export const idleClientConnectConsentState: ClientConnectConsentState =
  Object.freeze({ status: "idle" });
