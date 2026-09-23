import type {
  SlackSubmissionDelivery,
  SlackSubmissionWorkerStore,
} from "@provena/application";

export const submissionFixtureId = "00000000-0000-4000-8000-000000005701";
export const submissionCorrelationId = "00000000-0000-4000-8000-000000005702";
export const submissionFixtureStart = new Date("2026-09-23T09:00:00.000Z");

/** A single synthetic row, with the fences and progress markers the worker observes. */
export class FakeSubmissionStore implements SlackSubmissionWorkerStore {
  state: SlackSubmissionDelivery = {
    schemaVersion: 1,
    submissionId: submissionFixtureId,
    status: "awaiting_delivery",
    channelId: "00000000-0000-4000-8000-000000005703",
    channelExternalId: "C0SYNTHCHANNEL",
    installationTeamId: "T0SYNTH",
    channelReady: true,
    claimToken: null,
    cardMessageTs: null,
    cardUrl: null,
    actionNonce: "00000000-0000-4000-8000-000000005704",
    candidateName: "Synthetic Candidate",
    headline: null,
    noteText: "Synthetic submission note",
    linkedinUrl: null,
    roleTitle: "Synthetic Role",
    cplFirstName: "Synthetic",
    postRequestedAt: submissionFixtureStart.toISOString(),
    transcript: [
      {
        author: "Synthetic Candidate",
        at: submissionFixtureStart.toISOString(),
        body: "Synthetic email <@U0MENTION>",
        direction: "inbound",
      },
    ],
    postedTranscriptChunks: [],
    transcriptPostedAt: null,
    resumeAfter: null,
    withdrawnAt: null,
    withdrawnByName: null,
    cardUpdatedAt: null,
    withdrawalNoticeTs: null,
  };
  recordSubmissionCardPermalink: SlackSubmissionWorkerStore["recordSubmissionCardPermalink"] =
    async (input) => {
      this.state = { ...this.state, cardUrl: input.permalink };
      return { outcome: "recorded" };
    };
  attempts = 0;
  failure: string | null = null;
  leaseExpiresAt = 0;
  loadSubmissionDelivery = async () => this.state;
  deferSubmissionDelivery: SlackSubmissionWorkerStore["deferSubmissionDelivery"] =
    async (input) => {
      this.state = {
        ...this.state,
        resumeAfter: new Date(
          input.now.getTime() + input.retryAfterSeconds * 1000,
        ).toISOString(),
      };
      return { outcome: "deferred" };
    };
  claimSubmissionDelivery: SlackSubmissionWorkerStore["claimSubmissionDelivery"] =
    async (input) => {
      if (!input.gateEnabled)
        return { outcome: "held", holdReason: "gate_off" };
      if (
        this.state.status === "posting" &&
        this.leaseExpiresAt > input.now.getTime() &&
        this.state.claimToken !== input.claimToken
      )
        return { outcome: "already_claimed", holdReason: null };
      if (this.state.claimToken === null && !this.state.channelReady)
        return { outcome: "held", holdReason: "channel_unhealthy" };
      this.state = {
        ...this.state,
        status: this.state.status === "withdrawn" ? "withdrawn" : "posting",
        claimToken: input.claimToken,
      };
      this.leaseExpiresAt = input.now.getTime() + input.leaseSeconds * 1000;
      return { outcome: "claimed", holdReason: null };
    };
  settleSubmissionDelivery: SlackSubmissionWorkerStore["settleSubmissionDelivery"] =
    async (input) => {
      if (input.claimToken !== this.state.claimToken)
        return { outcome: "claim_lost", candidacyTransitioned: false };
      if (input.outcome === "posted") {
        this.state = {
          ...this.state,
          status: this.state.status === "withdrawn" ? "withdrawn" : "pending",
          cardMessageTs: input.messageTs,
        };
        return {
          outcome: this.state.status === "withdrawn" ? "withdrawn" : "posted",
          candidacyTransitioned: this.state.status !== "withdrawn",
        };
      }
      this.attempts += 1;
      this.failure = input.errorCode;
      this.state = {
        ...this.state,
        status:
          input.outcome === "failed" || this.attempts >= 5
            ? "post_failed"
            : "awaiting_delivery",
        claimToken: null,
      };
      return {
        outcome:
          this.state.status === "post_failed" ? "failed" : "retry_requested",
        candidacyTransitioned: false,
      };
    };
  recordSubmissionTranscriptChunk: SlackSubmissionWorkerStore["recordSubmissionTranscriptChunk"] =
    async (input) => {
      if (input.claimToken !== this.state.claimToken)
        return { outcome: "claim_lost" };
      if (
        !this.state.postedTranscriptChunks.some(
          (chunk) => chunk.ordinal === input.ordinal,
        )
      )
        this.state = {
          ...this.state,
          postedTranscriptChunks: [
            ...this.state.postedTranscriptChunks,
            { ordinal: input.ordinal, ts: input.ts, text: input.text },
          ],
        };
      return { outcome: "recorded" };
    };
  recordSubmissionTranscriptPosted: SlackSubmissionWorkerStore["recordSubmissionTranscriptPosted"] =
    async (input) => {
      if (input.claimToken !== this.state.claimToken)
        return { outcome: "claim_lost" };
      this.state = {
        ...this.state,
        transcriptPostedAt: input.now.toISOString(),
      };
      return { outcome: "recorded" };
    };
  markSubmissionCardUpdated: SlackSubmissionWorkerStore["markSubmissionCardUpdated"] =
    async (input) => {
      this.state = {
        ...this.state,
        cardUpdatedAt: input.now.toISOString(),
        withdrawalNoticeTs: input.noticeTs,
      };
      return { outcome: "recorded" };
    };
  listSubmissionDeliveriesToResume = async () => [submissionFixtureId];
  withdraw() {
    this.state = {
      ...this.state,
      status: "withdrawn",
      withdrawnAt: submissionFixtureStart.toISOString(),
    };
  }
}
