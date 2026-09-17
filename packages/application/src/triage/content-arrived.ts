import type {
  ReplyClassificationDuePort,
  ReplyClassificationJobStorePort,
  RequestReplyClassificationRefusal,
} from "./classification.ts";

/** What one reconcile run may request; the due list answers no more. */
export const contentArrivedClassificationLimit = 50;

export type RequestClassificationForArrivedContentCommand = Readonly<{
  /**
   * The classifier is actually usable: the exact gate AND the shared key, the
   * same predicate that selects the real adapter. Gate-on without a key must
   * pass false, or every `not_enabled` reply becomes a job that fails closed.
   */
  classifierEnabled: boolean;
  /** One per reconcile run; every request in the run shares it. */
  correlationId: string;
  /**
   * Asked before each request so a caller with a time budget stops between
   * transactions; the replies it did not reach stay due for the next run.
   */
  shouldContinue?: () => boolean;
}>;

/**
 * Counts only, so the reconcile step that calls this persists no identifier of
 * a reply and no word of one.
 */
export type RequestClassificationForArrivedContentResult = Readonly<{
  /** Listed but not requested because `shouldContinue` answered false. */
  deferred: number;
  /** Requests that threw; the rest of the run continues past them. */
  failed: number;
  listed: number;
  requested: number;
  /** Refused by the command, keyed by refusal: a Member labelled it meanwhile, a job started, the gate is off. */
  skipped: Readonly<Partial<Record<RequestReplyClassificationRefusal, number>>>;
}>;

/**
 * The content-arrived hook, delivered for Sending's reconcile run (SND-T2a)
 * to call; nothing in Sending calls Triage otherwise.
 *
 * It requests classification for at most fifty accepted, matched, unlabelled
 * replies whose body has become available while they were `awaiting_content`,
 * and -- once the classifier gate is on -- those left `not_enabled`, so threads
 * accepted before the gate do not wait for a Member.
 *
 * The due list is a stable read that locks nothing, so a reply can change
 * between the list and its request. The command re-checks everything under the
 * reply's lock: a reply a Member labelled in between answers
 * `label_set_by_member` and is skipped, never classified over.
 */
export async function requestClassificationForArrivedContent(
  port: ReplyClassificationDuePort &
    Pick<ReplyClassificationJobStorePort, "requestReplyClassification">,
  command: RequestClassificationForArrivedContentCommand,
): Promise<RequestClassificationForArrivedContentResult> {
  const messageIds = await port.listRepliesDueForClassification({
    classifierEnabled: command.classifierEnabled,
    limit: contentArrivedClassificationLimit,
  });
  let requested = 0;
  let deferred = 0;
  let failed = 0;
  let stopped = false;
  const skipped: Partial<Record<RequestReplyClassificationRefusal, number>> =
    {};
  // One request per transaction, in order, so no transaction holds more than
  // one reply's lock.
  for (const messageId of messageIds.slice(
    0,
    contentArrivedClassificationLimit,
  )) {
    stopped ||= command.shouldContinue?.() === false;
    if (stopped) {
      deferred += 1;
      continue;
    }
    let result: Awaited<
      ReturnType<ReplyClassificationJobStorePort["requestReplyClassification"]>
    >;
    try {
      result = await port.requestReplyClassification({
        classifierEnabled: command.classifierEnabled,
        correlationId: command.correlationId,
        messageId,
        triggerKind: "content_arrived",
      });
    } catch {
      // One reply the database cannot answer for must not starve the rest; it
      // stays due and the next run asks again.
      failed += 1;
      continue;
    }
    if (result.outcome === "requested") {
      requested += 1;
    } else {
      skipped[result.outcome] = (skipped[result.outcome] ?? 0) + 1;
    }
  }
  return Object.freeze({
    deferred,
    failed,
    listed: messageIds.length,
    requested,
    skipped: Object.freeze(skipped),
  });
}
