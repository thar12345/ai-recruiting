/** Sensitive submission content is loaded only inside the worker's provider step. */
export type SlackSubmissionDelivery = Readonly<{
  schemaVersion: 1;
  submissionId: string;
  status: string;
  channelId: string | null;
  channelExternalId: string | null;
  installationTeamId: string | null;
  channelReady: boolean;
  claimToken: string | null;
  cardMessageTs: string | null;
  cardUrl: string | null;
  actionNonce: string;
  candidateName: string;
  headline: string | null;
  /** Captured before delivery; absent on submissions created by the original renderer. */
  presentation?: Readonly<{
    version: 2 | 3 | 4;
    photoUrl: string | null;
    employerName: string | null;
    employerLogoUrl: string | null;
  }> | null;
  noteText: string;
  linkedinUrl: string | null;
  roleTitle: string;
  cplFirstName: string;
  postRequestedAt: string;
  transcript: readonly Readonly<{
    author: string;
    at: string;
    body: string;
    direction: string;
  }>[];
  postedTranscriptChunks: readonly Readonly<{
    ordinal: number;
    ts: string;
    text: string;
  }>[];
  transcriptPostedAt: string | null;
  resumeAfter: string | null;
  withdrawnAt: string | null;
  withdrawnByName: string | null;
  cardUpdatedAt: string | null;
  withdrawalNoticeTs: string | null;
}>;

export type SlackSubmissionClaim = Readonly<{
  outcome:
    "claimed" | "held" | "already_claimed" | "not_awaiting" | "not_found";
  holdReason: string | null;
}>;

export type SlackSubmissionSettlement = Readonly<{
  outcome: string;
  candidacyTransitioned: boolean;
}>;

export interface SlackSubmissionWorkerStore {
  recordSubmissionCardPermalink(
    input: Readonly<{
      submissionId: string;
      cardMessageTs: string;
      permalink: string;
    }>,
  ): Promise<
    Readonly<{
      outcome: "recorded" | "replayed" | "conflict" | "stale" | "not_found";
    }>
  >;
  deferSubmissionDelivery(
    input: Readonly<{
      submissionId: string;
      retryAfterSeconds: number;
      now: Date;
    }>,
  ): Promise<Readonly<{ outcome: "deferred" | "not_found" }>>;
  loadSubmissionDelivery(
    submissionId: string,
  ): Promise<SlackSubmissionDelivery | null>;
  claimSubmissionDelivery(
    input: Readonly<{
      submissionId: string;
      workerId: string;
      claimToken: string;
      leaseSeconds: number;
      now: Date;
      gateEnabled: boolean;
    }>,
  ): Promise<SlackSubmissionClaim>;
  settleSubmissionDelivery(
    input: Readonly<{
      submissionId: string;
      claimToken: string;
      outcome: "posted" | "retry" | "failed";
      messageTs: string | null;
      channelExternalId: string | null;
      errorCode: string | null;
      now: Date;
      correlationId: string;
      retryAfterSeconds?: number | null;
    }>,
  ): Promise<SlackSubmissionSettlement>;
  recordSubmissionTranscriptChunk(
    input: Readonly<{
      submissionId: string;
      claimToken: string;
      ordinal: number;
      ts: string;
      text: string;
    }>,
  ): Promise<Readonly<{ outcome: string }>>;
  recordSubmissionTranscriptPosted(
    input: Readonly<{
      submissionId: string;
      claimToken: string;
      chunks: readonly Readonly<{ ts: string; text: string }>[];
      now: Date;
    }>,
  ): Promise<Readonly<{ outcome: string }>>;
  markSubmissionCardUpdated(
    input: Readonly<{
      submissionId: string;
      cardMessageTs: string;
      noticeTs: string;
      now: Date;
    }>,
  ): Promise<Readonly<{ outcome: string }>>;
  listSubmissionDeliveriesToResume(limit: number): Promise<readonly string[]>;
}
