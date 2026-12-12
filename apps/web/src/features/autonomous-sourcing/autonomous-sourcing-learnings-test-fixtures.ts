import type { AutonomousSourcingLearningsView } from "@provena/application";

import type { AutonomousSourcingLearningsScreenView } from "./autonomous-sourcing-learnings-state";

/** Synthetic learnings for the view-model, data and component tests. */
export const learningsRoleId = "00000000-0000-4000-8000-000000000201";

export const applicationLearningsView: AutonomousSourcingLearningsView = {
  createdAt: new Date("2026-11-20T12:00:00Z"),
  createdByName: "Synthetic Member",
  examples: [
    {
      decisionId: "00000000-0000-4000-8000-000000000401",
      kind: "reject",
      ordinal: 0,
    },
  ],
  limits: { examples: 10, lineMaxLength: 300, lines: 15 },
  lines: [
    {
      createdByName: null,
      decisions: [
        {
          decidedAt: new Date("2026-11-19T10:00:00Z"),
          decision: "rejected",
          decisionId: "00000000-0000-4000-8000-000000000401",
          judgeVerdict: "strong",
          note: "Wrong city entirely",
          quickPicks: ["wrong_level", "location"],
          superseded: true,
        },
        {
          decidedAt: new Date("2026-11-19T11:00:00Z"),
          decision: "approved",
          decisionId: "00000000-0000-4000-8000-000000000402",
          judgeVerdict: null,
          note: null,
          quickPicks: [],
          superseded: false,
        },
      ],
      editedFromLineId: null,
      lineId: "00000000-0000-4000-8000-000000000301",
      ordinal: 0,
      originKind: "agent",
      stableKey: "agent:1",
      text: "Prefers a platform background",
    },
    {
      createdByName: "Synthetic Member",
      decisions: [],
      editedFromLineId: "00000000-0000-4000-8000-000000000300",
      lineId: "00000000-0000-4000-8000-000000000302",
      ordinal: 1,
      originKind: "human",
      stableKey: "agent:2",
      text: "Likes people who have been on call",
    },
    {
      createdByName: "Synthetic Member",
      decisions: [],
      editedFromLineId: null,
      lineId: "00000000-0000-4000-8000-000000000303",
      ordinal: 2,
      originKind: "human",
      stableKey: "human:303",
      text: "Dislikes agency-only careers",
    },
  ],
  lockVersion: BigInt(4),
  source: "human_edit",
  versionId: "00000000-0000-4000-8000-000000000501",
  versionNumber: 3,
};

export const emptyApplicationLearningsView: AutonomousSourcingLearningsView = {
  createdAt: null,
  createdByName: null,
  examples: [],
  limits: { examples: 10, lineMaxLength: 300, lines: 15 },
  lines: [],
  lockVersion: BigInt(0),
  source: null,
  versionId: null,
  versionNumber: null,
};

export const screenLearningsView: AutonomousSourcingLearningsScreenView = {
  lineLimit: 15,
  lineMaxLength: 300,
  lines: [
    {
      decisions: [
        {
          decidedAt: "2026-11-19T10:00:00.000Z",
          decision: "rejected",
          decisionId: "00000000-0000-4000-8000-000000000401",
          judgeVerdict: "strong",
          note: "Wrong city entirely",
          quickPicks: ["wrong_level", "location"],
          superseded: true,
        },
        {
          decidedAt: "2026-11-19T11:00:00.000Z",
          decision: "approved",
          decisionId: "00000000-0000-4000-8000-000000000402",
          judgeVerdict: null,
          note: null,
          quickPicks: [],
          superseded: false,
        },
      ],
      edited: false,
      lineId: "00000000-0000-4000-8000-000000000301",
      ordinal: 0,
      originKind: "agent",
      stableKey: "agent:1",
      text: "Prefers a platform background",
    },
    {
      decisions: [],
      edited: true,
      lineId: "00000000-0000-4000-8000-000000000302",
      ordinal: 1,
      originKind: "human",
      stableKey: "agent:2",
      text: "Likes people who have been on call",
    },
    {
      decisions: [],
      edited: false,
      lineId: "00000000-0000-4000-8000-000000000303",
      ordinal: 2,
      originKind: "human",
      stableKey: "human:303",
      text: "Dislikes agency-only careers",
    },
  ],
  lockVersion: "4",
  roleId: learningsRoleId,
  savedAt: "2026-11-20T12:00:00.000Z",
  savedByName: "Synthetic Member",
  source: "human_edit",
  versionId: "00000000-0000-4000-8000-000000000501",
  versionNumber: 3,
};

export const emptyScreenLearningsView: AutonomousSourcingLearningsScreenView = {
  lineLimit: 15,
  lineMaxLength: 300,
  lines: [],
  lockVersion: "0",
  roleId: learningsRoleId,
  savedAt: null,
  savedByName: null,
  source: null,
  versionId: null,
  versionNumber: null,
};
