import { sanitizeCampaignBody } from "@provena/domain";

import type { CampaignBodySanitizerPort } from "@provena/application";

import { parseCampaignSource } from "./parse5-source-tree.ts";

/**
 * The server-side authority. Every write goes through it, whatever the editor
 * showed the CPL beforehand.
 *
 * There is nothing to configure and nothing to inject, so this is a constant
 * rather than a factory: the port exists so a command need not know that
 * parse5 is what is behind it, not so a second parser can be swapped in.
 */
export const campaignBodySanitizer: CampaignBodySanitizerPort = Object.freeze({
  sanitizeBody: (html: string) =>
    sanitizeCampaignBody(html, parseCampaignSource),
});
