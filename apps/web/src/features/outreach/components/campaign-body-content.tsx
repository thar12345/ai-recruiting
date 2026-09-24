import { createElement, type ReactNode } from "react";

import type {
  CampaignSourceNode,
  CampaignBodyBlock,
  CampaignBodyInline,
  CampaignBodyModel,
  CampaignBodyPhrase,
} from "@provena/domain";

/**
 * Stored campaign copy, as elements.
 *
 * Nothing here assigns markup: the document model crosses from the loader and
 * becomes React children, which is what lets this deployable keep the ban on a
 * runtime HTML parse. It is shared by the editor's contenteditable, which
 * renders it once and then hands the document to the browser, and by the
 * history, which renders a stored version nobody may type into.
 */

function renderPhrases(nodes: readonly CampaignBodyPhrase[]): ReactNode {
  return nodes.map((node, index) =>
    node.kind === "break" ? (
      <br key={index} />
    ) : (
      <span key={index}>{node.text}</span>
    ),
  );
}

function renderInline(nodes: readonly CampaignBodyInline[]): ReactNode {
  return nodes.map((node, index) => {
    if (node.kind === "break") return <br key={index} />;
    if (node.kind === "text") return <span key={index}>{node.text}</span>;
    return (
      <a key={index} href={node.href}>
        {renderPhrases(node.children)}
      </a>
    );
  });
}

function renderBlock(block: CampaignBodyBlock, index: number): ReactNode {
  return block.kind === "list" ? (
    <ul key={index}>
      {block.items.map((item, itemIndex) => (
        <li key={itemIndex}>{renderInline(item.children)}</li>
      ))}
    </ul>
  ) : (
    <p key={index}>{renderInline(block.children)}</p>
  );
}

/**
 * An empty body still renders one paragraph, because a browser told to edit an
 * empty element invents its own block and Chromium's is a `div`. Seeding a `p`
 * is what makes the blocks a CPL creates by pressing Enter paragraphs too, and
 * a read-only body renders the same way so the two cannot look different.
 */
export function campaignBodyContent(model: CampaignBodyModel): ReactNode {
  if (model.length === 0) {
    return (
      <p>
        <br />
      </p>
    );
  }
  return model.map(renderBlock);
}

/** Paragraphs retain a blank line of separation in every editor and reader. */
export const campaignBodyClassName =
  "[&_a]:underline [&_li]:ml-4 [&_p]:my-4 [&_ul]:my-4 [&_ul]:list-disc [&>:first-child]:mt-0 [&>:last-child]:mb-0";

/** Restore the editable shape without reactivating pasted attributes or parsing
 * markup. The original source remains the save payload until the body is edited;
 * the server still refuses invalid links and variables in that source. */
export function campaignDraftBodyContent(
  nodes: readonly CampaignSourceNode[],
): ReactNode {
  return nodes.map((node, index) => {
    if (node.kind === "text") return <span key={index}>{node.text}</span>;
    const children = campaignDraftBodyContent(node.children);
    if (node.tagName === "br") return <br key={index} />;
    if (node.tagName === "a") {
      const href = node.attributes.find(
        (attribute) => attribute.name === "href",
      )?.value;
      const safeHref =
        href !== undefined && /^(?:https:|mailto:)/iu.test(href)
          ? href
          : undefined;
      return (
        <a key={index} href={safeHref}>
          {children}
        </a>
      );
    }
    if (["p", "ul", "li", "div", "span"].includes(node.tagName))
      return createElement(node.tagName, { key: index }, children);
    return <span key={index}>{children}</span>;
  });
}
