"use client";

import { useLayoutEffect, useReducer, useRef } from "react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { V2EmptyState } from "@/features/v2/kit/v2-empty-state";

import type { OutreachTemplate } from "../../sample-data/outreach";
import { simulateSampleRequest } from "../../sample-data/simulate";
import type { SampleRoleId } from "../../sample-data/shared";
import {
  createInitialState,
  outreachReducer,
  previewCandidateOf,
  remainingHeld,
  resolvedHeldMessages,
  selectedTemplate,
  statsOf,
  statusOf,
} from "../outreach-state";
import { ApprovalBar } from "./approval-bar";
import { HeldMessages } from "./held-messages";
import { PreviewModal } from "./preview-modal";
import { RequestChangesPanel } from "./request-changes-panel";
import { SequenceCanvas } from "./sequence-canvas";
import { StepEditor } from "./step-editor";
import { roleDetails, TemplatePicker } from "./template-picker";

type FocusTarget = "note" | "heldHeading";

/** The note to the AI that always fails in this preview, to show the error state. */
const failingChangesNote = "fail";

export function V2OutreachScreen({
  initialTemplateId,
  templates,
}: Readonly<{
  initialTemplateId: SampleRoleId | null;
  templates: readonly OutreachTemplate[];
}>) {
  const t = useTranslations("V2.Outreach");
  const tNotes = useTranslations("V2.Outreach.notes");
  const [state, dispatch] = useReducer(
    outreachReducer,
    { templates, initialTemplateId },
    (arguments_) =>
      createInitialState(arguments_.templates, arguments_.initialTemplateId),
  );
  const noteRef = useRef<HTMLDivElement>(null);
  const heldHeadingRef = useRef<HTMLHeadingElement>(null);
  const requestChangesRef = useRef<HTMLButtonElement>(null);
  const focusTarget = useRef<FocusTarget | null>(null);
  const latestSelectedId = useRef(state.selectedId);

  // Focus moves in the same commit as the content it lands on, so the next paint, and anything
  // that observes the update, already finds it there.
  useLayoutEffect(() => {
    latestSelectedId.current = state.selectedId;

    const target = focusTarget.current;
    focusTarget.current = null;
    if (target === "note") noteRef.current?.focus();
    if (target === "heldHeading") heldHeadingRef.current?.focus();
  });

  const template = selectedTemplate(state);

  if (template === null) {
    return (
      <V2EmptyState
        title={t("picker.empty.title")}
        description={t("picker.empty.description")}
      />
    );
  }

  const status = statusOf(state, template);
  const { roleTitle, companyName } = roleDetails(template);
  const stepIndex = Math.min(state.stepIndex, template.steps.length - 1);
  const step = template.steps[stepIndex];
  const candidate = previewCandidateOf(state, template);
  const override = state.statusOverrides[template.id];
  const heldNow = remainingHeld(state, template);

  if (step === undefined || candidate === undefined) return null;

  const notes =
    override === "approved" && template.status === "awaiting"
      ? [tNotes("approved", { mailbox: template.mailbox })]
      : override === "changesRequested"
        ? [tNotes("changesRequested")]
        : resolvedHeldMessages(state, template).map(({ message, resolution }) =>
            tNotes(`held.${resolution}`, { name: message.name }),
          );

  async function approve(id: SampleRoleId) {
    dispatch({ type: "approveStarted", id });
    try {
      await simulateSampleRequest(undefined);
    } catch {
      dispatch({ type: "approveFailed", id });
      return;
    }
    if (latestSelectedId.current === id) focusTarget.current = "note";
    dispatch({ type: "approveSucceeded", id });
  }

  async function sendChanges(id: SampleRoleId) {
    const text = state.changes.text.trim();

    if (text === "") {
      dispatch({ type: "changesRejected", error: "required" });
      return;
    }
    dispatch({ type: "changesStarted" });
    try {
      await simulateSampleRequest(undefined, {
        fail: text.toLowerCase() === failingChangesNote,
      });
    } catch {
      dispatch({ type: "changesFailed", id });
      return;
    }
    if (latestSelectedId.current === id) focusTarget.current = "note";
    dispatch({ type: "changesSent", id });
  }

  async function sendTest(candidateId: string) {
    dispatch({ type: "testStarted" });
    try {
      await simulateSampleRequest(undefined);
    } catch {
      dispatch({ type: "testFailed", candidateId });
      return;
    }
    dispatch({ type: "testSent", candidateId });
  }

  async function resolveHeld(
    messageId: string,
    resolution: "sentAsWritten" | "sentWithoutLine" | "notSent",
  ) {
    dispatch({ type: "heldStarted", id: messageId });
    try {
      await simulateSampleRequest(resolution);
    } catch {
      dispatch({ type: "heldFailed", id: messageId });
      return;
    }
    focusTarget.current = "heldHeading";
    dispatch({ type: "heldResolved", id: messageId, resolution });
  }

  return (
    <div className="flex flex-col gap-5">
      <TemplatePicker
        templates={templates}
        selectedId={template.id}
        statusOf={(item) => statusOf(state, item)}
        onSelect={(id) => dispatch({ type: "selectTemplate", id })}
      />
      <ApprovalBar
        status={status}
        version={template.version}
        stats={statsOf(state, template)}
        pending={state.approval.pendingId === template.id}
        failed={state.approval.failed}
        changesOpen={state.changes.open}
        requestChangesRef={requestChangesRef}
        onApprove={() => void approve(template.id)}
        onRequestChanges={() => dispatch({ type: "openChanges" })}
      />
      {state.changes.open && status === "awaiting" ? (
        <RequestChangesPanel
          text={state.changes.text}
          error={state.changes.error}
          pending={state.changes.pending}
          onTextChange={(text) => dispatch({ type: "editChanges", text })}
          onSubmit={() => void sendChanges(template.id)}
          onCancel={() => {
            dispatch({ type: "closeChanges" });
            requestChangesRef.current?.focus();
          }}
        />
      ) : null}
      <div
        ref={noteRef}
        role="status"
        tabIndex={-1}
        className={cn(
          "flex flex-col gap-1 outline-none",
          notes.length > 0 && "rounded-xl px-4 py-3",
          notes.length > 0 &&
            (override === "changesRequested"
              ? "bg-v2-track text-v2-track-foreground"
              : "bg-v2-accent-tint text-v2-accent"),
        )}
      >
        {notes.map((note) => (
          <p key={note}>{note}</p>
        ))}
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <SequenceCanvas
          steps={template.steps}
          selectedIndex={stepIndex}
          onSelect={(index) => dispatch({ type: "selectStep", index })}
        />
        <StepEditor
          step={step}
          stepNumber={stepIndex + 1}
          mailbox={template.mailbox}
          status={status}
          onPreview={() => dispatch({ type: "openPreview" })}
        />
      </div>
      {status === "approved" ? (
        <HeldMessages
          messages={heldNow}
          pendingIds={state.heldPendingIds}
          failedIds={state.heldFailedIds}
          headingRef={heldHeadingRef}
          onResolve={(message, resolution) =>
            void resolveHeld(message.id, resolution)
          }
        />
      ) : null}
      <PreviewModal
        open={state.preview.open}
        onOpenChange={(open) =>
          dispatch({ type: open ? "openPreview" : "closePreview" })
        }
        candidate={candidate}
        candidates={template.candidates}
        roleTitle={roleTitle}
        companyName={companyName}
        mailbox={template.mailbox}
        step={step}
        stepNumber={stepIndex + 1}
        test={state.preview.test}
        onSelectCandidate={(id) => dispatch({ type: "selectCandidate", id })}
        onSendTest={() => void sendTest(candidate.id)}
      />
    </div>
  );
}
