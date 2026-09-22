import "server-only";

import type { TriageThreadMessage } from "@provena/application";
import type { CampaignBodyInline } from "@provena/domain";
import { campaignBodySanitizer } from "@provena/integrations/campaign-copy/ingress";

import type {
  TriageMessageBodies,
  TriageMessageBodyView,
} from "./message-body-view";

function inlineText(nodes: readonly CampaignBodyInline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text") return node.text;
      if (node.kind === "break") return "\n";
      return inlineText(node.children);
    })
    .join("");
}

/** Only stored sequence HTML enters the parser. Inbound and member reply bodies
 * are plain text and retain their literal characters and quoted-tail behavior. */
export function toTriageMessageBodies(
  messages: readonly TriageThreadMessage[],
): TriageMessageBodies {
  const result: Record<string, TriageMessageBodyView> = {};
  for (const message of messages) {
    if (
      !message.contentAvailable ||
      message.body === null ||
      message.direction !== "outbound" ||
      message.senderKind !== "mailbox" ||
      message.isReply ||
      !message.body.trimStart().startsWith("<")
    )
      continue;
    const sanitized = campaignBodySanitizer.sanitizeBody(message.body);
    // A refused historical body remains escaped text, never injected markup.
    if (!sanitized.ok) continue;
    const text = sanitized.model
      .map((block) =>
        block.kind === "paragraph"
          ? inlineText(block.children)
          : block.items.map((item) => inlineText(item.children)).join("\n"),
      )
      .join("\n\n");
    result[message.messageId] = Object.freeze({ model: sanitized.model, text });
  }
  return Object.freeze(result);
}
