import type { CampaignVariableValues } from "@provena/application";
export {
  resolveCampaignText,
  resolveCampaignBodyModel,
} from "@provena/application";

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

export type CampaignPreviewVariableValues = CampaignVariableValues;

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
