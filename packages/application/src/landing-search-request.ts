import {
  landingSearchRequestSchema,
  type LandingSearchRequest,
} from "@provena/contracts";

import type { SlackPort } from "./slack-port.ts";

export function readLandingSearchRequest(value: unknown): LandingSearchRequest {
  return landingSearchRequestSchema.parse(value);
}

export type LandingSearchIntakeResult =
  | Readonly<{ outcome: "accepted"; outboxEventId: string }>
  | Readonly<{
      outcome: "duplicate" | "conflict" | "rate_limited" | "invalid";
    }>;

export interface LandingSearchIntakePort {
  enqueueLandingSearchRequest(
    requestId: string,
    correlationId: string,
    request: LandingSearchRequest,
  ): Promise<LandingSearchIntakeResult>;
}

export type LandingSearchDeliveryStatus =
  "posted" | "failed" | "uncertain" | "retry";

export interface LandingSearchDeliveryPort {
  claimLandingSearchRequest(
    requestId: string | null,
    claimToken: string,
    channelId: string,
  ): Promise<Readonly<{
    requestId: string;
    request: LandingSearchRequest;
  }> | null>;
  settleLandingSearchRequest(
    requestId: string,
    claimToken: string,
    status: LandingSearchDeliveryStatus,
    messageTs?: string,
    retryAfterSeconds?: number,
  ): Promise<"settled" | "claim_lost">;
}

export type LandingSearchDeliveryPorts = Readonly<{
  store: LandingSearchDeliveryPort;
  slack: Pick<SlackPort, "getChannelInfo" | "postMessage">;
  channelId: string | null;
  claimToken: () => string;
}>;

function composeRequest(
  requestId: string,
  request: LandingSearchRequest,
): string {
  const message =
    "role" in request
      ? {
          title: "New Provena search request",
          fields: [
            ["Name", request.name],
            ["Work email", request.email],
            ["Company", request.company],
            ["Website", request.website],
            ["Role", request.role],
            ["Company stage", request.stage],
            ["Timeline", request.timing],
            ["Location", request.location],
            ["Notes", request.notes],
          ],
        }
      : {
          title: "New Provena waitlist signup",
          fields: [
            ["Name", request.name ?? ""],
            ["Email", request.email],
            ["Company website", request.website ?? ""],
          ],
        };
  return [
    message.title,
    ...message.fields
      .filter(([, value]) => value !== "")
      .map(([label, value]) => label + ": " + value),
    "Request ID: " + requestId,
  ].join("\n");
}

/** Check the destination before posting the request. Retry an explicit rate
 * limit only; after an uncertain send, another post could duplicate the lead. */
export async function deliverLandingSearchRequest(
  ports: LandingSearchDeliveryPorts,
  requestId: string | null,
): Promise<{
  outcome: LandingSearchDeliveryStatus | "idle" | "blocked" | "claim_lost";
}> {
  if (ports.channelId === null) return { outcome: "idle" };
  const channelId = ports.channelId;
  const claimToken = ports.claimToken();
  const claimed = await ports.store.claimLandingSearchRequest(
    requestId,
    claimToken,
    channelId,
  );
  if (claimed === null) return { outcome: "idle" };

  const channel = await ports.slack
    .getChannelInfo({ channelId })
    .catch(() => null);
  if (channel?.ok !== true) {
    const settled = await ports.store.settleLandingSearchRequest(
      claimed.requestId,
      claimToken,
      "retry",
      undefined,
      channel?.retryAfterSeconds,
    );
    return { outcome: settled === "claim_lost" ? settled : "retry" };
  }
  if (
    !channel.value.isPrivate ||
    channel.value.isArchived ||
    channel.value.isExtShared
  ) {
    const settled = await ports.store.settleLandingSearchRequest(
      claimed.requestId,
      claimToken,
      "failed",
    );
    return { outcome: settled === "claim_lost" ? settled : "blocked" };
  }

  const notification = await ports.slack
    .postMessage({
      channelId,
      text: composeRequest(claimed.requestId, claimed.request),
      plainText: true,
    })
    .catch(() => null);
  const status =
    notification?.ok === true
      ? "posted"
      : notification?.error === "ratelimited"
        ? "retry"
        : "uncertain";
  const settled = await ports.store.settleLandingSearchRequest(
    claimed.requestId,
    claimToken,
    status,
    notification?.ok === true ? notification.value.ts : undefined,
    notification?.ok === false ? notification.retryAfterSeconds : undefined,
  );
  return { outcome: settled === "claim_lost" ? settled : status };
}
