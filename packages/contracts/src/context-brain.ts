import { textContainsContactDetails } from "@provena/domain";

import { textMentionsProtectedAttribute } from "./sourcing-checklist.ts";

/** Why the text of a Brain item is refused, whatever evidence it cites. */
export type ContextBrainItemTextRefusal = "age_or_gender" | "contact_details";

/**
 * The refused-content rule for Brain item text, the same two checks the Company
 * Brain and the personas already apply: a mention of age or gender, and an email
 * address, a phone number or a link to a personal profile. Age and gender are
 * checked first. It lives here because the age and gender check does.
 */
export function contextBrainItemTextRefusal(
  text: string,
): ContextBrainItemTextRefusal | null {
  if (textMentionsProtectedAttribute(text)) return "age_or_gender";
  if (textContainsContactDetails(text)) return "contact_details";
  return null;
}
