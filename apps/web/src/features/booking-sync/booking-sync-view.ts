import {
  calendlyLinkOwnership,
  type BookingConnectionList,
  type BookingHiringManager,
  type BookingRole,
  type PublicBookingInvitation,
} from "@provena/application";
import {
  bookingProviders,
  type BookingLinkTool,
  type BookingProvider,
} from "@provena/contracts";

export type BookingConnectionsData =
  | Readonly<{
      status: "ready";
      view: Extract<BookingConnectionList, { outcome: "loaded" }>;
    }>
  | Readonly<{ status: "not_configured" | "not_found" | "unavailable" }>;

/** A provider this deployment offers on the hiring manager's page. */
export type OfferedBookingProvider = Readonly<{
  provider: BookingProvider;
  oauth: boolean;
  apiKey: boolean;
}>;

export type PublicBookingInvitationData =
  | Readonly<{
      status: "ready";
      view: Extract<PublicBookingInvitation, { outcome: "loaded" }>;
      providers: readonly OfferedBookingProvider[];
      /** The provider of the link's latest sign-in when it expired without
       * coming back; read only while the link can still connect. */
      oauthAbandonedProvider: BookingProvider | null;
    }>
  | Readonly<{ status: "unavailable" }>;

export type BookingInviteState =
  | Readonly<{ status: "idle" }>
  | Readonly<{ status: "success"; connectionPath: string; email: string }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "unavailable";
    }>;

export type BookingDisconnectState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "unavailable";
    }>;

export type PublicBookingState =
  | Readonly<{ status: "idle" | "pending" }>
  | Readonly<{
      status: "disconnected";
      /** The provider the link had connected, read before the disconnect
       * revoked the link, so the confirmation can name it. */
      provider: BookingProvider | null;
    }>
  | Readonly<{ status: "error"; code: "invalid_key" | "unavailable" }>
  | Readonly<{
      status: "error";
      code: "already_connected_other_provider";
      /** The provider live for the hiring manager, when it could be read. */
      liveProvider: BookingProvider | null;
    }>;

export const idleBookingInviteState: BookingInviteState = Object.freeze({
  status: "idle",
});
export const idleBookingDisconnectState: BookingDisconnectState = Object.freeze(
  { status: "idle" },
);
export const idlePublicBookingState: PublicBookingState = Object.freeze({
  status: "idle",
});

export type MeetingBookingResolveState =
  | Readonly<{ status: "idle" | "success" }>
  | Readonly<{
      status: "error";
      code: "invalid" | "forbidden" | "not_found" | "conflict" | "unavailable";
    }>;

export const idleMeetingBookingResolveState: MeetingBookingResolveState =
  Object.freeze({ status: "idle" });

/** The query the OAuth callback adds when setup was refused because another
 * provider is live for the hiring manager. */
export const otherProviderRefusalQuery = Object.freeze({
  name: "setup",
  value: "other_provider",
});

/** What the page can say when the provider sent the hiring manager back with
 * a refusal instead of a code. The callback carries it in the same `setup`
 * query as the other-provider refusal; the provider's own error text is never
 * shown. */
export type SignInRefusal = "declined" | "admin_blocked" | "failed";

/** The provider's OAuth `error` value, as the page explains it. Google sends
 * `admin_policy_enforced` when a Workspace admin blocks the app, if it
 * returns at all. */
export function signInRefusalFor(error: string): SignInRefusal {
  switch (error) {
    case "access_denied":
      return "declined";
    case "admin_policy_enforced":
      return "admin_blocked";
    default:
      return "failed";
  }
}

/** Reads the callback's refusal query; anything else is no refusal. */
export function readSignInRefusal(value: unknown): SignInRefusal | null {
  return value === "declined" || value === "admin_blocked" || value === "failed"
    ? value
    : null;
}

/** Why setup or sync stopped, as the page and the Company card explain it. */
export type BookingFailureReason =
  | "scopeMissing"
  | "tooManyEvents"
  | "refreshTokenMissing"
  | "oauthRejected"
  | "credentialRejected";

/**
 * Reads a worker error code (`<provider>_<reason>`, a credential refusal may
 * name its call and status after the reason). A code this build does not
 * know gives no reason, and the generic copy stands.
 */
export function bookingFailureReason(errorCode: string | null): Readonly<{
  provider: BookingProvider;
  reason: BookingFailureReason;
}> | null {
  if (errorCode === null) return null;
  const provider = bookingProviders.find((name) =>
    errorCode.startsWith(`${name}_`),
  );
  if (provider === undefined) return null;
  const rest = errorCode.slice(provider.length + 1);
  const reason: BookingFailureReason | null =
    rest === "scope_missing"
      ? "scopeMissing"
      : rest === "too_many_events"
        ? "tooManyEvents"
        : rest === "refresh_token_missing"
          ? "refreshTokenMissing"
          : rest === "oauth_rejected"
            ? "oauthRejected"
            : rest === "credential_rejected" ||
                rest.startsWith("credential_rejected_")
              ? "credentialRejected"
              : null;
  return reason === null ? null : { provider, reason };
}

/**
 * The hiring manager's connection while it can sync: connected, needing
 * attention, or being set up. A disconnected, revoked or abandoned one names
 * no tool the Roles' links could be compared with.
 */
export function liveBookingConnection(
  manager: Pick<BookingHiringManager, "connection">,
): BookingHiringManager["connection"] {
  const connection = manager.connection;
  if (connection === null) return null;
  return connection.status === "connected" ||
    connection.status === "degraded" ||
    (connection.status === "pending" && connection.workOperation === "setup")
    ? connection
    : null;
}

/**
 * Whether a connection sees the bookings a Role's link makes. A Google
 * Calendar connection sees every meeting that lands on the calendar, whatever
 * tool booked it; an unknown link tool gives nothing to compare.
 */
export function linkToolFitsConnection(
  linkTool: BookingLinkTool | null,
  provider: BookingProvider,
): boolean {
  return (
    linkTool === null || provider === "google_calendar" || linkTool === provider
  );
}

/**
 * Whether a Role's Calendly link is known not to be the hiring manager's own
 * page while their live connection is Calendly. Calendly reports only the
 * connected user's own events, so a team, round-robin or coordinator page
 * books meetings Provena never hears about. A link or page that cannot be
 * compared says nothing.
 */
export function calendlyLinkNotOwned(
  role: Pick<BookingRole, "linkTool" | "schedulingUrl">,
  connection: BookingHiringManager["connection"],
): boolean {
  return (
    connection !== null &&
    connection.provider === "calendly" &&
    role.linkTool === "calendly" &&
    role.schedulingUrl !== null &&
    calendlyLinkOwnership(role.schedulingUrl, connection.schedulingUrl) ===
      "not_owned"
  );
}

/** Catalogue keys under `Product.BookingSync.providers`, one per provider, so
 * a provider added to the contract fails to compile until it has a name. */
export const bookingProviderLabelKeys = Object.freeze({
  calcom: "calcom",
  calendly: "calendly",
  google_calendar: "google_calendar",
} as const satisfies Record<BookingProvider, string>);

/** Catalogue keys under `Product.BookingSync.linkTools`. */
export const bookingLinkToolLabelKeys = Object.freeze({
  calcom: "calcom",
  calendly: "calendly",
  google_calendar: "google_calendar",
  other: "other",
} as const satisfies Record<BookingLinkTool, string>);
