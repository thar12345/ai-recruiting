import { parse, parseFragment, type DefaultTreeAdapterMap } from "parse5";

import type { JobDescriptionSourceKind } from "@provena/application";

import {
  JD_MAX_HTML_MARKUP_TOKENS,
  JD_MAX_OUTPUT_CHARACTERS,
} from "./constants.ts";
import { SafeJdExtractionFailure } from "./internal-types.ts";

type HtmlNode = DefaultTreeAdapterMap["node"];
type HtmlElement = DefaultTreeAdapterMap["element"];

const OMITTED_ELEMENTS = new Set([
  "aside",
  "audio",
  "button",
  "canvas",
  "datalist",
  "dialog",
  "embed",
  "footer",
  "form",
  "header",
  "iframe",
  "input",
  "label",
  "link",
  "menu",
  "meta",
  "nav",
  "noscript",
  "object",
  "option",
  "picture",
  "script",
  "select",
  "source",
  "style",
  "svg",
  "template",
  "textarea",
  "track",
  "video",
]);

const OMITTED_ROLES = new Set([
  "alertdialog",
  "banner",
  "complementary",
  "contentinfo",
  "dialog",
  "form",
  "navigation",
  "search",
]);

const BLOCK_ELEMENTS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "dd",
  "div",
  "dl",
  "dt",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "ul",
]);

function isElement(node: HtmlNode): node is HtmlElement {
  return "tagName" in node;
}

function childNodes(node: HtmlNode): readonly HtmlNode[] {
  return "childNodes" in node ? node.childNodes : [];
}

function attribute(element: HtmlElement, name: string): string | undefined {
  return element.attrs.find((item) => item.name === name)?.value;
}

function isHidden(element: HtmlElement): boolean {
  if (
    attribute(element, "hidden") !== undefined ||
    attribute(element, "inert") !== undefined ||
    attribute(element, "aria-hidden")?.toLowerCase() === "true" ||
    (element.tagName === "dialog" &&
      attribute(element, "open") === undefined) ||
    (element.tagName === "input" &&
      attribute(element, "type")?.toLowerCase() === "hidden")
  ) {
    return true;
  }

  const style = attribute(element, "style")?.toLowerCase();
  const className = attribute(element, "class")?.toLowerCase();
  return (
    (className !== undefined &&
      /(?:^|\s)(?:d-none|hidden|invisible|sr-only|visually-hidden)(?:\s|$)/u.test(
        className,
      )) ||
    (style !== undefined &&
      /(?:^|;)\s*(?:content-visibility\s*:\s*hidden|display\s*:\s*none|font-size\s*:\s*0(?:[a-z%]+)?|opacity\s*:\s*0(?:[.]0+)?|visibility\s*:\s*(?:collapse|hidden))(?:\s*!important)?\s*(?:;|$)/u.test(
        style,
      ))
  );
}

function isNonContentChrome(element: HtmlElement): boolean {
  const role = attribute(element, "role")?.trim().toLowerCase();
  return role !== undefined && OMITTED_ROLES.has(role);
}

function collectVisibleText(node: HtmlNode, output: string[]): void {
  if (node.nodeName === "#text" && "value" in node) {
    output.push(node.value);
    return;
  }

  if (isElement(node)) {
    if (
      OMITTED_ELEMENTS.has(node.tagName) ||
      isHidden(node) ||
      isNonContentChrome(node)
    ) {
      return;
    }
    if (node.tagName === "details" && attribute(node, "open") === undefined) {
      const summary = childNodes(node).find(
        (child): child is HtmlElement =>
          isElement(child) && child.tagName === "summary",
      );
      if (summary !== undefined) collectVisibleText(summary, output);
      return;
    }
    if (BLOCK_ELEMENTS.has(node.tagName)) output.push("\n");
  }

  for (const child of childNodes(node)) collectVisibleText(child, output);

  if (isElement(node) && BLOCK_ELEMENTS.has(node.tagName)) output.push("\n");
}

function findFirstElement(
  node: HtmlNode,
  tagName: string,
): HtmlElement | undefined {
  if (isElement(node) && node.tagName === tagName) return node;

  for (const child of childNodes(node)) {
    const match = findFirstElement(child, tagName);
    if (match !== undefined) return match;
  }

  return undefined;
}

function findElements(
  node: HtmlNode,
  predicate: (element: HtmlElement) => boolean,
  output: HtmlElement[] = [],
): HtmlElement[] {
  if (isElement(node) && predicate(node)) output.push(node);
  for (const child of childNodes(node)) findElements(child, predicate, output);
  return output;
}

function rawText(node: HtmlNode): string {
  const output: string[] = [];
  const visit = (current: HtmlNode): void => {
    if (current.nodeName === "#text" && "value" in current) {
      output.push(current.value);
    }
    for (const child of childNodes(current)) visit(child);
  };
  visit(node);
  return output.join("");
}

function hasJobPostingType(value: Readonly<Record<string, unknown>>): boolean {
  const rawType = value["@type"];
  if (typeof rawType === "string") return rawType === "JobPosting";
  return (
    Array.isArray(rawType) && rawType.some((item) => item === "JobPosting")
  );
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function findJobPostingDescription(
  value: unknown,
  depth = 0,
): string | undefined {
  if (depth > 20) return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const description = findJobPostingDescription(item, depth + 1);
      if (description !== undefined) return description;
    }
    return undefined;
  }
  if (!isRecord(value)) return undefined;

  if (hasJobPostingType(value) && typeof value.description === "string") {
    return value.description;
  }

  for (const nested of Object.values(value)) {
    const description = findJobPostingDescription(nested, depth + 1);
    if (description !== undefined) return description;
  }
  return undefined;
}

