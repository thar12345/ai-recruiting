import type { AutonomousSourcingRoleBrainSuggestionsView } from "@provena/application";

import type { AutonomousSourcingRoleBrainSuggestionsScreenView } from "./autonomous-sourcing-role-brain-suggestions-state";

/** Synthetic suggestions for the view-model, data, action and component tests. */
export const suggestionsRoleId = "00000000-0000-4000-8000-000000000201";
export const mustHaveSuggestionId = "00000000-0000-4000-8000-000000000701";
export const pickSuggestionId = "00000000-0000-4000-8000-000000000702";
export const dismissedSuggestionId = "00000000-0000-4000-8000-000000000703";
export const outOfDateSuggestionId = "00000000-0000-4000-8000-000000000705";

export const roleBrainSuggestionFixtureIds = {
  dismissed: dismissedSuggestionId,
  mustHave: mustHaveSuggestionId,
  outOfDate: outOfDateSuggestionId,
  pick: pickSuggestionId,
} as const;

export const applicationSuggestionsView: AutonomousSourcingRoleBrainSuggestionsView =
  {
    open: [
      {
        currentEvidenceCount: 5,
        decisions: [
          {
            decidedAt: new Date("2026-11-19T11:00:00Z"),
            decision: "approved",
            decisionId: "00000000-0000-4000-8000-000000000801",
            judgeVerdict: "no",
            note: "Strong on the product side",
            quickPicks: ["great_fit"],
            rejectSample: true,
            superseded: false,
          },
          {
            decidedAt: new Date("2026-11-19T10:00:00Z"),
            decision: "approved",
            decisionId: "00000000-0000-4000-8000-000000000802",
            judgeVerdict: "no",
            note: null,
            quickPicks: [],
            rejectSample: true,
            superseded: true,
          },
        ],
        evidenceCount: 6,
        kind: "approved_missing_must_have",
        lockVersion: BigInt(2),
        mustHave: {
          stableKey: "must_have:1",
          text: "Five years running payment systems",
        },
        outOfDate: false,
        quickPick: null,
        raisedAt: new Date("2026-11-20T12:00:00Z"),
        resolvedAt: null,
        resolvedByName: null,
        roleBrainVersionNumber: 2,
        status: "open",
        suggestionId: mustHaveSuggestionId,
      },
      {
        currentEvidenceCount: 5,
        decisions: [
          {
            decidedAt: new Date("2026-11-18T09:00:00Z"),
            decision: "rejected",
            decisionId: "00000000-0000-4000-8000-000000000803",
            judgeVerdict: "strong",
            note: "Moved jobs every year",
            quickPicks: ["job_hopper", "wrong_level"],
            rejectSample: false,
            superseded: false,
          },
        ],
        evidenceCount: 5,
        kind: "rejected_meeting_all",
        lockVersion: BigInt(0),
        mustHave: null,
        outOfDate: false,
        quickPick: "job_hopper",
        raisedAt: new Date("2026-11-19T12:00:00Z"),
        resolvedAt: null,
        resolvedByName: null,
        roleBrainVersionNumber: 2,
        status: "open",
        suggestionId: pickSuggestionId,
      },
    ],
    recent: [
      {
        currentEvidenceCount: 5,
        decisions: [],
        evidenceCount: 5,
        kind: "rejected_meeting_all",
        lockVersion: BigInt(1),
        mustHave: null,
        outOfDate: false,
        quickPick: "location",
        raisedAt: new Date("2026-11-10T12:00:00Z"),
        resolvedAt: new Date("2026-11-11T09:30:00Z"),
        resolvedByName: "Synthetic Member",
        roleBrainVersionNumber: 1,
        status: "dismissed",
        suggestionId: dismissedSuggestionId,
      },
      {
        currentEvidenceCount: 5,
        decisions: [],
        evidenceCount: 5,
        kind: "approved_missing_must_have",
        lockVersion: BigInt(1),
        mustHave: { stableKey: "must_have:2", text: "Has led a team" },
        outOfDate: true,
        quickPick: null,
        raisedAt: new Date("2026-11-05T12:00:00Z"),
        resolvedAt: new Date("2026-11-06T09:30:00Z"),
        resolvedByName: null,
        roleBrainVersionNumber: 1,
        status: "out_of_date",
        suggestionId: outOfDateSuggestionId,
      },
    ],
    roleBrain: {
      approvedVersionId: "00000000-0000-4000-8000-000000000901",
      approvedVersionNumber: 2,
      editPending: false,
    },
    threshold: 5,
  };

