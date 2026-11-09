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
 * and draws SVG. A supported response type or a supported file signature in
 * a generically typed response is `accepted`; a failed read is `unverified`.
 * This is a preflight estimate: Slack's fetch can still fail independently.
 */
export type SlackImageVerdict = "accepted" | "refused" | "unverified";

export type SlackImageChecker = Readonly<{
  check: (imageUrl: string) => Promise<SlackImageVerdict>;
}>;

const acceptedTypes = new Set(["image/gif", "image/jpeg", "image/png"]);
const genericTypes = new Set([
  "",
  "application/octet-stream",
  "binary/octet-stream",
]);
const imageSignatures = [
  Uint8Array.of(0xff, 0xd8, 0xff),
  Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
  new TextEncoder().encode("GIF87a"),
  new TextEncoder().encode("GIF89a"),
];
const maximumSignatureBytes = 8;
const maximumRedirects = 3;
const connectDeadlineMs = 2_000;
const totalDeadlineMs = 4_000;

function contentType(value: string | undefined): string {
  return (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

/** Object stores sometimes serve image bytes as octet-stream. Keep only the
 * signature, never the whole photo, and stop reading as soon as it is known. */
async function checkSignature(
  body: AsyncIterable<Uint8Array>,
): Promise<SlackImageVerdict> {
  const prefix = new Uint8Array(maximumSignatureBytes);
  let length = 0;
  for await (const chunk of body) {
    const taken = Math.min(chunk.length, maximumSignatureBytes - length);
    prefix.set(chunk.subarray(0, taken), length);
    length += taken;
    if (
      imageSignatures.some(
        (signature) =>
          length >= signature.length &&
          signature.every((byte, index) => prefix[index] === byte),
      )
    )
      return "accepted";
    if (length === maximumSignatureBytes) return "refused";
  }
  return "refused";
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
 * Reads headers and at most an eight-byte signature over the jd-extraction transport:
 * the connection is pinned to a public address resolved once, so neither a
 * private host nor a rebinding answer is ever reached.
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
        try {
          const { statusCode } = response;
          if (statusCode >= 300 && statusCode < 400) {
            const location = response.headers.location;
            if (redirects >= maximumRedirects || location === undefined) {
              return "refused";
            }
            url = sendableUrl(location, url);
            continue;
          }
          if (statusCode < 200 || statusCode >= 300) return "refused";
          const type = contentType(response.headers["content-type"]);
          if (acceptedTypes.has(type)) return "accepted";
          if (!genericTypes.has(type)) return "refused";
          return await checkSignature(response.body);
        } catch {
          return "unverified";
        } finally {
          response.close();
        }
      }
      return "refused";
    } finally {
      clearTimeout(deadline);
    }
  }

  return Object.freeze({ check });
}
