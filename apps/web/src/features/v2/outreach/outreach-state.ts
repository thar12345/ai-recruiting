import type { SampleRoleId } from "../sample-data/shared";
import type {
  OutreachHeldMessage,
  OutreachTemplate,
  OutreachTemplateStatus,
} from "../sample-data/outreach";

export type HeldResolution = "sentAsWritten" | "sentWithoutLine" | "notSent";
export type ChangesError = "required" | "failed";
export type TestSendState = "idle" | "pending" | "sent" | "failed";

export type OutreachState = {
  readonly templates: readonly OutreachTemplate[];
  readonly selectedId: SampleRoleId | null;
  readonly stepIndex: number;
  /** What the Member did in this session; the sample data is never edited. */
  readonly statusOverrides: Partial<
    Record<SampleRoleId, "approved" | "changesRequested">
  >;
  readonly approval: {
    readonly pendingId: SampleRoleId | null;
    readonly failed: boolean;
  };
  readonly changes: {
    readonly open: boolean;
    readonly text: string;
    readonly error: ChangesError | null;
    readonly pending: boolean;
  };
  readonly preview: {
    readonly open: boolean;
    readonly candidateId: string | null;
    readonly test: TestSendState;
  };
  readonly resolvedHeld: Readonly<Record<string, HeldResolution>>;
  readonly heldPendingIds: readonly string[];
  readonly heldFailedIds: readonly string[];
};

export type OutreachAction =
  | { type: "selectTemplate"; id: SampleRoleId }
  | { type: "selectStep"; index: number }
  | { type: "approveStarted"; id: SampleRoleId }
  | { type: "approveSucceeded"; id: SampleRoleId }
  | { type: "approveFailed"; id: SampleRoleId }
  | { type: "openChanges" }
  | { type: "closeChanges" }
  | { type: "editChanges"; text: string }
  | { type: "changesRejected"; error: ChangesError }
  | { type: "changesStarted" }
  | { type: "changesSent"; id: SampleRoleId }
  | { type: "changesFailed"; id: SampleRoleId }
  | { type: "openPreview" }
  | { type: "closePreview" }
  | { type: "selectCandidate"; id: string }
  | { type: "testStarted" }
  | { type: "testSent"; candidateId: string }
  | { type: "testFailed"; candidateId: string }
  | { type: "heldStarted"; id: string }
  | { type: "heldResolved"; id: string; resolution: HeldResolution }
  | { type: "heldFailed"; id: string };

const closedChanges: OutreachState["changes"] = {
  open: false,
  text: "",
  error: null,
  pending: false,
};

export function createInitialState(
  templates: readonly OutreachTemplate[],
  initialId: SampleRoleId | null,
): OutreachState {
  const selected =
    templates.find((template) => template.id === initialId) ?? templates[0];

  return {
    templates,
    selectedId: selected?.id ?? null,
    stepIndex: 0,
    statusOverrides: {},
    approval: { pendingId: null, failed: false },
    changes: closedChanges,
    preview: { open: false, candidateId: null, test: "idle" },
    resolvedHeld: {},
    heldPendingIds: [],
    heldFailedIds: [],
  };
}

export function selectedTemplate(
  state: OutreachState,
): OutreachTemplate | null {
  return (
    state.templates.find((template) => template.id === state.selectedId) ?? null
  );
}

export function statusOf(
  state: OutreachState,
  template: OutreachTemplate,
): OutreachTemplateStatus {
  return state.statusOverrides[template.id] ?? template.status;
}

export function remainingHeld(
  state: OutreachState,
  template: OutreachTemplate,
): readonly OutreachHeldMessage[] {
  return template.held.filter((message) => !(message.id in state.resolvedHeld));
}

export function resolvedHeldMessages(
  state: OutreachState,
  template: OutreachTemplate,
): readonly { message: OutreachHeldMessage; resolution: HeldResolution }[] {
  return template.held.flatMap((message) => {
    const resolution = state.resolvedHeld[message.id];

    return resolution === undefined ? [] : [{ message, resolution }];
  });
}

/** The candidate the preview shows: the picked one, else the template's first. */
export function previewCandidateOf(
  state: OutreachState,
  template: OutreachTemplate,
) {
  return (
    template.candidates.find(
      (candidate) => candidate.id === state.preview.candidateId,
    ) ?? template.candidates[0]
  );
}

