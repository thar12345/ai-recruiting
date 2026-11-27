import type { V2Focus } from "../kit/v2-focus-chips";
import type { SampleReplyLabel } from "../sample-data/triage";
import type { SentReply } from "./triage-model";
import type { TriageView } from "./triage-search-params";

export type TriageNote = { firstName: string; kind: "sent" | "asked" };

export type TriageState = {
  asked: Readonly<Record<string, true>>;
  focus: V2Focus;
  labels: Readonly<Record<string, SampleReplyLabel>>;
  note: TriageNote | null;
  ownError: boolean;
  ownText: string;
  pending: { action: "draft" | "own"; id: string } | null;
  selected: Readonly<Record<TriageView, string | null>>;
  sendError: { id: string } | null;
  sent: Readonly<Record<string, SentReply>>;
  view: TriageView;
  writingId: string | null;
};

export type TriageAction =
  | { type: "focusChanged"; focus: V2Focus }
  | { type: "viewChanged"; view: TriageView }
  | { type: "replySelected"; id: string }
  | { type: "labelSet"; id: string; label: SampleReplyLabel }
  | { type: "writeStarted"; id: string }
  | { type: "writeCancelled" }
  | { type: "ownTyped"; text: string }
  | { type: "ownRejected" }
  | { type: "sendStarted"; id: string; action: "draft" | "own" }
  | { type: "sendSucceeded"; id: string; firstName: string; reply: SentReply }
  | { type: "sendFailed"; id: string }
  | { type: "askedClient"; id: string; firstName: string };

export function initialTriageState(
  focus: V2Focus,
  view: TriageView,
): TriageState {
  return {
    asked: {},
    focus,
    labels: {},
    note: null,
    ownError: false,
    ownText: "",
    pending: null,
    selected: { held: null, answered: null },
    sendError: null,
    sent: {},
    view,
    writingId: null,
  };
}

/** Closes the reply form, unless a send that came from it is still running. */
function closeForm(state: TriageState): TriageState {
  if (state.pending !== null) return state;
  return {
    ...state,
    ownError: false,
    ownText: "",
    sendError: null,
    writingId: null,
  };
}

export function triageReducer(
  state: TriageState,
  action: TriageAction,
): TriageState {
  switch (action.type) {
    case "focusChanged":
      return { ...closeForm(state), focus: action.focus };
    case "viewChanged":
      return { ...closeForm(state), view: action.view };
    case "replySelected":
      return {
        ...closeForm(state),
        selected: { ...state.selected, [state.view]: action.id },
      };
    case "labelSet":
      return {
        ...state,
        labels: { ...state.labels, [action.id]: action.label },
      };
    case "writeStarted":
      if (state.pending !== null) return state;
      return {
        ...state,
        ownError: false,
        ownText: "",
        sendError: null,
        writingId: action.id,
      };
    case "writeCancelled":
      return closeForm(state);
    case "ownTyped":
      return { ...state, ownError: false, ownText: action.text };
    case "ownRejected":
      return { ...state, ownError: true };
    case "sendStarted":
      if (state.pending !== null || state.sent[action.id] !== undefined) {
        return state;
      }
      return {
        ...state,
        pending: { action: action.action, id: action.id },
        sendError: null,
      };
    case "sendSucceeded": {
      if (state.sent[action.id] !== undefined) return state;
      return {
        ...state,
        note: { firstName: action.firstName, kind: "sent" },
        ownError: false,
        ownText: "",
        pending: null,
        sendError: null,
        sent: { ...state.sent, [action.id]: action.reply },
        writingId: null,
      };
    }
    case "sendFailed":
      return { ...state, pending: null, sendError: { id: action.id } };
    case "askedClient":
      if (
        state.asked[action.id] === true ||
        state.sent[action.id] !== undefined
      ) {
        return state;
      }
      return {
        ...state,
        asked: { ...state.asked, [action.id]: true },
        note: { firstName: action.firstName, kind: "asked" },
      };
  }
}
