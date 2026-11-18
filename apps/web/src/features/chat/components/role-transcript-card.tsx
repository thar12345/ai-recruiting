"use client";

import { useRef, useState } from "react";

import {
  RoleTranscriptCardView,
  type RoleTranscriptCardPhase,
  type RoleTranscriptInputMethod,
} from "@/features/chat/components/role-transcript-card-view";
import { idleChatRoleTranscriptActionState } from "@/features/chat/role-transcript-action-state";
import { submitChatRoleTranscriptAction } from "@/features/chat/role-transcript-actions";
import { useRoleTranscriptContext } from "@/features/chat/role-transcript-context";
import type { RoleTranscriptRequestModel } from "@/features/chat/tool-result-view-model";
import { useRoleBrainExtractionWatch } from "@/features/chat/use-role-brain-extraction-watch";

type Phase =
  | Exclude<RoleTranscriptCardPhase, { kind: "added" }>
  | Readonly<{
      extraction: "generation" | "refinement";
      kind: "added";
      transcriptId: string;
      versionNumber: number;
    }>;

/**
 * The transcript card in a chat. The Member pastes or uploads the transcript
 * here and submits, which records it on the Role and starts the extraction; the
 * text goes to the server action and nowhere else, so it is not a chat message
 * and the agent never reads it. The card holds two client keys. The transcript
 * key makes a repeated submit of the same content record one version, and the
 * extraction key makes a repeated request queue one job. Changing the content
 * renews both, because both are bound to what was submitted, and "Try
 * extraction again" renews only the extraction key, so the same transcript is
 * extracted again without a second version. The card never sends a chat message
 * on its own.
 */
export function RoleTranscriptCard({
  model,
}: Readonly<{
  model: RoleTranscriptRequestModel;
}>) {
  const chat = useRoleTranscriptContext();
  const [method, setMethod] = useState<RoleTranscriptInputMethod>("paste");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [phase, setPhase] = useState<Phase>({ error: null, kind: "editing" });
  const [retrying, setRetrying] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const transcriptKey = useRef<string | null>(null);
  const extractionKey = useRef<string | null>(null);
  const inFlight = useRef(false);

  const watch = useRoleBrainExtractionWatch(
    phase.kind === "added"
      ? {
          attempt,
          kind: phase.extraction,
          roleId: model.roleId,
          transcriptId: phase.transcriptId,
        }
      : null,
  );

  // Both keys are bound to the content they were first used with, so new
  // content needs new keys, whether the last try was refused or left unknown.
  const renewKeys = () => {
    transcriptKey.current = null;
    extractionKey.current = null;
  };

  async function submit(again: boolean) {
    if (chat === null || chat.access !== "owner" || inFlight.current) return;
    const ready = method === "paste" ? text.trim() !== "" : file !== null;
    if (!ready) return;
    inFlight.current = true;
    // The keys are made here, in the browser and when first needed, so a render
    // on the server and one in the browser cannot disagree about them. Trying
    // again keeps the transcript key and takes a new extraction key.
    if (again) extractionKey.current = null;
    transcriptKey.current ??= crypto.randomUUID();
    extractionKey.current ??= crypto.randomUUID();
    if (again) setRetrying(true);
    else setPhase({ kind: "submitting" });

    const formData = new FormData();
    formData.set("conversationId", chat.conversationId);
    formData.set("extractionKey", extractionKey.current);
    formData.set("roleId", model.roleId);
    formData.set("transcriptKey", transcriptKey.current);
    if (method === "paste") formData.set("transcriptText", text);
    else if (file !== null) formData.set("transcriptFile", file);

    try {
      const state = await submitChatRoleTranscriptAction(
        idleChatRoleTranscriptActionState,
        formData,
      );
      if (state.status === "success") {
        const { extraction, transcript } = state;
        if (extraction.kind === "not_requested") {
          setPhase({
            code: extraction.code,
            kind: "not_started",
            versionNumber: transcript.versionNumber,
          });
        } else {
          setAttempt((count) => count + 1);
          setPhase({
            extraction: extraction.kind,
            kind: "added",
            transcriptId: transcript.id,
            versionNumber: transcript.versionNumber,
          });
        }
      } else {
        setPhase({
          error: state.status === "error" ? state.code : "unavailable",
          kind: "editing",
        });
      }
    } catch {
      setPhase({ error: "unavailable", kind: "editing" });
    } finally {
      inFlight.current = false;
      setRetrying(false);
    }
  }

  const viewPhase: RoleTranscriptCardPhase =
    phase.kind === "added"
      ? {
          extraction: phase.extraction,
          kind: "added",
          retrying,
          versionNumber: phase.versionNumber,
          watch,
        }
      : phase;

  return (
    <RoleTranscriptCardView
      access={chat?.access ?? "not_owner"}
      canUsePrompt={
        chat?.latestMemberText !== null && chat?.latestMemberText !== undefined
      }
      fileName={file?.name ?? null}
      method={method}
      model={model}
      onFileChange={(next) => {
        renewKeys();
        setFile(next);
      }}
      onMethodChange={setMethod}
      onRetry={() => void submit(true)}
      onSubmit={() => void submit(false)}
      onTextChange={(next) => {
        renewKeys();
        setText(next);
      }}
      onUsePrompt={() => {
        if (chat?.latestMemberText == null) return;
        renewKeys();
        setMethod("paste");
        setText(chat.latestMemberText);
      }}
      phase={viewPhase}
      text={text}
    />
  );
}
