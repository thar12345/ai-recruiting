/**
 * The application's side of campaign-copy sanitisation.
 *
 * The policy is `@provena/domain`'s and the HTML parser is an adapter's; what
 * belongs here is the contract between them, so a command can sanitise a body
 * without knowing that parse5 exists.
 *
 * `sanitizeBody` is synchronous because it is a parse and a walk over a bounded
 * string with no I/O in it — a `Promise` here would be a promise about nothing.
 * It does not throw: a body that cannot be stored comes back as a refusal a
 * caller can name to the CPL who wrote it.
 */

import type {
  CampaignBodyModel,
  CampaignBodySanitizationResult,
  CampaignCopyRefusal,
} from "@provena/domain";

export type {
  CampaignBodyModel,
  CampaignBodySanitizationResult,
  CampaignCopyRefusal,
};

export interface CampaignBodySanitizerPort {
  /** Turn one untrusted body into the canonical stored form, or refuse it. */
  readonly sanitizeBody: (html: string) => CampaignBodySanitizationResult;
}
