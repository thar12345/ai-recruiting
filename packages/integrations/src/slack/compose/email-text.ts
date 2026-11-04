import { splitTriageQuotedText } from "@provena/domain";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

type HtmlNode = DefaultTreeAdapterMap["node"];
// A literal email address, comparison, or Slack mention is not HTML.
const htmlTag =
  /<\/?(?:html|head|body|p|div|br|a|ul|ol|li|blockquote|table|tr|td|th|span|strong|b|em|i|script|style|template|title|img|address|article|footer|h[1-6]|header|hr|main|pre|section)(?=[\s/>])[^>]*>/iu;
const omitted = new Set(["head", "script", "style", "template", "title"]);
const blocks = new Set([
  "address",
  "article",
  "div",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "tr",
  "ul",
]);

function renderHtml(node: HtmlNode): string {
  if (node.nodeName === "#text" && "value" in node)
    return node.value.replace(/[\t\r\n ]+/gu, " ");
  if (!("childNodes" in node)) return "";
  if ("tagName" in node && omitted.has(node.tagName)) return "";
  const text = node.childNodes.map(renderHtml).join("");
  if (!("tagName" in node)) return text;
  if (node.tagName === "br") return "\n";
  if (node.tagName === "li") return `\n• ${text.trim()}\n`;
  if (node.tagName === "blockquote")
    return `\n\n${text
      .trim()
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n")}\n\n`;
  if (node.tagName === "a") {
    const href = node.attrs.find(
      (attribute) => attribute.name === "href",
    )?.value;
    if (
      href !== undefined &&
      /^https?:\/\/[^\s<>]+$/iu.test(href) &&
      href !== text.trim()
    )
      return `${text} (${href})`;
  }
  return blocks.has(node.tagName) ? `\n\n${text}\n\n` : text;
}

/** Stored attribution evidence stays byte-for-byte intact; only Slack's display is normalized. */
export function slackEmailText(body: string): string {
  const html = htmlTag.test(body);
  const text = html
    ? renderHtml(parseFragment(body))
        .replace(/[ \t]*\n[ \t]*/gu, "\n")
        .replace(/\n{3,}/gu, "\n\n")
        .trim()
    : body;
  const { visible } = splitTriageQuotedText(text);
  return visible.trim().length === 0
    ? "Email content is unavailable."
    : visible;
}

type Output = string[];
// Mail clients draw one line per `div` and margins around paragraphs and
// lists, so `div` breaks a line while these leave a blank line.
const mailParagraphs = new Set([
  "address",
  "article",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);
const mailLines = new Set(["div", "tr"]);

// Output is kept as parts and only its last characters are inspected, so a
// body with many lines renders in linear time.
function ending(out: Output, count: number): string {
  let tail = "";
  for (let index = out.length - 1; index >= 0 && tail.length < count; index--)
    tail = out[index]!.slice(tail.length - count) + tail;
  return tail;
}

function trimTrailingSpaces(out: Output) {
  while (out.length > 0 && out[out.length - 1]!.endsWith(" ")) {
    const kept = out[out.length - 1]!.replace(/ +$/u, "");
    if (kept === "") out.pop();
    else {
      out[out.length - 1] = kept;
      return;
    }
  }
}

function write(out: Output, text: string) {
  // Collapsed whitespace never starts a line or doubles a space.
  const skip = text.startsWith(" ") && /^$|[\n ]$/u.test(ending(out, 1));
  const value = skip ? text.slice(1) : text;
  if (value !== "") out.push(value);
}

function lineBreak(out: Output) {
  trimTrailingSpaces(out);
  if (out.length > 0 && ending(out, 1) !== "\n") out.push("\n");
}

function paragraphBreak(out: Output) {
  lineBreak(out);
  if (out.length > 0 && ending(out, 2) !== "\n\n") out.push("\n");
}

function mailChildren(node: HtmlNode): string {
  const out: Output = [];
  if ("childNodes" in node)
    for (const child of node.childNodes) renderMailHtml(child, out);
  return out.join("");
}

function renderMailHtml(node: HtmlNode, out: Output) {
  if (node.nodeName === "#text" && "value" in node) {
    write(out, node.value.replace(/[\t\r\n ]+/gu, " "));
    return;
  }
  if (!("childNodes" in node)) return;
  if (!("tagName" in node)) {
    for (const child of node.childNodes) renderMailHtml(child, out);
    return;
  }
  const tag = node.tagName;
  if (omitted.has(tag)) return;
  if (tag === "br") {
    trimTrailingSpaces(out);
    out.push("\n");
    return;
  }
  if (tag === "li") {
    lineBreak(out);
    write(out, `• ${mailChildren(node).trim()}`);
    lineBreak(out);
    return;
  }
  if (tag === "blockquote") {
    paragraphBreak(out);
    write(
      out,
      mailChildren(node)
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
    paragraphBreak(out);
    return;
  }
  if (tag === "a") {
    // Rendered in place, so the link's own leading space collapses against
    // the text before it exactly as any other inline element's would.
    const start = out.length;
    for (const child of node.childNodes) renderMailHtml(child, out);
    const raw = out.splice(Math.min(start, out.length)).join("");
    const text = raw.trim();
    const href = node.attrs.find(
      (attribute) => attribute.name === "href",
    )?.value;
    const shown =
      href !== undefined &&
      /^https?:\/\/[^\s<>]+$/iu.test(href) &&
      href !== text
        ? `${text} (${href})`
        : text;
    write(
      out,
      `${/^\s/u.test(raw) ? " " : ""}${shown}${/\s$/u.test(raw) ? " " : ""}`,
    );
    return;
  }
  if ((tag === "td" || tag === "th") && !/^$|\s$/u.test(ending(out, 1)))
    out.push(" ");
  const block = mailParagraphs.has(tag)
    ? paragraphBreak
    : mailLines.has(tag)
      ? lineBreak
      : undefined;
  block?.(out);
  for (const child of node.childNodes) renderMailHtml(child, out);
  block?.(out);
}

/**
 * Version 4 lays provider HTML out as a mail client draws it: `div` and `tr`
 * break a line, paragraphs, lists, headings and quotes leave one blank line,
 * and whitespace-only lines collapse. Version 3 keeps `slackEmailText`, so a
 * delivery frozen with it renders the same chunks on every runtime.
 */
export function slackMailClientEmailText(body: string): string {
  const html = htmlTag.test(body);
  const text = html
    ? mailChildren(parseFragment(body))
        .trim()
        .replace(/[^\S\n]*\n[^\S\n]*/gu, "\n")
        .replace(/\n{3,}/gu, "\n\n")
        .trim()
    : body;
  const { visible } = splitTriageQuotedText(text);
  return visible.trim().length === 0
    ? "Email content is unavailable."
    : visible;
}
