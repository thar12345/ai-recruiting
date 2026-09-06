/**
 * What a campaign body may contain.
 *
 * One definition, so the editor, the server-side sanitiser, the save command,
 * the preview and the drafting agent's output validator cannot disagree about
 * it. Everything here is data or a pure predicate; nothing parses HTML, because
 * this package takes no dependency and the two parse trees live one layer out.
 */

import type { CampaignCopyRefusal } from "./refusals.ts";

/**
 * The five tags a body may keep. Everything else is stripped, content kept.
 *
 * `strong`/`b` and `em`/`i` were dropped on 2026-09-04: the reference copy uses
 * neither, and bold in a four-line personal note reads as marketing — the same
 * tell the whole approach exists to avoid. Restoring a tag later is this line
 * plus its conformance cases.
 */
export const allowedCampaignTagNames = Object.freeze([
  "a",
  "br",
  "li",
  "p",
  "ul",
] as const);

export type AllowedCampaignTagName = (typeof allowedCampaignTagNames)[number];

/**
 * Elements the HTML parser fills with raw text rather than markup. Their
 * contents are code or markup-as-text, so keeping the content the way a
 * stripped `<div>` keeps its content would paste a script body into an email.
 * They are removed whole. This is the one exception to strip-tag-keep-content,
 * and it is a property of the parsing algorithm rather than a taste decision,
 * which is why both engines agree on it without being told to.
 */
const rawTextTagNames: ReadonlySet<string> = new Set([
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "plaintext",
  "script",
  "style",
  "xmp",
]);

export function isRawTextCampaignTag(tagName: string): boolean {
  return rawTextTagNames.has(tagName);
}

/** `https:` and `mailto:`. Every other scheme is refused, naming the link. */
export const allowedCampaignLinkSchemes = Object.freeze([
  "https:",
  "mailto:",
] as const);

/**
 * The closed registry. Closed is the point: an unregistered variable either
 * ships literally to a candidate or silently blanks, and save is the only
 * moment anyone can fix either.
 */
export const campaignVariableRegistry = Object.freeze([
  Object.freeze({ name: "{first_name}", source: "candidate" }),
  Object.freeze({ name: "{sender_first_name}", source: "sending_mailbox" }),
  Object.freeze({ name: "{sender_title}", source: "sending_mailbox" }),
  Object.freeze({ name: "{role_title}", source: "role" }),
  Object.freeze({ name: "{company_name}", source: "company" }),
] as const);

export type CampaignVariable = (typeof campaignVariableRegistry)[number];
export type CampaignVariableName = CampaignVariable["name"];
export type CampaignVariableSource = CampaignVariable["source"];

export const campaignVariableNames: readonly CampaignVariableName[] =
  Object.freeze(campaignVariableRegistry.map((variable) => variable.name));

/** The bound `screens.md` states on the canonical stored HTML of one body. */
export const campaignBodyMaximumCharacters = 10_000;

/**
 * A byte limit alone does not bound a parser's work for deeply nested markup.
 * Every tokenizer transition into markup begins with `<`, so counting that code
 * unit bounds structure without interpreting the markup. Carried over from the
 * JD extractor, which learned it the same way.
 */
export const campaignBodyMaximumMarkupTokens = 2_048;

export const campaignSubjectMaximumCharacters = 200;

/**
 * Greedy on purpose: any `{…}` token counts, not only ones that look like a
 * variable, because `{compnay_name}` is exactly the mistake this catches. A
 * literal `{` is not supported, so nothing legitimate is caught by accident.
 */
const variableToken = /\{[^{}]*\}/gu;

const registeredNames: ReadonlySet<string> = new Set(campaignVariableNames);

export function isRegisteredCampaignVariable(
  token: string,
): token is CampaignVariableName {
  return registeredNames.has(token);
}

/** Every `{…}` token in one run of text, in order, repeats included. */
export function matchCampaignVariableTokens(text: string): readonly string[] {
  return Object.freeze(
    Array.from(text.matchAll(variableToken), (match) => match[0]),
  );
}

/**
 * The unregistered tokens in one run of text, in first-appearance order and
 * without repeats, so a token typed three times is named once.
 */
export function findUnregisteredCampaignVariables(
  text: string,
): readonly string[] {
  const found: string[] = [];
  for (const token of matchCampaignVariableTokens(text)) {
    if (isRegisteredCampaignVariable(token) || found.includes(token)) continue;
    found.push(token);
  }
  return Object.freeze(found);
}

export type CampaignLinkResult =
  | Readonly<{ href: string; ok: true }>
  | Readonly<{ ok: false; refusal: CampaignCopyRefusal }>;

/**
 * Validate one `href` and return the form that is stored.
 *
 * The stored value is the authored URL with surrounding whitespace removed,
 * not the URL parser's serialisation of it. Both engines parse a URL to decide
 * whether it is allowed, but only one of them writes the answer down, and a
 * stored value that depended on which URL implementation ran would make "the
 * stored value is canonical" false the first time the two disagreed.
 *
 * A variable is checked before the scheme is, because `{company_name}.com` is
 * neither a valid URL nor a scheme problem, and naming it as a broken link
 * would send the CPL after the wrong fault.
 */
export function validateCampaignLinkHref(href: string): CampaignLinkResult {
  const trimmed = href.trim();
  if (/[{}]/u.test(trimmed)) {
    return Object.freeze({
      ok: false,
      refusal: Object.freeze({
        code: "link_contains_variable" as const,
        href: trimmed,
      }),
    });
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return Object.freeze({
      ok: false,
      refusal: Object.freeze({
        code: "link_malformed" as const,
        href: trimmed,
      }),
    });
  }

  const scheme: string = parsed.protocol;
  if (!allowedCampaignLinkSchemes.some((allowed) => allowed === scheme)) {
    return Object.freeze({
      ok: false,
      refusal: Object.freeze({
        code: "link_scheme_refused" as const,
        href: trimmed,
      }),
    });
  }

  return Object.freeze({ href: trimmed, ok: true });
}

/**
 * A hostname, as `app.companies.primary_domain` holds one. Labels of letters,
 * digits and inner hyphens, at least two of them, and no port, path or scheme;
 * the same shape Create Role validates a typed domain against, so the two
 * cannot disagree about what counts as a Company's domain.
 */
const hostnamePattern =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/u;

/** DNS's own ceiling, which the stored column is already checked against. */
const hostnameMaximumCharacters = 253;

/**
 * The `href` a one-click insert of a Company's domain writes, or null when the
 * stored value is not a domain. `screens.md` SC9.
 *
 * The domain is stored bare, so the toolbar has to add the scheme. It is added
 * only after the hostname is recognised, because adding it first would compose
 * a URL that parses and means something else: `https://https://warp.dev` is a
 * valid URL whose host is `https`, and the link policy would accept it. The
 * composed address then goes through `validateCampaignLinkHref` anyway, so the
 * one function that decides what a body may link to is the one that decides
 * what this may insert.
 *
 * Null means there is nothing to insert, and the control is hidden rather than
 * inserting an empty link.
 */
export function campaignLinkHrefForDomain(domain: string): string | null {
  const hostname = domain.trim().toLowerCase();
  if (
    hostname.length > hostnameMaximumCharacters ||
    !hostnamePattern.test(hostname)
  ) {
    return null;
  }
  const result = validateCampaignLinkHref(`https://${hostname}`);
  return result.ok ? result.href : null;
}