export function normalizeExtractedText(input: string): string {
  return input
    .normalize("NFKC")
    .replace(/\r\n?/gu, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu, "")
    .replace(/[\t\f\v\u00a0 ]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{3,}/gu, "\n\n")
    .trim();
}

function enforceOutput(text: string): string {
  if (text.length === 0) throw new SafeJdExtractionFailure("empty");
  if (Array.from(text).length > JD_MAX_OUTPUT_CHARACTERS) {
    throw new SafeJdExtractionFailure("too_large");
  }
  return text;
}

function enforceHtmlStructuralComplexity(html: string): void {
  let markupTokens = 0;

  for (let index = 0; index < html.length; index += 1) {
    if (html.charCodeAt(index) !== 0x3c) continue;
    markupTokens += 1;
    if (markupTokens > JD_MAX_HTML_MARKUP_TOKENS) {
      throw new SafeJdExtractionFailure("too_large");
    }
  }
}

function visibleText(node: HtmlNode): string {
  const output: string[] = [];
  collectVisibleText(node, output);
  return normalizeExtractedText(output.join(""));
}

function hasLoginPhrase(text: string): boolean {
  return /\b(?:log[ -]?in|sign[ -]?in)\b/iu.test(text);
}

export function looksLikeGoogleLoginResponse(body: string): boolean {
  const normalized = body.toLowerCase();
  return (
    normalized.includes("accounts.google.com") ||
    normalized.includes("servicelogin") ||
    /\bid\s*=\s*(?:"identifierid"|'identifierid'|identifierid)(?:\s|\/?>|$)/u.test(
      normalized,
    ) ||
    (/\btype\s*=\s*(?:"password"|'password'|password)(?:\s|\/?>|$)/u.test(
      normalized,
    ) &&
      hasLoginPhrase(normalized))
  );
}

function looksLikeStructuredLoginPage(root: HtmlElement): boolean {
  const raw = normalizeExtractedText(rawText(root));
  const text = visibleText(root);
  const passwordControlCount = findElements(
    root,
    (element) =>
      element.tagName === "input" &&
      attribute(element, "type")?.trim().toLowerCase() === "password",
  ).length;
  if (passwordControlCount > 0 && (hasLoginPhrase(raw) || text.length === 0)) {
    return true;
  }
  if (!hasLoginPhrase(raw)) return false;

  const hasForm = findElements(
    root,
    (element) => element.tagName === "form",
  ).length;
  return (
    (hasForm > 0 && /^(?:|continue|welcome back)[.!…]*$/iu.test(text)) ||
    /^(?:(?:please|you must) )?(?:log[ -]?in|sign[ -]?in)(?: (?:to )?(?:continue|view (?:this )?(?:job|page|role)|your account))?[.!…]*$/iu.test(
      text,
    )
  );
}

function looksLikeJavaScriptShell(document: HtmlNode, text: string): boolean {
  if (
    findElements(document, (element) => element.tagName === "script").length ===
    0
  ) {
    return false;
  }

  return /^(?:(?:please |you need to )?enable javascript(?: to .*)?|javascript (?:is )?required(?: to .*)?|loading[.!…]*)$/iu.test(
    text,
  );
}

export function extractPlainText(text: string): Readonly<{
  sourceKind: JobDescriptionSourceKind;
  text: string;
}> {
  return Object.freeze({
    sourceKind: "plain_text",
    text: enforceOutput(normalizeExtractedText(text)),
  });
}

export function extractHtml(html: string): Readonly<{
  sourceKind: JobDescriptionSourceKind;
  text: string;
}> {
  // A byte limit alone does not bound parse5's work for deeply nested markup.
  // Every tokenizer transition into markup begins with this code unit, so this
  // conservative linear preflight bounds parser structure without interpreting
  // provider-controlled HTML.
  enforceHtmlStructuralComplexity(html);
  const document = parse(html);
  const root =
    findFirstElement(document, "main") ??
    findFirstElement(document, "article") ??
    findFirstElement(document, "body");
  if (root !== undefined && looksLikeStructuredLoginPage(root)) {
    throw new SafeJdExtractionFailure("login_required");
  }
  const jsonLdScripts = findElements(
    document,
    (element) =>
      element.tagName === "script" &&
      attribute(element, "type")?.toLowerCase() === "application/ld+json",
  );
  let malformedJsonLd = false;

  for (const script of jsonLdScripts) {
    try {
      const parsedJsonLd: unknown = JSON.parse(rawText(script));
      const description = findJobPostingDescription(parsedJsonLd);
      if (description !== undefined) {
        enforceHtmlStructuralComplexity(description);
        const fragment = parseFragment(description);
        return Object.freeze({
          sourceKind: "jobposting_jsonld",
          text: enforceOutput(visibleText(fragment)),
        });
      }
    } catch (error) {
      if (error instanceof SafeJdExtractionFailure) throw error;
      malformedJsonLd = true;
    }
  }

  const text = root === undefined ? "" : visibleText(root);
  if (text.length === 0) {
    const hasExecutableShell =
      findElements(document, (element) => element.tagName === "script").length >
      0;
    if (malformedJsonLd || hasExecutableShell) {
      throw new SafeJdExtractionFailure("extraction_failed");
    }
    throw new SafeJdExtractionFailure("empty");
  }
  if (looksLikeJavaScriptShell(document, text)) {
    throw new SafeJdExtractionFailure("extraction_failed");
  }

  return Object.freeze({
    sourceKind: "visible_html",
    text: enforceOutput(text),
  });
}
