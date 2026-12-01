import { normalizeCompanyPrimaryDomain } from "./role-intake.ts";

const maximumContactFieldLength = 200;
const whitespaceRunPattern = /\s+/gu;
const controlPattern = /\p{Cc}/u;

export type NormalizedClientContactField =
  Readonly<{ ok: true; value: string }> | Readonly<{ ok: false }>;

/**
 * One clean line of 1 to 200 characters, the shape the database stores: NFKC,
 * every run of whitespace a single space, trimmed, no control characters.
 */
function normalizeContactField(value: unknown): NormalizedClientContactField {
  if (typeof value !== "string") return { ok: false };
  const normalized = value
    .normalize("NFKC")
    .replaceAll(whitespaceRunPattern, " ")
    .trim();
  return normalized === "" ||
    normalized.length > maximumContactFieldLength ||
    controlPattern.test(normalized)
    ? { ok: false }
    : { ok: true, value: normalized };
}

export function normalizeClientContactName(
  value: unknown,
): NormalizedClientContactField {
  return normalizeContactField(value);
}

export function normalizeClientContactTitle(
  value: unknown,
): NormalizedClientContactField {
  return normalizeContactField(value);
}

/** Mailbox providers whose domain says nothing about the person's company. */
const consumerMailDomains: ReadonlySet<string> = new Set([
  "aol.com",
  "gmail.com",
  "gmx.com",
  "googlemail.com",
  "hotmail.com",
  "icloud.com",
  "live.com",
  "me.com",
  "msn.com",
  "outlook.com",
  "proton.me",
  "protonmail.com",
  "yahoo.com",
]);

/**
 * What to prefill as a new company's domain: the part of the contact's email
 * after the last `@`, unless it is a consumer mailbox provider or not a valid
 * hostname. Only a suggestion; the client may change or clear it.
 */
export function suggestedCompanyDomain(email: unknown): string | null {
  if (typeof email !== "string") return null;
  const at = email.lastIndexOf("@");
  if (at < 1) return null;
  const domain = normalizeCompanyPrimaryDomain(email.slice(at + 1));
  if (!domain.ok || domain.value === null) return null;
  return consumerMailDomains.has(domain.value) ? null : domain.value;
}

const loopbackHostnames: readonly string[] = [
  "127.0.0.1",
  "localhost",
  "[::1]",
];

export type ConsentRequesterHosts = Readonly<{
  /** The host that serves a metadata-document client's identity, if it has one. */
  identifiedByHost: string | null;
  /** Where the browser goes next: a named host, or an app on this device. */
  returnsTo:
    | Readonly<{ kind: "host"; host: string }>
    | Readonly<{ kind: "this_device" }>;
}>;

function hostnameOf(value: string): string | null {
  try {
    const hostname = new URL(value).hostname;
    return hostname === "" ? null : hostname;
  } catch {
    return null;
  }
}

/**
 * Who is asking, by what the page can actually verify. The client's own name
 * is never an input: anyone can register as "Claude". The redirect host is
 * where the code will be sent, and a metadata-document client is identified by
 * the host that serves its document. A redirect to localhost, 127.0.0.1 or
 * [::1] is an app on this device; `localhost.evil.com` is a host like any other.
 * Returns null when the redirect is not a URL, so the caller refuses to show it.
 */
export function consentRequesterHosts(
  input: Readonly<{
    clientKind: "cimd" | "dynamic";
    cimdClientId: string | null;
    redirectUri: string;
  }>,
): ConsentRequesterHosts | null {
  const redirectHost = hostnameOf(input.redirectUri);
  if (redirectHost === null) return null;
  const identifiedByHost =
    input.clientKind === "cimd" && input.cimdClientId !== null
      ? hostnameOf(input.cimdClientId)
      : null;
  if (input.clientKind === "cimd" && identifiedByHost === null) return null;
  return {
    identifiedByHost,
    returnsTo: loopbackHostnames.includes(redirectHost)
      ? { kind: "this_device" }
      : { kind: "host", host: redirectHost },
  };
}
