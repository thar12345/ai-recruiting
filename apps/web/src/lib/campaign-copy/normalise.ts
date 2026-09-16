import {
  sanitizeCampaignBodyTree,
  type CampaignBodySanitizationResult,
  type CampaignSourceNode,
} from "@provena/domain";

/**
 * The browser half of the sanitiser.
 *
 * A preview has to render copy the CPL has not saved yet, so the editor's own
 * content is normalised here rather than round-tripped on every keystroke. The
 * policy is not reimplemented: `sanitizeCampaignBodyTree` decides what is kept,
 * stripped, refused and stored, and all that happens here is reading the
 * editor's document into the shape it takes. The server sanitiser reads the
 * same shape out of parse5, so the two cannot answer differently about the same
 * document.
 *
 * **This deliberately does not parse markup, and cannot.**
 * `apps/web/src/test/policies/colour-policy.ts` forbids `innerHTML`,
 * `insertAdjacentHTML` and `DOMParser.parseFromString` in every file under
 * `apps/web/src`, with no exemption. So the only HTML parser in the product is
 * parse5, behind `@provena/integrations/campaign-copy/ingress`, and pasted
 * markup — the one case that needs a parse — goes to the server rather than
 * being parsed twice. That trade is recorded in the CS2 report: one parser is
 * also one fewer thing that can drift.
 *
 * The server remains the authority in any case. What this returns is what the
 * preview shows, never what is written down.
 */

/**
 * Read a live DOM subtree — a contenteditable's children — into the neutral
 * tree. Reads only: `childNodes`, `attributes`, `localName`, `nodeValue`.
 * Comments and every other node kind have no counterpart in the neutral tree
 * and are dropped, which is the same omission the parse5 adapter makes.
 */
export function toSourceNodes(
  nodes: Iterable<ChildNode>,
): readonly CampaignSourceNode[] {
  const mapped: CampaignSourceNode[] = [];

  for (const node of nodes) {
    if (node.nodeType === Node.TEXT_NODE) {
      mapped.push(
        Object.freeze({ kind: "text" as const, text: node.nodeValue ?? "" }),
      );
      continue;
    }
    if (!(node instanceof Element)) continue;

    mapped.push(
      Object.freeze({
        attributes: Object.freeze(
          Array.from(node.attributes, (attribute) =>
            Object.freeze({ name: attribute.name, value: attribute.value }),
          ),
        ),
        children: toSourceNodes(node.childNodes),
        kind: "element" as const,
        // `localName`, not `tagName`, which an HTML document upper-cases.
        tagName: node.localName,
      }),
    );
  }

  return Object.freeze(mapped);
}

export function normalizeCampaignBody(
  editorContent: ParentNode,
): CampaignBodySanitizationResult {
  return sanitizeCampaignBodyTree(toSourceNodes(editorContent.childNodes));
}

/**
 * Void elements, which are written without a closing tag. Only `br` can reach
 * this from an editor's document, but a paste can leave any of them behind and
 * writing `<img></img>` would make the server's parser read the next sibling
 * as the image's child.
 */
const voidTagNames: ReadonlySet<string> = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

function escapeMarkupText(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function escapeMarkupAttribute(value: string): string {
  return escapeMarkupText(value).replaceAll('"', "&quot;");
}

function writeSourceNodes(
  nodes: readonly CampaignSourceNode[],
  into: string[],
): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      into.push(escapeMarkupText(node.text));
      continue;
    }

    const attributes = node.attributes
      .map(
        (attribute) =>
          ` ${attribute.name}="${escapeMarkupAttribute(attribute.value)}"`,
      )
      .join("");
    into.push(`<${node.tagName}${attributes}>`);
    if (voidTagNames.has(node.tagName)) continue;
    writeSourceNodes(node.children, into);
    into.push(`</${node.tagName}>`);
  }
}

/**
 * Write the editor's document back out as markup, for the server to parse.
 *
 * A save posts this rather than the canonical form, because a body the browser
 * refused has no canonical form and the refusal a CPL reads has to be the
 * server's. Round-tripping through markup is what lets one parser stay the
 * authority: what parse5 reads back is a document a browser had already parsed,
 * so the two never disagree about markup neither of them wrote.
 *
 * Only attribute values are escaped beyond the three characters text needs;
 * everything a policy would strip is left alone, because deciding that is the
 * sanitiser's job and this is the transport.
 */
export function serializeEditorMarkup(editorContent: ParentNode): string {
  const written: string[] = [];
  writeSourceNodes(toSourceNodes(editorContent.childNodes), written);
  return written.join("");
}
