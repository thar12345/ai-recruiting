import { splitTriageQuotedText } from "@provena/domain";
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

type HtmlNode = DefaultTreeAdapterMap["node"];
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
  // A literal email address, comparison, or Slack mention is not HTML.
  const html =
    /<\/?(?:html|head|body|p|div|br|a|ul|ol|li|blockquote|table|tr|td|th|span|strong|b|em|i|script|style|template|title|img|address|article|footer|h[1-6]|header|hr|main|pre|section)(?=[\s/>])[^>]*>/iu.test(
      body,
    );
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