/** The contacted, replied and held figures; held falls as messages resolve. */
export function statsOf(state: OutreachState, template: OutreachTemplate) {
  const freshlyApproved =
    template.status === "awaiting" &&
    state.statusOverrides[template.id] === "approved";

  return {
    contacted: freshlyApproved ? 0 : template.stats.contacted,
    replied: freshlyApproved ? 0 : template.stats.replied,
    held: remainingHeld(state, template).length,
  };
}

function isAwaiting(state: OutreachState, id: SampleRoleId): boolean {
  const template = state.templates.find((candidate) => candidate.id === id);

  return template !== undefined && statusOf(state, template) === "awaiting";
}

function withoutId(ids: readonly string[], id: string): readonly string[] {
  return ids.filter((existing) => existing !== id);
}

function settleTest(
  state: OutreachState,
  candidateId: string,
  result: "sent" | "failed",
): OutreachState {
  const template = selectedTemplate(state);
  const current =
    template === null ? undefined : previewCandidateOf(state, template);

  if (state.preview.test !== "pending" || current?.id !== candidateId) {
    return state;
  }

  return { ...state, preview: { ...state.preview, test: result } };
}

export function outreachReducer(
  state: OutreachState,
  action: OutreachAction,
): OutreachState {
  switch (action.type) {
    case "selectTemplate":
      if (action.id === state.selectedId) return state;
      return {
        ...state,
        selectedId: action.id,
        stepIndex: 0,
        changes: closedChanges,
        approval: { ...state.approval, failed: false },
        preview: { open: false, candidateId: null, test: "idle" },
      };
    case "selectStep":
      return { ...state, stepIndex: action.index };
    case "approveStarted":
      if (!isAwaiting(state, action.id)) return state;
      return { ...state, approval: { pendingId: action.id, failed: false } };
    case "approveSucceeded":
      if (!isAwaiting(state, action.id)) {
        return { ...state, approval: { pendingId: null, failed: false } };
      }
      return {
        ...state,
        statusOverrides: { ...state.statusOverrides, [action.id]: "approved" },
        approval: { pendingId: null, failed: false },
        changes: action.id === state.selectedId ? closedChanges : state.changes,
      };
    case "approveFailed":
      return { ...state, approval: { pendingId: null, failed: true } };
    case "openChanges":
      if (state.selectedId === null || !isAwaiting(state, state.selectedId)) {
        return state;
      }
      return { ...state, changes: { ...state.changes, open: true } };
    case "closeChanges":
      return { ...state, changes: closedChanges };
    case "editChanges":
      return {
        ...state,
        changes: { ...state.changes, text: action.text, error: null },
      };
    case "changesRejected":
      return {
        ...state,
        changes: { ...state.changes, error: action.error, pending: false },
      };
    case "changesStarted":
      return {
        ...state,
        changes: { ...state.changes, error: null, pending: true },
      };
    case "changesSent":
      if (!isAwaiting(state, action.id)) return state;
      return {
        ...state,
        statusOverrides: {
          ...state.statusOverrides,
          [action.id]: "changesRequested",
        },
        changes: action.id === state.selectedId ? closedChanges : state.changes,
      };
    case "changesFailed":
      if (action.id !== state.selectedId || !state.changes.pending)
        return state;
      return {
        ...state,
        changes: { ...state.changes, error: "failed", pending: false },
      };
    case "openPreview":
      return {
        ...state,
        preview: { open: true, candidateId: null, test: "idle" },
      };
    case "closePreview":
      return { ...state, preview: { ...state.preview, open: false } };
    case "selectCandidate":
      return {
        ...state,
        preview: { ...state.preview, candidateId: action.id, test: "idle" },
      };
    case "testStarted":
      return { ...state, preview: { ...state.preview, test: "pending" } };
    case "testSent":
      return settleTest(state, action.candidateId, "sent");
    case "testFailed":
      return settleTest(state, action.candidateId, "failed");
    case "heldStarted":
      return {
        ...state,
        heldPendingIds: [
          ...withoutId(state.heldPendingIds, action.id),
          action.id,
        ],
        heldFailedIds: withoutId(state.heldFailedIds, action.id),
      };
    case "heldResolved":
      return {
        ...state,
        resolvedHeld: { ...state.resolvedHeld, [action.id]: action.resolution },
        heldPendingIds: withoutId(state.heldPendingIds, action.id),
      };
    case "heldFailed":
      return {
        ...state,
        heldPendingIds: withoutId(state.heldPendingIds, action.id),
        heldFailedIds: [
          ...withoutId(state.heldFailedIds, action.id),
          action.id,
        ],
      };
  }
}
