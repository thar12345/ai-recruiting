/**
 * Launch must remain unavailable until the release consumer and its recovery
 * path are deployed with the campaign command. This is intentionally a code
 * gate: enabling real sending is a reviewed release change, not environment
 * configuration that can drift independently of the deployed workers.
 */
export const campaignReleaseRuntimeAvailable = false;
