import type { CDPSession } from "@playwright/test";

export type SourcingNetworkResponse = {
  requestedAt: number;
  receivedAt: number | null;
  completedAt: number | null;
  settledAt: number | null;
  status: number;
  encodedResourceBytes: number | null;
  decodedBodyBytes: number | null;
  bodyCapture: "pending" | "captured" | "unavailable";
  failed: boolean;
  cancelled: boolean;
  ttfbMs: number | null;
  downloadMs: number | null;
};

/** Record transport completion separately from optional response-body capture. */
export function beginSourcingNetwork(session: CDPSession) {
  const responses = new Map<string, SourcingNetworkResponse>();
  const receivedTimes = new Map<string, number>();
  const bodies: Promise<void>[] = [];
  const listeners = new Set<() => void>();
  const changed = () => listeners.forEach((listener) => listener());
  const requested = (event: {
    requestId: string;
    type?: string;
    request: { url: string };
  }) => {
    if (
      !["Document", "Fetch"].includes(event.type ?? "") ||
      !new URL(event.request.url).pathname.endsWith("/sourcing")
    )
      return;
    responses.set(event.requestId, {
      requestedAt: Date.now(),
      receivedAt: null,
      completedAt: null,
      settledAt: null,
      status: 0,
      encodedResourceBytes: null,
      decodedBodyBytes: null,
      bodyCapture: "pending",
      failed: false,
      cancelled: false,
      ttfbMs: null,
      downloadMs: null,
    });
    changed();
  };
  const received = (event: {
    requestId: string;
    timestamp: number;
    type: string;
    response: {
      url: string;
      status: number;
      timing?: { receiveHeadersEnd: number; sendEnd: number };
    };
  }) => {
    const existing = responses.get(event.requestId);
    if (!existing) return;
    receivedTimes.set(event.requestId, event.timestamp);
    responses.set(event.requestId, {
      ...existing,
      receivedAt: Date.now(),
      completedAt: null,
      settledAt: null,
      status: event.response.status,
      encodedResourceBytes: null,
      decodedBodyBytes: null,
      bodyCapture: "pending",
      failed: false,
      cancelled: false,
      ttfbMs: event.response.timing
        ? event.response.timing.receiveHeadersEnd -
          event.response.timing.sendEnd
        : null,
      downloadMs: null,
    });
    changed();
  };
  const finished = (event: {
    requestId: string;
    timestamp: number;
    encodedDataLength: number;
  }) => {
    const response = responses.get(event.requestId);
    if (!response) return;
    response.completedAt = Date.now();
    response.settledAt = response.completedAt;
    response.encodedResourceBytes = event.encodedDataLength;
    response.downloadMs =
      (event.timestamp - receivedTimes.get(event.requestId)!) * 1000;
    bodies.push(
      session
        .send("Network.getResponseBody", { requestId: event.requestId })
        .then((body) => {
          response.decodedBodyBytes = Buffer.byteLength(
            body.body,
            body.base64Encoded ? "base64" : "utf8",
          );
          response.bodyCapture = "captured";
        })
        .catch(() => {
          response.bodyCapture = "unavailable";
        }),
    );
    changed();
  };
  const failed = (event: { requestId: string; canceled?: boolean }) => {
    const response = responses.get(event.requestId);
    if (!response) return;
    response.settledAt = Date.now();
    response.failed = !event.canceled;
    response.cancelled = event.canceled === true;
    response.bodyCapture = "unavailable";
    changed();
  };
  session.on("Network.requestWillBeSent", requested);
  session.on("Network.responseReceived", received);
  session.on("Network.loadingFinished", finished);
  session.on("Network.loadingFailed", failed);
  return {
    responses: () =>
      [...responses.values()].map((response) => ({ ...response })),
    async stop() {
      const complete = () =>
        [...responses.values()].every(
          (response) => response.settledAt !== null,
        );
      if (!complete())
        await new Promise<void>((resolve) => {
          const done = () => {
            if (complete()) {
              clearTimeout(timeout);
              listeners.delete(done);
              resolve();
            }
          };
          const timeout = setTimeout(() => {
            listeners.delete(done);
            resolve();
          }, 10000);
          listeners.add(done);
          done();
        });
      session.off("Network.requestWillBeSent", requested);
      session.off("Network.responseReceived", received);
      session.off("Network.loadingFinished", finished);
      session.off("Network.loadingFailed", failed);
      await Promise.all(bodies);
      return [...responses.values()];
    },
  };
}
