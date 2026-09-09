import { parseFragment, type DefaultTreeAdapterMap } from "parse5";

type HtmlNode = DefaultTreeAdapterMap["node"];
type HtmlElement = DefaultTreeAdapterMap["element"];

const omitted = new Set(["head", "script", "style", "template", "title"]);
const blocks = new Set([
  "address",
  "article",
  "blockquote",
  "br",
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
  "li",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "td",
  "th",
  "tr",
  "ul",
]);
const maximumBodyLength = 32_768;

function children(node: HtmlNode): readonly HtmlNode[] {
  return "childNodes" in node ? node.childNodes : [];
}

function collect(node: HtmlNode, output: string[]): void {
  if ("value" in node && node.nodeName === "#text") {
    output.push(node.value);
    return;
  }
  if ("tagName" in node) {
    const element = node as HtmlElement;
    if (omitted.has(element.tagName)) return;
    if (blocks.has(element.tagName)) output.push("\n");
    for (const child of children(element)) collect(child, output);
    if (blocks.has(element.tagName)) output.push("\n");
    return;
  }
  for (const child of children(node)) collect(child, output);
}

function canonicalText(value: string): string {
  return value
    .replace(/\r\n?/gu, "\n")
    .replace(/[\t\f\v ]+/gu, " ")
    .replace(/ *\n */gu, "\n")
    .replace(/\n{2,}/gu, "\n")
    .trim()
    .slice(0, maximumBodyLength);
}

export type NormalizedReplyContent = Readonly<{
  bodyText: string;
  contentUnavailable: boolean;
}>;

/** Converts bounded provider HTML to inert text; no markup reaches storage. */
export function normalizeReplyContent(
  replyText: string | null,
  replyHtml: string | null,
): NormalizedReplyContent {
  const text = canonicalText(replyText ?? "");
  if (text !== "")
    return Object.freeze({ bodyText: text, contentUnavailable: false });

  if (replyHtml !== null && replyHtml.trim() !== "") {
    const output: string[] = [];
    collect(parseFragment(replyHtml), output);
    const fromHtml = canonicalText(output.join(""));
    if (fromHtml !== "") {
      return Object.freeze({ bodyText: fromHtml, contentUnavailable: false });
    }
  }
  return Object.freeze({ bodyText: "", contentUnavailable: true });
}
