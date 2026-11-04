import "server-only";

import { createSlackImageChecker } from "@provena/integrations/slack/image-check";

/** Server-only check of the images a Submit card would give Slack. */
export const slackCardImageChecker = createSlackImageChecker();
