import type { CampaignMembersOptionalRead } from "./campaign-members.ts";
import {
  parseSendingMemberFacets,
  type SendingMemberFacetsQuery,
  type SendingMemberFacets,
  type SendingMemberFacetRow,
  type SendingMemberClientDelivery,
} from "./sending-member-facets.ts";
import type { TriageThreadResult } from "./triage/inbox.ts";
import {
  readSubmissionClientState,
  readSlackClientDecision,
  readSlackDecisionCorrection,
  type SubmissionClientState,
  type SlackClientDecision,
  type SlackDecisionCorrection,
} from "./slack-client-state.ts";
import * as v from "./slack-client-values.ts";

export type SendingMemberClientDecisionDelivery = SendingMemberClientDelivery &
  Readonly<{
    decision: SlackClientDecision | null;
    correction: SlackDecisionCorrection | null;
  }>;
export type SendingMemberFacetsWithClientDecisions = Omit<
  SendingMemberFacets,
  "schemaVersion" | "members"
> &
  Readonly<{
    schemaVersion: 3;
    members: readonly (Omit<SendingMemberFacetRow, "clientDelivery"> &
      Readonly<{
        clientDelivery: SendingMemberClientDecisionDelivery | null;
      }>)[];
  }>;
/** V3 validates its additions then delegates the unchanged v2 fields to their strict reader. */
export function parseSendingMemberFacetsWithClientDecisions(
  value: unknown,
  query: SendingMemberFacetsQuery,
): SendingMemberFacetsWithClientDecisions | null {
  return v.parse(value, (value): SendingMemberFacetsWithClientDecisions => {
    const row = v.object(value, [
      "outcome",
      "schemaVersion",
      "companyId",
      "roleId",
      "campaignId",
      "observedAt",
      "pageMembershipIds",
      "members",
      "summary",
    ]);
    if (row.schemaVersion !== 3) return v.reject();
    const members = v.array(
      row.members,
      (value) => {
        const member = v.object(value, [
          "membershipId",
          "baseStatus",
          "campaignPaused",
          "candidateFirstName",
          "anyMailboxReleasable",
          "summary",
          "enrollment",
          "clientDelivery",
        ]);
        if (member.clientDelivery === null)
          return { member, decision: null, correction: null };
        const delivery = v.object(member.clientDelivery, [
          "submissionId",
          "conversationId",
          "status",
          "holdReason",
          "errorCode",
          "companyName",
          "postRequestedAt",
          "postedAt",
          "withdrawnAt",
          "decision",
          "correction",
        ]);
        const { decision, correction, ...base } = delivery;
        return {
          member: { ...member, clientDelivery: base },
          decision: v.nullable(decision, readSlackClientDecision),
          correction: v.nullable(correction, readSlackDecisionCorrection),
        };
      },
      100,
    );
    const base = parseSendingMemberFacets(
      { ...row, schemaVersion: 2, members: members.map((item) => item.member) },
      query,
    );
    if (base === null) return v.reject();
    const parsedMembers: readonly SendingMemberFacetRow[] = base.members;
    return Object.freeze({
      ...base,
      schemaVersion: 3 as const,
      members: Object.freeze(
        parsedMembers.map((member, index) => {
          const addition = members[index];
          if (addition === undefined) return v.reject();
          return Object.freeze({
            ...member,
            clientDelivery:
              member.clientDelivery == null
                ? null
                : Object.freeze({
                    ...member.clientDelivery,
                    decision: addition.decision,
                    correction: addition.correction,
                  }),
          });
        }),
      ),
    });
  });
}
function readLoadTriageThreadWithClientStateInput(value: unknown) {
  const row = v.object(value, [...v.actorKeys, "conversationId"]);
  return Object.freeze({
    ...v.actor(row),
    conversationId: v.uuid(row.conversationId),
  });
}
export type LoadTriageThreadWithClientStateInput = ReturnType<
  typeof readLoadTriageThreadWithClientStateInput
>;
export function parseLoadTriageThreadWithClientStateInput(value: unknown) {
  return v.parse(value, readLoadTriageThreadWithClientStateInput);
}
export type TriageThreadWithClientStateResult =
  | Readonly<{
      schemaVersion: 2;
      outcome: "loaded";
      triage: Extract<TriageThreadResult, { outcome: "loaded" }>;
      clientState: SubmissionClientState | null;
    }>
  | Readonly<{
      schemaVersion: 2;
      outcome: "actor_forbidden" | "invalid_request" | "not_found";
    }>;
/** The adapter supplies the existing full v1 reader; no partial thread parser is introduced. */
export function parseTriageThreadWithClientStateResult(
  value: unknown,
  readTriage: (value: unknown) => TriageThreadResult | null,
): TriageThreadWithClientStateResult | null {
  return v.parse(value, (value): TriageThreadWithClientStateResult => {
    if (typeof value !== "object" || value === null || Array.isArray(value))
      return v.reject();
    const row = Object.fromEntries(Object.entries(value));
    if (row.schemaVersion !== 2) return v.reject();
    if (row.outcome !== "loaded") {
      v.object(row, ["schemaVersion", "outcome"]);
      return Object.freeze({
        schemaVersion: 2 as const,
        outcome: v.oneOf(row.outcome, [
          "actor_forbidden",
          "invalid_request",
          "not_found",
        ] as const),
      });
    }
    v.object(row, ["schemaVersion", "outcome", "triage", "clientState"]);
    const triage = readTriage(row.triage);
    if (triage === null || triage.outcome !== "loaded") return v.reject();
    return Object.freeze({
      schemaVersion: 2 as const,
      outcome: "loaded" as const,
      triage,
      clientState: v.nullable(row.clientState, readSubmissionClientState),
    });
  });
}
export interface TriageClientStateReadPort {
  loadTriageThreadWithClientState(
    input: LoadTriageThreadWithClientStateInput,
  ): Promise<TriageThreadWithClientStateResult>;
}

export interface SendingMemberClientDecisionsPort {
  loadMemberSendingFacetsWithClientDecisions(
    input: SendingMemberFacetsQuery,
  ): Promise<
    CampaignMembersOptionalRead<SendingMemberFacetsWithClientDecisions>
  >;
}
