import { isIP } from "node:net";

import type { JobDescriptionSourceFamily } from "@provena/application";

import { JD_MAX_URL_CHARACTERS, JD_NOTION_API_PATH } from "./constants.ts";
import { SafeJdExtractionFailure } from "./internal-types.ts";

const GOOGLE_DOCUMENT_PATH =
  /^\/document\/d\/([A-Za-z0-9_-]+)\/(?:edit|view)\/?$/u;
const GOOGLE_EXPORT_PATH = /^\/document\/d\/([A-Za-z0-9_-]+)\/export$/u;
const NOTION_SITE_HOSTNAME =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.notion\.site$/u;
const NOTION_APP_HOSTNAMES = new Set(["notion.so", "www.notion.so"]);
const NOTION_APP_API_ORIGIN = "https://www.notion.so";
const NOTION_COMPACT_PAGE_ID = /^[0-9a-f]{32}$/iu;
const NOTION_PATH_PAGE_ID =
  /(?:^|-)([0-9a-f]{32}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/iu;
const CREDENTIAL_QUERY_NAMES = new Set([
  "accesskey",
  "accesskeyid",
  "accesstoken",
  "apikey",
  "assertion",
  "authorization",
  "authorizationcode",
  "auth",
  "authcode",
  "awsaccesskeyid",
  "bearer",
  "clientsecret",
  "code",
  "codeverifier",
  "cookie",
  "credential",
  "googleaccessid",
  "jwt",
  "key",
  "keypairid",
  "oauthcode",
  "oauthverifier",
  "passphrase",
  "password",
  "passwd",
  "phpsessid",
  "samlart",
  "samlresponse",
  "secret",
  "session",
  "sessionid",
  "sessionkey",
  "sharedaccesssignature",
  "sig",
  "signature",
  "ticket",
  "token",
]);

type PreparedHtmlJdSource = Readonly<{
  canonicalSourceUrl: string;
  requestUrl: URL;
  sourceFamily: Exclude<JobDescriptionSourceFamily, "notion">;
}>;

export type PreparedNotionJdSource = Readonly<{
  apiUrl: URL;
  canonicalSourceUrl: string;
  pageId: string;
  sourceFamily: "notion";
}>;

export type PreparedJdSource = PreparedHtmlJdSource | PreparedNotionJdSource;

function sourceFamilyForHostname(hostname: string): JobDescriptionSourceFamily {
  if (
    NOTION_SITE_HOSTNAME.test(hostname) ||
    NOTION_APP_HOSTNAMES.has(hostname)
  ) {
    return "notion";
  }
  if (hostname === "docs.google.com") return "google_docs";
  if (
    hostname === "boards.greenhouse.io" ||
    hostname === "job-boards.greenhouse.io"
  ) {
    return "greenhouse";
  }
  if (hostname === "jobs.lever.co") return "lever";
  if (hostname === "jobs.ashbyhq.com") return "ashby";
  return "generic";
}

function containsRejectedRawUrlCharacter(value: string): boolean {
  return /[\\\s\u0000-\u001f\u007f-\u009f]/u.test(value);
}

function isIpLiteral(hostname: string): boolean {
  const candidate =
    hostname.startsWith("[") && hostname.endsWith("]")
      ? hostname.slice(1, -1)
      : hostname;
  return isIP(candidate) !== 0;
}

function isCredentialParameterName(rawName: string): boolean {
  const name = rawName.toLowerCase().replace(/[^a-z0-9]/gu, "");
  return (
    CREDENTIAL_QUERY_NAMES.has(name) ||
    name.startsWith("xamz") ||
    name.startsWith("xgoog") ||
    name.endsWith("assertion") ||
    name.endsWith("credential") ||
    name.endsWith("jwt") ||
    name.endsWith("password") ||
    name.endsWith("passwd") ||
    name.endsWith("privatekey") ||
    name.endsWith("secret") ||
    name.endsWith("session") ||
    name.endsWith("sessionid") ||
    name.endsWith("signature") ||
    name.endsWith("ticket") ||
    name.endsWith("token")
  );
}

function hasCredentialParameter(parameters: URLSearchParams): boolean {
  return Array.from(parameters.keys()).some(isCredentialParameterName);
}

function hasCredentialUrlComponent(url: URL): boolean {
  const fragmentParameters = new URLSearchParams(url.hash.slice(1));
  return (
    hasCredentialParameter(url.searchParams) ||
    hasCredentialParameter(fragmentParameters)
  );
}

function parsePublicHttpsUrl(rawUrl: string): {
  sourceFamily: JobDescriptionSourceFamily;
  url: URL;
} {
  if (
    rawUrl.length === 0 ||
    rawUrl.length > JD_MAX_URL_CHARACTERS ||
    rawUrl.trim() !== rawUrl ||
    containsRejectedRawUrlCharacter(rawUrl) ||
    !/^https:\/\//iu.test(rawUrl)
  ) {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  if (
    url.protocol !== "https:" ||
    url.username.length > 0 ||
    url.password.length > 0 ||
    url.port.length > 0 ||
    url.href.length > JD_MAX_URL_CHARACTERS ||
    isIpLiteral(url.hostname) ||
    hasCredentialUrlComponent(url)
  ) {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  return { sourceFamily: sourceFamilyForHostname(url.hostname), url };
}

function dashedUuid(compact: string): string {
  const hex = compact.replaceAll("-", "").toLowerCase();
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function notionPageId(url: URL): string {
  const peeked = url.searchParams.get("p");
  if (peeked !== null && NOTION_COMPACT_PAGE_ID.test(peeked)) {
    return dashedUuid(peeked);
  }

  const lastSegment = url.pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .at(-1);
  const match =
    lastSegment === undefined ? null : NOTION_PATH_PAGE_ID.exec(lastSegment);
  const pageId = match?.[1];
  if (pageId === undefined) throw new SafeJdExtractionFailure("invalid_url");
  return dashedUuid(pageId);
}

function prepareNotionSource(url: URL): PreparedNotionJdSource {
  const pageId = notionPageId(url);
  const origin = NOTION_APP_HOSTNAMES.has(url.hostname)
    ? NOTION_APP_API_ORIGIN
    : url.origin;
  return Object.freeze({
    apiUrl: new URL(JD_NOTION_API_PATH, origin),
    canonicalSourceUrl: url.href,
    pageId,
    sourceFamily: "notion" as const,
  });
}

export function prepareInitialJdSource(rawUrl: string): PreparedJdSource {
  const { sourceFamily, url } = parsePublicHttpsUrl(rawUrl);

  if (sourceFamily === "notion") return prepareNotionSource(url);

  if (sourceFamily !== "google_docs") {
    const requestUrl = new URL(url);
    requestUrl.hash = "";
    return Object.freeze({
      canonicalSourceUrl: url.href,
      requestUrl,
      sourceFamily,
    });
  }

  const match = GOOGLE_DOCUMENT_PATH.exec(url.pathname);
  const documentId = match?.[1];
  if (documentId === undefined) {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  const canonicalSourceUrl = `https://docs.google.com/document/d/${documentId}/edit`;
  const requestUrl = new URL(
    `https://docs.google.com/document/d/${documentId}/export?format=txt`,
  );

  return Object.freeze({
    canonicalSourceUrl,
    requestUrl,
    sourceFamily,
  });
}

export function prepareRedirectUrl(
  location: string,
  currentUrl: URL,
  originalFamily: JobDescriptionSourceFamily,
): URL {
  if (
    location.length === 0 ||
    location.length > JD_MAX_URL_CHARACTERS ||
    location.trim() !== location ||
    containsRejectedRawUrlCharacter(location)
  ) {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  let redirectUrl: URL;
  try {
    redirectUrl = new URL(location, currentUrl);
  } catch {
    throw new SafeJdExtractionFailure("invalid_url");
  }

  if (
    originalFamily === "google_docs" &&
    redirectUrl.hostname === "accounts.google.com"
  ) {
    throw new SafeJdExtractionFailure("login_required");
  }

  const { sourceFamily, url } = parsePublicHttpsUrl(redirectUrl.href);
  if (sourceFamily === "google_docs") {
    const match = GOOGLE_EXPORT_PATH.exec(url.pathname);
    const documentId = match?.[1];
    if (
      documentId === undefined ||
      url.href !==
        `https://docs.google.com/document/d/${documentId}/export?format=txt`
    ) {
      throw new SafeJdExtractionFailure("invalid_url");
    }
  }

  url.hash = "";
  return url;
}
