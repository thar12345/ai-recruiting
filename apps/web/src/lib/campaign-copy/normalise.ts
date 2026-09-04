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
function toSourceNodes(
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
