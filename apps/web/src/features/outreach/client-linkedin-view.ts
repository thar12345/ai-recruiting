import type {
  ClientLinkedInSetup,
  ClientLinkedInStatus,
  PublicClientLinkedInInvitation,
} from "@provena/application";
export type PublicLinkedInData =
  | Readonly<{
      status: "ready";
      view: Extract<PublicClientLinkedInInvitation, { outcome: "loaded" }>;
    }>
  | Readonly<{ status: "unavailable" }>;
export type PublicLinkedInActionState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "pending";
      connectionStatus: ClientLinkedInStatus;
      notice: "pin_not_pending" | null;
      view: Extract<PublicClientLinkedInInvitation, { outcome: "loaded" }>;
    }>
  | Readonly<{ status: "unavailable" }>;
export const idlePublicLinkedInActionState: PublicLinkedInActionState =
  Object.freeze({ status: "idle" });
export type ClientLinkedInMutationState =
  | Readonly<{ status: "idle" }>
  | Readonly<{
      status: "success";
      invitationId: string;
      lockVersion: number;
      token?: string;
    }>
  | Readonly<{
      status: "error";
      code:
        | "invalid"
        | "forbidden"
        | "conflict"
        | "workspace_unavailable"
        | "unavailable";
    }>;
export const idleClientLinkedInMutationState: ClientLinkedInMutationState =
  Object.freeze({ status: "idle" });

export type ClientLinkedInSetupData =
  | Readonly<{
      status: "ready";
      view: Extract<ClientLinkedInSetup, { outcome: "loaded" }>;
    }>
  | Readonly<{ status: "unavailable" }>;
