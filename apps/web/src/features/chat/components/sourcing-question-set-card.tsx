"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Separator } from "@/components/ui/separator";
import { Textarea } from "@/components/ui/textarea";
import { SourcingQuestionSetQuestion } from "@/features/chat/components/sourcing-question-set-question";
import { saveSourcingBriefCardAnswersAction } from "@/features/chat/sourcing-brief-actions";
import type { SaveSourcingBriefAnswerCode } from "@/features/chat/sourcing-brief-action-state";
import {
  useSourcingBriefContext,
  useSourcingBriefPreview,
} from "@/features/chat/sourcing-brief-context";
import { useSourcingBriefSummary } from "@/features/chat/sourcing-brief-summary";
import {
  answeredCount,
  editStates,
  planSend,
  recommendedStates,
  valueFromBrief,
  valueFromState,
  type AnswerValue,
  type QuestionState,
  type SendPlan,
  type SummaryRow,
} from "@/features/chat/sourcing-question-card-answers";
import type { SourcingQuestionCardModel } from "@/features/chat/tool-result-view-model";

const errorKey = {
  conflict: "error.conflict",
  invalid: "error.invalid",
  not_found: "error.notFound",
  role_brain_not_ready: "error.roleBrainNotReady",
  turn_running: "error.turnRunning",
  unavailable: "error.unavailable",
} as const satisfies Record<SaveSourcingBriefAnswerCode, string>;

/**
 * A card of up to three questions, each with a recommended answer already
 * pressed. While the brief waits on this card it is one form: change any answer,
 * press Skip or Not sure on a question, add a note, and send everything with one
 * Send answers. Code saves every pick in one new version of the brief as the
 * Member's own, then one short message tells the agent to carry on; the note is
 * the only free text and goes to the agent in that message. Sent, the card
 * collapses to "Your answers", which Edit opens again: the picks it opens with
 * are what the brief holds, only questions the Member changed are sent, and a
 * changed choice reaches the agent in words, because only the agent can record
 * an answer code cannot build from the card. Tab moves between a question's
 * groups and the arrow keys move inside one, Space toggles, Enter on Send sends,
 * Ctrl+Enter in the note sends and Escape cancels an edit.
 */
