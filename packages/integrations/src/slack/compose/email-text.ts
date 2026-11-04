import { splitTriageQuotedText } from "@provena/domain";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

type HtmlNode = DefaultTreeAdapterMap["node"];
type Output = { text: string };
const omitted = new Set(["head", "script", "style", "template", "title"]);
// Mail clients draw one line per `div` and margins around paragraphs and
// lists, so `div` breaks a line while these leave a blank line.
const paragraphs = new Set([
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
const lines = new Set(["div", "tr"]);

function append(out: Output, text: string) {
  // Collapsed whitespace never starts a line or doubles a space.
  out.text +=
    text.startsWith(" ") && (out.text === "" || /[\n ]$/u.test(out.text))
      ? text.slice(1)
      : text;
}

function breakLine(out: Output) {
  out.text = out.text.replace(/ +$/u, "");
  if (out.text !== "" && !out.text.endsWith("\n")) out.text += "\n";
}

function breakParagraph(out: Output) {
  breakLine(out);
  if (out.text !== "" && !out.text.endsWith("\n\n")) out.text += "\n";
}

function renderChildren(node: HtmlNode): string {
  const out = { text: "" };
  if ("childNodes" in node)
    for (const child of node.childNodes) renderHtml(child, out);
  return out.text.trim();
}

function renderHtml(node: HtmlNode, out: Output) {
  if (node.nodeName === "#text" && "value" in node) {
    append(out, node.value.replace(/[\t\r\n ]+/gu, " "));
    return;
  }
  if (!("childNodes" in node)) return;
  if (!("tagName" in node)) {
    for (const child of node.childNodes) renderHtml(child, out);
    return;
  }
  const tag = node.tagName;
  if (omitted.has(tag)) return;
  if (tag === "br") {
    out.text = out.text.replace(/ +$/u, "") + "\n";
    return;
  }
  if (tag === "li") {
    breakLine(out);
    append(out, `• ${renderChildren(node)}`);
    breakLine(out);
    return;
  }
  if (tag === "blockquote") {
    breakParagraph(out);
    append(
      out,
      renderChildren(node)
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n"),
    );
    breakParagraph(out);
    return;
  }
  if (tag === "a") {
    const text = renderChildren(node);
    const href = node.attrs.find(
      (attribute) => attribute.name === "href",
    )?.value;
    append(
      out,
      href !== undefined &&
        /^https?:\/\/[^\s<>]+$/iu.test(href) &&
        href !== text
        ? `${text} (${href})`
        : text,
    );
    return;
  }
  if ((tag === "td" || tag === "th") && !/(^|\s)$/u.test(out.text))
    out.text += " ";
  const block = paragraphs.has(tag)
    ? breakParagraph
    : lines.has(tag)
      ? breakLine
      : undefined;
  block?.(out);
  for (const child of node.childNodes) renderHtml(child, out);
  block?.(out);
}

/** Stored attribution evidence stays byte-for-byte intact; only Slack's display is normalized. */
export function slackEmailText(body: string): string {
  // A literal email address, comparison, or Slack mention is not HTML.
  const html =
    /<\/?(?:html|head|body|p|div|br|a|ul|ol|li|blockquote|table|tr|td|th|span|strong|b|em|i|script|style|template|title|img|address|article|footer|h[1-6]|header|hr|main|pre|section)(?=[\s/>])[^>]*>/iu.test(
      body,
    );
  const text = html
    ? renderChildren(parseFragment(body))
        .replace(/[^\S\n]*\n[^\S\n]*/gu, "\n")
        .replace(/\n{3,}/gu, "\n\n")
        .trim()
    : body;
  const { visible } = splitTriageQuotedText(text);
  return visible.trim().length === 0
    ? "Email content is unavailable."
    : visible;
}
