import type {
  LinkedInReplyQuarantine,
  LinkedInReplyQuarantineReason,
  LoadLinkedInReplyQuarantineDetailResult,
  LoadLinkedInReplyQuarantinesResult,
} from "@provena/application";

/*
 * A LinkedIn review is an inbound LinkedIn message Provena could not confirm
 * as a candidate's reply. It is not a conversation: it has no Triage thread,
 * label or AI classification, and the list never carries its body. Copy for
 * every code here is `Product.Triage.linkedinReview.*`.
 */

export type LinkedInReviewChoiceView = Readonly<{
  candidateName: string;
  companyName: string;
  enrollmentId: string;
  roleTitle: string;
}>;

export type LinkedInReviewRowView = Readonly<{
  /** The polled conversation's candidate, when one is known. */
  candidateName: string | null;
  choiceCount: number;
  companyName: string;
  observationId: string;
  occurredAt: string;
  reasonCode: LinkedInReplyQuarantineReason;
  roleTitle: string;
}>;

export type LinkedInReviewListView = Readonly<{
  rows: readonly LinkedInReviewRowView[];
  /** More reviews are pending than the list holds. */
  truncated: boolean;
}>;

/** The resolution panel's facts: the one place the body is drawn. */
export type LinkedInReviewDetailView = Readonly<{
  /** Null when the content is redacted, empty or not text. */
  body: string | null;
  choices: readonly LinkedInReviewChoiceView[];
  /** The Company and Role of the conversation it was polled from. */
  companyName: string;
  observationId: string;
  occurredAt: string;
  reasonCode: LinkedInReplyQuarantineReason;
  roleTitle: string;
  version: number;
}>;

function toRow(row: LinkedInReplyQuarantine): LinkedInReviewRowView {
  return Object.freeze({
    candidateName: row.candidateName,
    choiceCount: row.choices.length,
    companyName: row.companyName,
    observationId: row.observationId,
    occurredAt: row.occurredAt,
    reasonCode: row.reasonCode,
    roleTitle: row.roleTitle,
  });
}

export function toLinkedInReviewListView(
  result: Extract<LoadLinkedInReplyQuarantinesResult, { outcome: "loaded" }>,
): LinkedInReviewListView {
  return Object.freeze({
    rows: Object.freeze(result.rows.map(toRow)),
    truncated: result.truncated,
  });
}

/** Everything the panel draws comes from the one detail read. */
export function toLinkedInReviewDetailView(
  detail: Extract<
    LoadLinkedInReplyQuarantineDetailResult,
    { outcome: "loaded" }
  >,
): LinkedInReviewDetailView {
  return Object.freeze({
    body:
      detail.contentAvailable && detail.body !== null && detail.body.trim()
        ? detail.body
        : null,
    choices: Object.freeze(
      detail.choices.map((choice) =>
        Object.freeze({
          candidateName: choice.candidateName,
          companyName: choice.companyName,
          enrollmentId: choice.enrollmentId,
          roleTitle: choice.roleTitle,
        }),
      ),
    ),
    companyName: detail.companyName,
    observationId: detail.observationId,
    occurredAt: detail.occurredAt,
    reasonCode: detail.reasonCode,
    roleTitle: detail.roleTitle,
    version: detail.version,
  });
}