export function SourcingQuestionSetCard({
  model,
  onSend,
  sendDisabled,
}: Readonly<{
  model: SourcingQuestionCardModel;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Chat.sourcingBrief");
  const format = useFormatter();
  const context = useSourcingBriefContext();
  const preview = useSourcingBriefPreview();
  const summarise = useSourcingBriefSummary();
  const [states, setStates] = useState<readonly QuestionState[]>(() =>
    recommendedStates(model.questions),
  );
  const [baseline, setBaseline] = useState<readonly QuestionState[] | null>(
    null,
  );
  const [editing, setEditing] = useState(false);
  const [note, setNote] = useState("");
  const [noteOpen, setNoteOpen] = useState(false);
  const [error, setError] = useState<SaveSourcingBriefAnswerCode | null>(null);
  const [sent, setSent] = useState<readonly SummaryRow[] | null>(null);
  const [pending, startTransition] = useTransition();
  const noteId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (sent !== null) headingRef.current?.focus();
  }, [sent]);

  // Opening an edit moves focus to the first control, so Escape reaches the
  // form; closing one without sending returns focus to the Edit button.
  useEffect(() => {
    if (editing) {
      formRef.current?.querySelector<HTMLElement>("button")?.focus();
    } else if (wasEditing.current && sent === null) {
      editButtonRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing, sent]);

  const forThisRole = context !== null && context.roleId === model.roleId;
  const waitingOnThis =
    forThisRole &&
    context.brief.pendingQuestion?.kind === "card" &&
    context.brief.pendingQuestion.toolCallId === model.toolCallId;
  // Only the design-system specimens preview a card as a form. On a chat page a
  // card with no brief to answer into offers no way to answer.
  const canSave = forThisRole && context.canAnswer;
  const readOnly = forThisRole && !context.canAnswer;
  const active =
    !readOnly && (editing || waitingOnThis || preview) && sent === null;
  const disabled = pending || sendDisabled;
  const optional = !model.questions.some((question) => question.required);

  const startEdit = () => {
    if (sent === null && context !== null) {
      const opened = editStates(model.questions, context.brief);
      setStates(opened);
      setBaseline(opened);
    } else {
      setBaseline(states);
    }
    setError(null);
    setSent(null);
    setEditing(true);
  };

  const messageFor = (plan: SendPlan, firstSend: boolean): string => {
    const { words } = plan;
    const trimmed = note.trim();
    if (firstSend) {
      return trimmed === ""
        ? t("question.card.sentMessage")
        : t("question.card.sentMessageWithNote", { note: trimmed });
    }
    if (plan.answers.length === 0 && words.length === 0) {
      return t("question.card.noteMessage", { note: trimmed });
    }
    if (words.length === 0) {
      return trimmed === ""
        ? t("question.card.editSavedMessage")
        : t("question.card.editSavedMessageWithNote", { note: trimmed });
    }
    const changes = format.list(
      words.map((change) => t("question.card.changeLine", change)),
      { type: "conjunction" },
    );
    return trimmed === ""
      ? t("question.card.editMessage", { changes })
      : t("question.card.editMessageWithNote", { changes, note: trimmed });
  };

  const submit = () => {
    setError(null);
    const firstSend = !editing || baseline === null;
    const plan = planSend(model.questions, states, firstSend ? null : baseline);
    if (
      !firstSend &&
      plan.answers.length === 0 &&
      plan.words.length === 0 &&
      note.trim() === ""
    ) {
      setEditing(false);
      return;
    }
    const message = messageFor(plan, firstSend);
    // `saved` is whether code stored the answers. An edit that only tells the
    // agent a changed choice, or adds a note, stores nothing, so the summary
    // then reads the stored brief and never calls those answers saved.
    const finish = (saved: boolean) => {
      onSend(message);
      setSent(
        saved
          ? model.questions.map((question, index) => ({
              itemKey: question.itemKey,
              text: question.text,
              value: valueFromState(
                question,
                states[index] ?? { extras: [], flag: null, picks: [] },
              ),
            }))
          : null,
      );
      setEditing(false);
      setNote("");
      setNoteOpen(false);
    };
    if (!canSave || context === null) {
      finish(true);
      return;
    }
    if (plan.answers.length === 0) {
      finish(false);
      return;
    }
    const form = new FormData();
    form.set(
      "answers",
      JSON.stringify({ answers: plan.answers, toolCallId: model.toolCallId }),
    );
    form.set("conversationId", context.conversationId);
    form.set("expectedVersion", String(context.versionNumber));
    form.set("roleId", context.roleId);
    startTransition(async () => {
      const state = await saveSourcingBriefCardAnswersAction(form);
      if (state.status === "saved") finish(true);
      else setError(state.code);
    });
  };

  const answerText = (value: AnswerValue): string => {
    switch (value.kind) {
      case "answered":
        return t("question.card.answeredValue");
      case "line":
        return value.text;
      case "list":
        return format.list([...value.values], { type: "conjunction" });
      case "noAnswer":
        return t("question.card.noAnswer");
      case "notSure":
        return t("question.card.notSureAnswer");
      case "skipped":
        return t("question.card.skipped");
    }
  };

  if (!active) {
    const briefRows: readonly SummaryRow[] | null = forThisRole
      ? model.questions.map((question) => ({
          itemKey: question.itemKey,
          text: question.text,
          value: valueFromBrief(question, context.brief, (key) =>
            summarise(key, context.brief),
          ),
        }))
      : null;
    const settled =
      forThisRole &&
      model.questions.some(
        (question) => context.brief.items[question.itemKey].status !== "open",
      );
    const rows = sent ?? briefRows;
    const answeredAny = sent !== null || settled;
    const editable = canSave && answeredAny;

    if (rows === null || !answeredAny) {
      return (
        <Card className="min-w-0 px-3" size="sm">
          <h2
            className="type-reading font-semibold"
            ref={headingRef}
            tabIndex={-1}
          >
            {t("question.card.title")}
          </h2>
          <p className="type-body text-muted-foreground">
            {waitingOnThis ? t("question.waiting") : t("question.notWaiting")}
          </p>
          <ul className="flex flex-col gap-1">
            {model.questions.map((question, index) => (
              <li className="type-reading break-words" key={question.itemKey}>
                {t("question.card.numbered", {
                  number: index + 1,
                  question: question.text,
                })}
              </li>
            ))}
          </ul>
        </Card>
      );
    }

    return (
      <Card className="min-w-0 px-3" size="sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            className="type-reading font-semibold"
            ref={headingRef}
            tabIndex={-1}
          >
            {t("question.card.summaryTitle")}
          </h2>
          <div className="flex items-center gap-2">
            <Badge size="lg" variant="secondary">
              {t("question.card.saved")}
            </Badge>
            {editable ? (
              <Button
                aria-label={t("question.card.edit")}
                disabled={disabled}
                onClick={startEdit}
                ref={editButtonRef}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("question.editLabel")}
              </Button>
            ) : null}
          </div>
        </div>
        <ul className="flex flex-col gap-1">
          {rows.map((row) => (
            <li className="type-reading break-words" key={row.itemKey}>
              <span className="font-semibold">{row.text}</span>{" "}
              <span className="text-muted-foreground">
                {answerText(row.value)}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    );
  }

  return (
    <Card className="min-w-0 px-3" size="sm">
      <form
        className="flex min-w-0 flex-col gap-3"
        onKeyDown={(event) => {
          if (event.key === "Escape" && editing) {
            event.preventDefault();
            setEditing(false);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) submit();
        }}
        ref={formRef}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="type-reading font-semibold">
            {t("question.card.title")}
          </h2>
          {optional ? (
            <Badge size="lg" variant="secondary">
              {t("question.optional")}
            </Badge>
          ) : null}
        </div>
        <p className="type-reading text-muted-foreground">
          {t("question.card.intro")}
        </p>
        <Separator />
        {model.questions.map((question, index) => (
          <div className="flex min-w-0 flex-col gap-3" key={question.itemKey}>
            <SourcingQuestionSetQuestion
              disabled={disabled}
              index={index}
              onChange={(next) =>
                setStates((all) =>
                  all.map((state, at) => (at === index ? next : state)),
                )
              }
              question={question}
              required={question.required}
              state={states[index] ?? { extras: [], flag: null, picks: [] }}
            />
            <Separator />
          </div>
        ))}

        <Collapsible onOpenChange={setNoteOpen} open={noteOpen}>
          <CollapsibleTrigger
            render={<Button size="sm" type="button" variant="ghost" />}
          >
            {t("question.card.noteToggle")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <Field className="pt-2">
              <FieldLabel htmlFor={`${noteId}`}>
                {t("question.card.noteLabel")}
              </FieldLabel>
              <Textarea
                aria-describedby={`${noteId}-hint`}
                disabled={disabled}
                id={`${noteId}`}
                onChange={(event) => setNote(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.ctrlKey || event.metaKey)
                  ) {
                    event.preventDefault();
                    if (!disabled) submit();
                  }
                }}
                rows={2}
                value={note}
              />
              <FieldDescription id={`${noteId}-hint`}>
                {t("question.card.noteHint")}
              </FieldDescription>
            </Field>
          </CollapsibleContent>
        </Collapsible>

        {error === null ? null : (
          <p className="type-body text-destructive" role="alert">
            {t(`question.${errorKey[error]}`)}
          </p>
        )}
        {sendDisabled ? (
          <p className="type-body text-muted-foreground">
            {t("question.turnRunning")}
          </p>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            aria-live="polite"
            className="type-reading text-muted-foreground"
            role="status"
          >
            {t("question.card.answered", {
              answered: answeredCount(states),
              total: model.questions.length,
            })}
          </p>
          <div className="flex items-center gap-2">
            {editing ? (
              <Button
                className="min-h-11 lg:min-h-0"
                disabled={pending}
                onClick={() => setEditing(false)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t("question.cancel")}
              </Button>
            ) : null}
            <Button
              className="min-h-11 lg:min-h-0"
              disabled={disabled}
              size="sm"
              type="submit"
            >
              {t("question.card.send")}
            </Button>
          </div>
        </div>
      </form>
    </Card>
  );
}
