import {
  createFakeSlackPort,
  type SlackClientDecision,
  type SlackThreadStore,
  type RecordSlackThreadMessageInput,
  type RecordSlackMessageRevisionInput,
  type SlackDecisionCardPorts,
} from "@provena/application";
import { InMemoryProviderIdempotency, testUuid } from "@provena/testkit";
import {
  FakeSubmissionStore,
  submissionFixtureId,
  submissionFixtureStart,
} from "../src/test/slack-submission-fixture";
import { slackSubmissionComposer } from "../src/lib/slack-submission";
import { slackDecisionCardComposer } from "../src/lib/slack-threads";
export const threadConnectionId = testUuid(0x1101);
export const threadRootTs = "1790153999.000001";
export const clientDecision: SlackClientDecision = {
  id: testUuid(0x1102),
  decision: "approve",
  externalActorId: testUuid(0x1103),
  actorName: "Synthetic Client",
  workspaceId: "T0CLIENT",
  occurredAt: submissionFixtureStart.toISOString(),
  note: null,
  reasonCodes: [],
  reasonLabels: [],
  roleBrainVersionId: testUuid(0x1104),
};
export class FakeSlackThreadStore
  extends FakeSubmissionStore
  implements SlackThreadStore
{
  matched = true;
  decision: SlackClientDecision | null = clientDecision;
  marked = false;
  rejectMarker = false;
  messages = new Map<string, RecordSlackThreadMessageInput>();
  revisions: RecordSlackMessageRevisionInput[] = [];
  actors = new Map<string, { teamId: string; displayName: string | null }>();
  constructor() {
    super();
    this.state = {
      ...this.state,
      status: "approved",
      cardMessageTs: threadRootTs,
    };
  }
  loadSlackThreadContext: SlackThreadStore["loadSlackThreadContext"] = async (
    input,
  ) =>
    this.matched
      ? {
          schemaVersion: 1,
          outcome: "matched",
          submissionId: submissionFixtureId,
          installationTeamId: "T0PROVENA",
          botUserId: "U0PROVENABOT",
          actor: this.actors.get(input.actorUserId ?? "") ?? null,
        }
      : { schemaVersion: 1, outcome: "unmatched" };
  loadSubmissionDecisionCard: SlackThreadStore["loadSubmissionDecisionCard"] =
    async () =>
      this.decision === null
        ? { schemaVersion: 1, outcome: "not_found" }
        : {
            schemaVersion: 1,
            outcome: "loaded",
            submissionId: submissionFixtureId,
            decision: this.decision,
            deciderUserId: "U0CLIENT",
            cardUpdatedAt: this.marked
              ? submissionFixtureStart.toISOString()
              : null,
            noticeTs: this.marked ? "1700000000.000001" : null,
          };
  recordSlackThreadMessage: SlackThreadStore["recordSlackThreadMessage"] =
    async (input) => {
      const exists = this.messages.has(input.messageTs);
      if (!exists) {
        this.messages.set(input.messageTs, input);
        if (!input.isBot && input.actorUserId && input.actorTeamId)
          this.actors.set(input.actorUserId, {
            teamId: input.actorTeamId,
            displayName: input.displayName,
          });
      }
      return {
        schemaVersion: 1,
        outcome: exists ? "replayed" : "recorded",
        messageId: testUuid(0x1105),
      };
    };
  recordSlackMessageRevision: SlackThreadStore["recordSlackMessageRevision"] =
    async (input) => {
      if (!this.messages.has(input.messageTs))
        return { schemaVersion: 1, outcome: "unmatched" };
      if (!this.revisions.some((row) => row.eventId === input.eventId))
        this.revisions.push(input);
      return {
        schemaVersion: 1,
        outcome: "recorded",
        messageId: testUuid(0x1105),
      };
    };
  markSubmissionDecisionCardUpdated: SlackThreadStore["markSubmissionDecisionCardUpdated"] =
    async () => {
      if (this.rejectMarker) return { schemaVersion: 1, outcome: "stale" };
      this.marked = true;
      return { schemaVersion: 1, outcome: "recorded" };
    };
  listSlackSubmissionThreads: SlackThreadStore["listSlackSubmissionThreads"] =
    async () => ({
      schemaVersion: 1,
      rows: [
        {
          submissionId: submissionFixtureId,
          connectionId: threadConnectionId,
          channelId: "C0SYNTHCHANNEL",
          threadTs: threadRootTs,
          status:
            this.decision?.decision === "approve"
              ? "approved"
              : this.decision?.decision === "pass"
                ? "passed"
                : "pending",
          decision: this.decision,
          cardUpdatedAt: this.marked
            ? submissionFixtureStart.toISOString()
            : null,
        },
      ],
    });
  raisePendingClientChaseTasks: SlackThreadStore["raisePendingClientChaseTasks"] =
    async () => ({ schemaVersion: 1, raisedCount: 0 });
}
export function slackThreadRig() {
  const store = new FakeSlackThreadStore(),
    slack = createFakeSlackPort(),
    ledger = new InMemoryProviderIdempotency();
  let now = submissionFixtureStart;
  const ports: SlackDecisionCardPorts = {
    store,
    slack,
    idempotency: ledger,
    composer: slackSubmissionComposer,
    decisionComposer: slackDecisionCardComposer,
    signingSecret: "synthetic-key",
    enabled: true,
    now: () => now,
    claimToken: () => testUuid(0x1110),
    observeFailure: async () => undefined,
  };
  return {
    store,
    slack,
    ledger,
    ports,
    advance: () => {
      now = new Date(now.getTime() + 301000);
    },
  };
}
