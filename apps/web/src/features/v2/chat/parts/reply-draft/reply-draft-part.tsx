"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { sampleCompanies, sampleRoles } from "@/features/v2/sample-data/shared";

import { V2PillButton } from "../../../kit/v2-pill-button";
import type { V2ChatPartProps } from "../actions";
import { V2ChatCard, V2ChatCardHeading } from "../chat-card";
import { useResultFocus } from "../use-result-focus";
import { ReplyDraftEditor } from "./reply-draft-editor";
import type { ReplyDraftData } from "./schema";

const inertButtonClassName =
  "data-[disabled]:cursor-progress data-[disabled]:opacity-75";

export function ReplyDraftPart({
  actions,
  data,
}: V2ChatPartProps<ReplyDraftData>) {
  const t = useTranslations("V2.Chat.parts.replyDraft");
  const state = actions.confirmationState(data.proposalId);
  const noteRef = useResultFocus(state.status);
  const [text, setText] = useState(data.draft);
  const [editText, setEditText] = useState(data.draft);
  const [editing, setEditing] = useState(false);
  const [emptyError, setEmptyError] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const sendRef = useRef<HTMLButtonElement>(null);
  const editRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef<"send" | "edit" | null>(null);

  useEffect(() => {
    if (editing) return;
    const target = returnFocus.current;
    returnFocus.current = null;
    if (target === "send") sendRef.current?.focus();
    if (target === "edit") editRef.current?.focus();
  }, [editing]);

  const role = sampleRoles.find(({ id }) => id === data.roleId);
  const company = sampleCompanies.find(({ id }) => id === role?.companyId);
  const running = state.status === "running";
  const open =
    state.status === "pending" ||
    state.status === "running" ||
    state.status === "failed";
  // A card that opens already sent has no record of what was sent, so it shows
  // the result note alone rather than a draft that may not match.
  const showBody = !(state.status === "done" && !submitted);

  function send() {
    setSubmitted(true);
    actions.confirm(data.proposalId);
  }

  function startEditing() {
    setEditText(text);
    setEmptyError(false);
    setEditing(true);
  }

  function cancelEditing() {
    setEmptyError(false);
    returnFocus.current = "edit";
    setEditing(false);
  }

  function saveAndSend() {
    const next = editText.trim();

    if (next === "") {
      setEmptyError(true);
      return;
    }

    setText(next);
    setEmptyError(false);
    returnFocus.current = "send";
    setEditing(false);
    send();
  }

  return (
    <V2ChatCard className="border-v2-input bg-v2-table-header">
      <div className="flex flex-col gap-0.5">
        <p className="type-v2-label font-semibold text-v2-muted-foreground">
          {t("label")}
        </p>
        <V2ChatCardHeading className="break-words">
          {t("heading", {
            name: data.candidateName,
            role: role?.title ?? "",
            company: company?.name ?? "",
          })}
        </V2ChatCardHeading>
      </div>
      {editing ? (
        <ReplyDraftEditor
          candidateName={data.candidateName}
          empty={emptyError}
          value={editText}
          onCancel={cancelEditing}
          onChange={setEditText}
          onSave={saveAndSend}
        />
      ) : (
        <>
          {showBody ? (
            <p className="min-w-0 rounded-lg border border-v2-border bg-v2-surface px-3.5 py-3 type-v2-body leading-relaxed break-words whitespace-pre-wrap">
              {text}
            </p>
          ) : null}
          {state.status === "done" ||
          state.status === "failed" ||
          state.status === "cancelled" ? (
            <p
              ref={noteRef}
              tabIndex={-1}
              role="status"
              data-slot="chat-result"
              data-tone={state.status}
              className="rounded-lg px-3 py-2 type-v2-body text-v2-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent data-[tone=cancelled]:border data-[tone=cancelled]:border-v2-border data-[tone=done]:bg-v2-accent-tint data-[tone=failed]:border data-[tone=failed]:border-v2-error"
            >
              {state.status === "done" ? state.summary : null}
              {state.status === "failed" ? state.reason : null}
              {state.status === "cancelled" ? t("cancelled") : null}
            </p>
          ) : null}
          {open ? (
            <div className="flex flex-wrap items-center gap-2">
              <V2PillButton
                ref={sendRef}
                size="compact"
                disabled={running}
                focusableWhenDisabled
                className={inertButtonClassName}
                onClick={send}
              >
                {state.status === "failed" ? t("tryAgain") : t("send")}
              </V2PillButton>
              <V2PillButton
                ref={editRef}
                size="compact"
                variant="secondary"
                disabled={running}
                focusableWhenDisabled
                className={inertButtonClassName}
                onClick={startEditing}
              >
                {t("edit")}
              </V2PillButton>
              {running ? (
                <span
                  role="status"
                  className="type-v2-small text-v2-muted-foreground"
                >
                  {t("sending")}
                </span>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </V2ChatCard>
  );
}
