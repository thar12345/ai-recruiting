import "server-only";

import type { TriageActor } from "@provena/application";
import type { Database } from "@provena/database";

import { webLogger } from "@/observability";

import {
  linkedInReplyPanelUnavailable,
  toLinkedInReplyPanel,
  type LinkedInReplyPanel,
} from "./linkedin-reply-view-model";
import { linkedInManualReplyEnabled } from "./triage-runtime-availability.server";

/**
 * The LinkedIn composer's state beside a LinkedIn thread read. It runs inside
 * the thread's own read and never fails it: anything but `loaded` draws the
 * history with Reply off, which is the truthful reading of "not known".
 */
export async function loadLinkedInReplyPanel(
  database: Database,
  actor: TriageActor,
  conversationId: string,
): Promise<LinkedInReplyPanel> {
  try {
    const result = await database.loadLinkedInTriageReplyState({
      actor,
      conversationId,
    });
    if (result.outcome !== "loaded") {
      webLogger.warn(
        { operation: "linkedin_reply_state", outcome: result.outcome },
        "triage_read_refused",
      );
      return linkedInReplyPanelUnavailable;
    }
    return toLinkedInReplyPanel(result, linkedInManualReplyEnabled());
  } catch {
    webLogger.error(
      { operation: "linkedin_reply_state" },
      "triage_read_failed",
    );
    return linkedInReplyPanelUnavailable;
  }
}
