"use client";

import { useEffect, useReducer, useRef } from "react";
import { useTranslations } from "next-intl";

import { V2EmptyState } from "../../kit/v2-empty-state";
import { V2FocusChips, type V2Focus } from "../../kit/v2-focus-chips";
import { V2PageHeader } from "../../kit/v2-page-header";
import { V2Segmented } from "../../kit/v2-segmented";
import { simulateSampleRequest } from "../../sample-data/simulate";
import { sampleTriageSendFailureText } from "../../sample-data/triage";
import { useV2Shell } from "../../shell/v2-shell-provider";
import {
  answeredItems,
  heldOpen,
  inFocus,
  selectedId as pickSelectedId,
} from "../triage-model";
import type { TriageView } from "../triage-search-params";
import { initialTriageState, triageReducer } from "../triage-state";
import { TriageReplyList } from "./triage-reply-list";
import { TriageThread } from "./triage-thread";

export function TriageScreen({
  initialFocus,
  initialView,
}: Readonly<{ initialFocus: V2Focus; initialView: TriageView }>) {
  const t = useTranslations("V2.Triage");
  const { setHeldReplyCount } = useV2Shell();
  const [state, dispatch] = useReducer(triageReducer, undefined, () =>
    initialTriageState(initialFocus, initialView),
  );
  const inFlight = useRef(new Set<string>());
  const noteRef = useRef<HTMLParagraphElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const writeButtonRef = useRef<HTMLButtonElement>(null);
  const restoreWriteFocus = useRef(false);

  const heldAll = heldOpen(state.sent);
  const heldFocus = inFocus(heldAll, state.focus);
  const answeredFocus = inFocus(answeredItems(state.sent), state.focus);
  const items = state.view === "held" ? heldFocus : answeredFocus;
  const currentId = pickSelectedId(items, state.selected[state.view]);
  const current = items.find((item) => item.id === currentId);
  const heldAllCount = heldAll.length;

  useEffect(() => {
    setHeldReplyCount(heldAllCount);
  }, [heldAllCount, setHeldReplyCount]);

  const note = state.note;
  useEffect(() => {
    if (note?.kind === "sent") noteRef.current?.focus();
  }, [note]);

  const writingId = state.writingId;
  useEffect(() => {
    if (writingId !== null) textareaRef.current?.focus();
    else if (restoreWriteFocus.current) {
      restoreWriteFocus.current = false;
      writeButtonRef.current?.focus();
    }
  }, [writingId]);

  async function send(
    id: string,
    firstName: string,
    kind: "draft" | "own",
    text: string,
  ) {
    if (inFlight.current.size > 0 || state.sent[id] !== undefined) return;
    inFlight.current.add(id);
    dispatch({ type: "sendStarted", id, action: kind });
    try {
      await simulateSampleRequest(true, {
        fail: text === sampleTriageSendFailureText,
      });
      dispatch({
        type: "sendSucceeded",
        id,
        firstName,
        reply: { kind, text },
      });
    } catch {
      dispatch({ type: "sendFailed", id });
    } finally {
      inFlight.current.delete(id);
    }
  }

  const noteText =
    note === null
      ? null
      : note.kind === "sent"
        ? t("notes.sent", { name: note.firstName })
        : t("notes.asked", { name: note.firstName });

  return (
    <div className="flex flex-col gap-5">
      <V2PageHeader title={t("title")} />
      <V2FocusChips
        value={state.focus}
        onValueChange={(focus) => dispatch({ type: "focusChanged", focus })}
      />
      <V2Segmented<TriageView>
        label={t("views.label")}
        value={state.view}
        onValueChange={(view) => dispatch({ type: "viewChanged", view })}
        options={[
          { value: "held", label: t("views.held"), count: heldFocus.length },
          {
            value: "answered",
            label: t("views.answered"),
            count: answeredFocus.length,
          },
        ]}
      />
      {noteText === null ? null : (
        <p
          ref={noteRef}
          role="status"
          tabIndex={-1}
          className="rounded-xl bg-v2-accent-tint px-4 py-3 text-v2-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
        >
          {noteText}
        </p>
      )}
      {current === undefined ? (
        <V2EmptyState
          title={
            state.view === "answered"
              ? t("empty.answered")
              : state.focus.companyId === null
                ? t("empty.heldAll")
                : t("empty.heldFocus")
          }
        />
      ) : (
        <div className="grid gap-4 xl:grid-cols-5">
          <TriageReplyList
            items={items}
            labels={state.labels}
            selectedId={current.id}
            view={state.view}
            onSelect={(id) => dispatch({ type: "replySelected", id })}
          />
          <TriageThread
            key={current.id}
            item={current}
            labels={state.labels}
            asked={state.asked[current.id] === true}
            pending={
              state.pending?.id === current.id ? state.pending.action : null
            }
            sendFailed={state.sendError?.id === current.id}
            writing={state.writingId === current.id}
            ownError={state.ownError}
            ownText={state.ownText}
            textareaRef={textareaRef}
            writeButtonRef={writeButtonRef}
            onLabel={(label) =>
              dispatch({ type: "labelSet", id: current.id, label })
            }
            onWrite={() => {
              if (state.pending === null) {
                dispatch({ type: "writeStarted", id: current.id });
              }
            }}
            onCancelWrite={() => {
              if (state.pending !== null) return;
              restoreWriteFocus.current = true;
              dispatch({ type: "writeCancelled" });
            }}
            onOwnChange={(text) => dispatch({ type: "ownTyped", text })}
            onSendDraft={() =>
              void send(
                current.id,
                current.candidate.firstName,
                "draft",
                current.held?.draft ?? "",
              )
            }
            onSendOwn={() => {
              const text = state.ownText.trim();
              if (text === "") {
                dispatch({ type: "ownRejected" });
                textareaRef.current?.focus();
                return;
              }
              void send(current.id, current.candidate.firstName, "own", text);
            }}
            onAsk={() => {
              if (state.pending === null) {
                dispatch({
                  type: "askedClient",
                  id: current.id,
                  firstName: current.candidate.firstName,
                });
              }
            }}
          />
        </div>
      )}
    </div>
  );
}
