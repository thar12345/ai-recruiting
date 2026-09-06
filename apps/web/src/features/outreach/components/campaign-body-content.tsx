import type { ReactNode } from "react";

import type {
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

/** The typographic frame both readers share, so stored copy reads alike. */
export const campaignBodyClassName =
  "[&_a]:underline [&_li]:ml-4 [&_p]:my-1 [&_ul]:my-1 [&_ul]:list-disc";
