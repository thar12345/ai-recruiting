import { lookup } from "node:dns/promises";
import type { IncomingHttpHeaders } from "node:http";
import { request as httpsRequest, type RequestOptions } from "node:https";

import { addressesMatch } from "./destination-policy.ts";
import {
  SafeJdExtractionFailure,
  type JdDnsResolver,
  type JdHttpResponse,
  type JdHttpsTransport,
  type ResolvedAddress,
} from "./internal-types.ts";

type NodeHttpsIncomingResponse = Readonly<{
  body: AsyncIterable<Uint8Array>;
  destroy: () => void;
  headers: IncomingHttpHeaders;
  remoteAddress: string | undefined;
  statusCode: number | undefined;
}>;

type NodeHttpsSocketHandle = Readonly<{
  onceSecureConnect: (listener: () => void) => void;
}>;

type NodeHttpsRequestHandle = Readonly<{
  destroy: (error: Error) => void;
  end: (body?: Uint8Array) => void;
  onceError: (listener: (error: Error) => void) => void;
  onceSocket: (listener: (socket: NodeHttpsSocketHandle) => void) => void;
}>;

type NodeHttpsRequestPrimitive = (
  options: RequestOptions,
  onResponse: (response: NodeHttpsIncomingResponse) => void,
) => NodeHttpsRequestHandle;

const systemNodeHttpsRequest: NodeHttpsRequestPrimitive = (
  options,
  onResponse,
) => {
  const request = httpsRequest(options, (response) => {
    onResponse(
      Object.freeze({
        body: response,
        destroy: () => response.destroy(),
        headers: response.headers,
        remoteAddress: response.socket.remoteAddress,
        statusCode: response.statusCode,
      }),
    );
  });

  return Object.freeze({
    destroy: (error: Error) => request.destroy(error),
    end: (body?: Uint8Array) => {
      if (body === undefined) request.end();
      else request.end(body);
    },
    onceError: (listener: (error: Error) => void) => {
      request.once("error", listener);
    },
    onceSocket: (listener: (socket: NodeHttpsSocketHandle) => void) => {
      request.once("socket", (socket) => {
        listener(
          Object.freeze({
            onceSecureConnect: (secureListener: () => void) => {
              socket.once("secureConnect", secureListener);
            },
          }),
        );
      });
    },
  });
};

function singleHeader(
  headers: IncomingHttpHeaders,
  name: string,
): string | undefined {
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
}

export const systemJdDnsResolver: JdDnsResolver = Object.freeze({
  async lookup(hostname: string) {
    const results = await lookup(hostname, { all: true, order: "verbatim" });
    const addresses: ResolvedAddress[] = [];

    for (const result of results) {
      if (result.family !== 4 && result.family !== 6) {
        throw new SafeJdExtractionFailure("blocked_destination");
      }
      addresses.push(
        Object.freeze({ address: result.address, family: result.family }),
      );
    }

    return Object.freeze(addresses);
  },
});

export function createNodeHttpsTransport(
  requestPrimitive: NodeHttpsRequestPrimitive = systemNodeHttpsRequest,
): JdHttpsTransport {
  return Object.freeze({
    request(pinnedRequest: Parameters<JdHttpsTransport["request"]>[0]) {
      return new Promise<JdHttpResponse>((resolve, reject) => {
        let connectTimer: NodeJS.Timeout | undefined;
        let settled = false;

        const clearConnectTimer = (): void => {
          if (connectTimer !== undefined) clearTimeout(connectTimer);
          connectTimer = undefined;
        };
        const removeAbortListener = (): void => {
          pinnedRequest.signal.removeEventListener("abort", abortRequest);
        };
        const fail = (error: unknown): void => {
          if (settled) return;
          settled = true;
          clearConnectTimer();
          removeAbortListener();
          reject(error);
        };
        const abortRequest = (): void => {
          if (settled) return;
          const error = new SafeJdExtractionFailure("timeout");
          request.destroy(error);
          fail(error);
        };

        const request = requestPrimitive(
          {
            agent: false,
            family: pinnedRequest.address.family,
            headers:
              pinnedRequest.body === undefined
                ? pinnedRequest.headers
                : {
                    ...pinnedRequest.headers,
                    "content-length": String(
                      pinnedRequest.body.bytes.byteLength,
                    ),
                  },
            hostname: pinnedRequest.url.hostname,
            lookup: (_hostname, _options, callback) => {
              callback(
                null,
                pinnedRequest.address.address,
                pinnedRequest.address.family,
              );
            },
            maxHeaderSize: 16_384,
            method: pinnedRequest.body === undefined ? "GET" : "POST",
            path: `${pinnedRequest.url.pathname}${pinnedRequest.url.search}`,
            port: 443,
            protocol: "https:",
            rejectUnauthorized: true,
            servername: pinnedRequest.url.hostname,
            signal: pinnedRequest.signal,
          },
          (response) => {
            if (settled) {
              response.destroy();
              return;
            }
            clearConnectTimer();
            removeAbortListener();
            const connectedAddress = response.remoteAddress;
            if (
              connectedAddress === undefined ||
              !addressesMatch(pinnedRequest.address, connectedAddress)
            ) {
              response.destroy();
              fail(new SafeJdExtractionFailure("blocked_destination"));
              return;
            }

            settled = true;
            resolve(
              Object.freeze({
                body: response.body,
                close: response.destroy,
                connectedAddress,
                headers: Object.freeze({
                  "content-encoding": singleHeader(
                    response.headers,
                    "content-encoding",
                  ),
                  "content-length": singleHeader(
                    response.headers,
                    "content-length",
                  ),
                  "content-type": singleHeader(
                    response.headers,
                    "content-type",
                  ),
                  location: singleHeader(response.headers, "location"),
                }),
                statusCode: response.statusCode ?? 0,
              }),
            );
          },
        );

        if (settled) return;

        request.onceSocket((socket) => {
          if (settled) return;
          connectTimer = setTimeout(() => {
            const error = new SafeJdExtractionFailure("timeout");
            request.destroy(error);
            fail(error);
          }, pinnedRequest.connectDeadlineMs);
          connectTimer.unref();
          socket.onceSecureConnect(clearConnectTimer);
        });
        request.onceError((error) => {
          fail(
            pinnedRequest.signal.aborted
              ? new SafeJdExtractionFailure("timeout")
              : error,
          );
        });
        pinnedRequest.signal.addEventListener("abort", abortRequest, {
          once: true,
        });
        if (pinnedRequest.signal.aborted) {
          abortRequest();
          return;
        }
        if (pinnedRequest.body === undefined) request.end();
        else request.end(pinnedRequest.body.bytes);
      });
    },
  });
}

export const nodeHttpsTransport = createNodeHttpsTransport();

export type {
  NodeHttpsIncomingResponse,
  NodeHttpsRequestHandle,
  NodeHttpsRequestPrimitive,
  NodeHttpsSocketHandle,
};
