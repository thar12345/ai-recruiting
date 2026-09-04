import "server-only";

/**
 * Where untrusted campaign copy enters Provena.
 *
 * The subpath is `campaign-copy/ingress` because the web deployable may import
 * an integrations subpath only in that shape, and because that is what this is:
 * markup arriving from a paste, a keyboard or a model, on its way to being
 * stored. Nothing here reaches a provider.
 */

export { campaignBodySanitizer } from "./sanitizer.ts";
