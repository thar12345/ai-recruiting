import {
  isRegisteredCampaignVariable,
  type CampaignBodyInline,
  type CampaignBodyModel,
  type CampaignBodyPhrase,
  type CampaignVariableName,
} from "@provena/domain";

import type { OutreachInboxView } from "@/features/outreach/sending-view-model";

/**
 * What the preview substitutes, and who it sends as. `screens.md` SC13-SC16.
 *
 * Everything here is pure: no copy, no React, no DOM. The sample first name,
 * the placeholder sender's names and every label live in the catalogue and
 * arrive as already-resolved strings, so this module cannot phrase anything a
 * CPL reads and the substitution stays testable as data.
 */

export type CampaignPreviewSender = Readonly<{
  email: string;
  firstName: string;
  id: string;
  lastName: string;
  /** What the sender does, which the composed closing puts beside the Company. */
  title: string;
}>;

/**
 * The facts the preview resolves a body against that are not the sender's.
 * The senders are the Role's mailboxes in the order the sending half lists
 * them; an empty list is the warm-up case, where a placeholder stands in (F2).
 */
export type CampaignPreviewContext = Readonly<{
  companyName: string;
  roleTitle: string;
  senders: readonly CampaignPreviewSender[];
}>;

export type CampaignPreviewVariableValues = Readonly<
  Record<CampaignVariableName, string>
>;

/**
 * Greedy on purpose, and the same shape the policy matches with: any `{…}`
 * token is looked up, and one the registry does not hold is left as it was
 * written rather than blanked. Nothing stored can carry an unregistered token —
 * a save refuses it by name — so this only ever fires on copy the browser
 * sanitiser has just accepted.
 */
const variableToken = /\{[^{}]*\}/gu;

/**
 * One run of text with its variables substituted. Exported because the subject
 * is a plain string rather than a document and must resolve the same way the
 * body's text runs do, against the same registry.
 */
export function resolveCampaignText(
  text: string,
  values: CampaignPreviewVariableValues,
): string {
  return text.replaceAll(variableToken, (token) =>
    isRegisteredCampaignVariable(token) ? values[token] : token,
  );
}

function resolvePhrases(
  nodes: readonly CampaignBodyPhrase[],
  values: CampaignPreviewVariableValues,
): readonly CampaignBodyPhrase[] {
  return Object.freeze(
    nodes.map((node) =>
      node.kind === "break"
        ? node
        : Object.freeze({
            kind: "text" as const,
            text: resolveCampaignText(node.text, values),
          }),
    ),
  );
}

function resolveInlines(
  nodes: readonly CampaignBodyInline[],
  values: CampaignPreviewVariableValues,
): readonly CampaignBodyInline[] {
  return Object.freeze(
    nodes.map((node) => {
      if (node.kind === "break") return node;
      if (node.kind === "text") {
        return Object.freeze({
          kind: "text" as const,
          text: resolveCampaignText(node.text, values),
        });
      }
      // The address is left exactly as stored. A variable cannot be inside one
      // — the policy refuses `link_contains_variable` at save — so there is
      // nothing here to substitute and substituting anyway would be the one
      // way a preview could show a link the send path would not follow.
      return Object.freeze({
        children: resolvePhrases(node.children, values),
        href: node.href,
        kind: "link" as const,
      });
    }),
  );
}

/**
 * The body a candidate would read, as the same document model.
 *
 * Substitution happens on the model's text runs rather than on markup, which
 * is what lets a `{first_name}` inside link text resolve while the `href`
 * beside it cannot be touched.
 */
export function resolveCampaignBodyModel(
  model: CampaignBodyModel,
  values: CampaignPreviewVariableValues,
): CampaignBodyModel {
  return Object.freeze(
    model.map((block) =>
      block.kind === "list"
        ? Object.freeze({
            items: Object.freeze(
              block.items.map((item) =>
                Object.freeze({
                  children: resolveInlines(item.children, values),
                }),
              ),
            ),
            kind: "list" as const,
          })
        : Object.freeze({
            children: resolveInlines(block.children, values),
            kind: "paragraph" as const,
          }),
    ),
  );
}

/**
 * The Role's mailboxes as senders the preview can pick between.
 *
 * Every mailbox is offered, warming ones included: F2's whole point is that
 * copy is reviewable before anything can send, so filtering by sendability
 * would hide exactly the senders a CPL is reviewing for.
 */
export function toCampaignPreviewSenders(
  inboxes: readonly OutreachInboxView[],
): readonly CampaignPreviewSender[] {
  return Object.freeze(
    inboxes.map((inbox) =>
      Object.freeze({
        email: inbox.email,
        firstName: inbox.firstName,
        id: inbox.id,
        lastName: inbox.lastName,
        title: inbox.title,
      }),
    ),
  );
}
