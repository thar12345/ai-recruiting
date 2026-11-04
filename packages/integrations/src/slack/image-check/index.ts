import "server-only";

import { isPublicAddress } from "../../jd-extraction/destination-policy.ts";
import type {
  JdDnsResolver,
  JdHttpsTransport,
} from "../../jd-extraction/internal-types.ts";
import {
  nodeHttpsTransport,
  systemJdDnsResolver,
} from "../../jd-extraction/node-https-transport.ts";

/**
 * Whether Slack is expected to accept an image it is given. Slack downloads
 * every `image_url` when a message is posted and refuses the whole message
 * when one does not load. A browser draws an image body whatever the status
 * and draws SVG, so only the response itself can say: a 2xx answer with a
 * PNG, JPEG or GIF body type is `accepted`, any other answer is `refused`,
 * and an answer that could not be had is `unverified`.
 */
export type SlackImageVerdict = "accepted" | "refused" | "unverified";

export type SlackImageChecker = Readonly<{
  check: (imageUrl: string) => Promise<SlackImageVerdict>;
}>;

const acceptedTypes = new Set(["image/gif", "image/jpeg", "image/png"]);
const maximumRedirects = 3;
const connectDeadlineMs = 2_000;
const totalDeadlineMs = 4_000;

function contentType(value: string | undefined): string {
  return (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** An address Slack would be refused, or that this server must not reach. */
function sendableUrl(value: string, base?: URL): URL | null {
  let url: URL;
  try {
    url = new URL(value, base);
  } catch {
    return null;
  }
  return url.protocol === "https:" &&
    url.username === "" &&
    url.password === "" &&
    (url.port === "" || url.port === "443")
    ? url
    : null;
}

/**
 * Reads only the status line and headers, over the jd-extraction transport:
 * the connection is pinned to a public address resolved once, so neither a
 * private host nor a rebinding answer is ever reached. No body is read.
 */
export function createSlackImageChecker(
  options: Readonly<{
    resolver?: JdDnsResolver;
    transport?: JdHttpsTransport;
  }> = {},
): SlackImageChecker {
  const resolver = options.resolver ?? systemJdDnsResolver;
  const transport = options.transport ?? nodeHttpsTransport;

  async function check(imageUrl: string): Promise<SlackImageVerdict> {
    const controller = new AbortController();
    const deadline = setTimeout(() => controller.abort(), totalDeadlineMs);
    try {
      let url = sendableUrl(imageUrl);
      for (let redirects = 0; url !== null; redirects += 1) {
        let addresses;
        try {
          addresses = await resolver.lookup(url.hostname);
        } catch {
          return "unverified";
        }
        const address = addresses.find(isPublicAddress);
        if (address === undefined) return "refused";
        let response;
        try {
          response = await transport.request({
            address,
            connectDeadlineMs,
            headers: { accept: "image/*" },
            signal: controller.signal,
            url,
          });
        } catch {
          return "unverified";
        }
        response.close();
        const { statusCode } = response;
        if (statusCode >= 300 && statusCode < 400) {
          const location = response.headers.location;
          if (redirects >= maximumRedirects || location === undefined) {
            return "refused";
          }
          url = sendableUrl(location, url);
          continue;
        }
        return statusCode >= 200 &&
          statusCode < 300 &&
          acceptedTypes.has(contentType(response.headers["content-type"]))
          ? "accepted"
          : "refused";
      }
      return "refused";
    } finally {
      clearTimeout(deadline);
    }
  }

  return Object.freeze({ check });
}