export const emptyApplicationSuggestionsView: AutonomousSourcingRoleBrainSuggestionsView =
  {
    open: [],
    recent: [],
    roleBrain: {
      approvedVersionId: null,
      approvedVersionNumber: null,
      editPending: false,
    },
    threshold: 5,
  };

export const screenSuggestionsView: AutonomousSourcingRoleBrainSuggestionsScreenView =
  {
    earlier: [
      {
        currentEvidenceCount: 5,
        decisions: [],
        evidenceCount: 5,
        kind: "rejected_meeting_all",
        lockVersion: "1",
        mustHave: null,
        outOfDate: false,
        quickPick: "location",
        raisedAt: "2026-11-10T12:00:00.000Z",
        resolvedAt: "2026-11-11T09:30:00.000Z",
        resolvedByName: "Synthetic Member",
        roleBrainVersionNumber: 1,
        status: "dismissed",
        suggestionId: dismissedSuggestionId,
      },
      {
        currentEvidenceCount: 5,
        decisions: [],
        evidenceCount: 5,
        kind: "approved_missing_must_have",
        lockVersion: "1",
        mustHave: { stableKey: "must_have:2", text: "Has led a team" },
        outOfDate: true,
        quickPick: null,
        raisedAt: "2026-11-05T12:00:00.000Z",
        resolvedAt: "2026-11-06T09:30:00.000Z",
        resolvedByName: null,
        roleBrainVersionNumber: 1,
        status: "out_of_date",
        suggestionId: outOfDateSuggestionId,
      },
    ],
    editPending: false,
    open: [
      {
        currentEvidenceCount: 5,
        decisions: [
          {
            decidedAt: "2026-11-19T11:00:00.000Z",
            decision: "approved",
            decisionId: "00000000-0000-4000-8000-000000000801",
            judgeVerdict: "no",
            note: "Strong on the product side",
            quickPicks: ["great_fit"],
            rejectSample: true,
            superseded: false,
          },
          {
            decidedAt: "2026-11-19T10:00:00.000Z",
            decision: "approved",
            decisionId: "00000000-0000-4000-8000-000000000802",
            judgeVerdict: "no",
            note: null,
            quickPicks: [],
            rejectSample: true,
            superseded: true,
          },
        ],
        evidenceCount: 6,
        kind: "approved_missing_must_have",
        lockVersion: "2",
        mustHave: {
          stableKey: "must_have:1",
          text: "Five years running payment systems",
        },
        outOfDate: false,
        quickPick: null,
        raisedAt: "2026-11-20T12:00:00.000Z",
        resolvedAt: null,
        resolvedByName: null,
        roleBrainVersionNumber: 2,
        status: "open",
        suggestionId: mustHaveSuggestionId,
      },
      {
        currentEvidenceCount: 5,
        decisions: [
          {
            decidedAt: "2026-11-18T09:00:00.000Z",
            decision: "rejected",
            decisionId: "00000000-0000-4000-8000-000000000803",
            judgeVerdict: "strong",
            note: "Moved jobs every year",
            quickPicks: ["job_hopper", "wrong_level"],
            rejectSample: false,
            superseded: false,
          },
        ],
        evidenceCount: 5,
        kind: "rejected_meeting_all",
        lockVersion: "0",
        mustHave: null,
        outOfDate: false,
        quickPick: "job_hopper",
        raisedAt: "2026-11-19T12:00:00.000Z",
        resolvedAt: null,
        resolvedByName: null,
        roleBrainVersionNumber: 2,
        status: "open",
        suggestionId: pickSuggestionId,
      },
    ],
    roleId: suggestionsRoleId,
    threshold: 5,
  };

export const emptyScreenSuggestionsView: AutonomousSourcingRoleBrainSuggestionsScreenView =
  {
    earlier: [],
    editPending: false,
    open: [],
    roleId: suggestionsRoleId,
    threshold: 5,
  };
