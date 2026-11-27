import type {
  CalcomConnectionList,
  PublicCalcomInvitation,
} from "@provena/application";

export type CalcomConnectionsData =
  | Readonly<{
      status: "ready";
      view: Extract<CalcomConnectionList, { outcome: "loaded" }>;
    }>
  | Readonly<{ status: "not_configured" | "not_found" | "unavailable" }>;

export type PublicCalcomInvitationData =
  | Readonly<{
      status: "ready";
      view: Extract<PublicCalcomInvitation, { outcome: "loaded" }>;
      oauthAvailable: boolean;
    }>
  | Readonly<{ status: "unavailable" }>;

export type CalcomInviteState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; connectionPath: string; email: string }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "unavailable";
    }>;

export type CalcomDisconnectState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "unavailable";
    }>;

export type PublicCalcomState =
  | Readonly<{ status: "idle" | "pending" | "disconnected" }>
  | Readonly<{ status: "error"; code: "invalid_key" | "unavailable" }>;

export const idleCalcomInviteState: CalcomInviteState = Object.freeze({
  status: "idle",
});
export const idleCalcomDisconnectState: CalcomDisconnectState = Object.freeze({
  status: "idle",
});
export const idlePublicCalcomState: PublicCalcomState = Object.freeze({
  status: "idle",
});

export type CalcomResolveState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "conflict" | "unavailable";
    }>;

export const idleCalcomResolveState: CalcomResolveState = Object.freeze({
  status: "idle",
});
