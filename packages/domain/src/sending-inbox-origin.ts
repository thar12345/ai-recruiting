import type { SendingPolicy } from "./inbox-warmup.ts";

export const sendingInboxOrigins = Object.freeze([
  "provisioned",
  "client_connected",
] as const);

export type SendingInboxOrigin = (typeof sendingInboxOrigins)[number];

export function isSendingInboxOrigin(
  value: unknown,
): value is SendingInboxOrigin {
  return value === "provisioned" || value === "client_connected";
}

export const clientConnectedInboxDailySendCap = 75;

/** The connected-mailbox ceiling never raises a tighter sending policy. */
export function resolveSendingInboxDailyCap(
  origin: SendingInboxOrigin,
  policy: SendingPolicy,
): number {
  switch (origin) {
    case "client_connected":
      return Math.min(
        clientConnectedInboxDailySendCap,
        policy.inboxDailySendCap,
      );
    case "provisioned":
      return policy.inboxDailySendCap;
  }
}
