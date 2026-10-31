"use client";

import { useActionState, useId, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { LoaderCircleIcon } from "lucide-react";

import type { SourcingChatTurnComponent } from "@provena/application";
import {
  maximumSourcingChatAnswerTextLength,
  type SourcingChatAnswer,
} from "@provena/contracts";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  idleSourcingChatAnswerActionState,
  type SourcingChatAnswerActionErrorCode,
  type SourcingChatAnswerActionState,
} from "@/features/roles/sourcing-action-state";
import { answerSourcingChatQuestionsAction } from "@/features/roles/sourcing-actions";

import { useSourcingPollHold } from "../sourcing-status-poller";

type QuestionOptionsComponent = Extract<
  SourcingChatTurnComponent,
  { kind: "question_options" }
>;

const answerErrorKeys = {
  "answers-invalid": "components.questionOptions.errors.answersInvalid",
  "invalid-request": "components.questionOptions.errors.invalidRequest",
  "not-found": "components.questionOptions.errors.notFound",
  "question-turn-stale": "components.questionOptions.errors.questionTurnStale",
  "role-brain-not-approved":
    "components.questionOptions.errors.roleBrainNotApproved",
  "role-locked": "components.questionOptions.errors.roleLocked",
  "turn-in-flight": "components.questionOptions.errors.turnInFlight",
  unavailable: "components.questionOptions.errors.unavailable",
} as const satisfies Record<SourcingChatAnswerActionErrorCode, string>;

/** What the Member has said about one question: a chosen option or their own
 * words, never both. */
type Choice = Readonly<{ optionId: string | null; text: string }>;

function answerOf(
  questionId: string,
  choice: Choice,
): SourcingChatAnswer | null {
  const text = choice.text.trim();
  if (text !== "") return { optionId: null, questionId, text };
  if (choice.optionId !== null) {
    return { optionId: choice.optionId, questionId, text: null };
  }
  return null;
}

/**
 * The agent's clarifying questions: one radio group per question, an optional
 * input for the Member's own words, and one Send answers. Choosing an option
 * clears the typed words and typing clears the option, so each answer is one
 * or the other. Enter in any field sends. The answers are posted as the ids and
 * words the Member chose; the request door resolves them against the stored
 * questions, so a stale bundle is refused rather than trusted.
 */
export function QuestionOptions({
  component,
  roleId,
  sendDisabled,
  threadId,
  turnId,
}: Readonly<{
  component: QuestionOptionsComponent;
  roleId: string;
  sendDisabled: boolean;
  threadId: string;
  turnId: string;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const idPrefix = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [choices, setChoices] = useState<Readonly<Record<string, Choice>>>(() =>
    Object.fromEntries(
      component.questions.map((question) => [
        question.id,
        { optionId: question.defaultOptionId, text: "" },
      ]),
    ),
  );
  const [state, formAction, isPending] = useActionState(
    (previous: SourcingChatAnswerActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return answerSourcingChatQuestionsAction(previous, formData);
    },
    idleSourcingChatAnswerActionState,
  );
  useSourcingPollHold(isPending);

  const answers = component.questions.map((question) =>
    answerOf(question.id, choices[question.id] ?? { optionId: null, text: "" }),
  );
  const complete = answers.every((answer) => answer !== null);
  const disabled = sendDisabled || isPending;

  return (
    <form
      action={formAction}
      className="flex flex-col gap-4"
      onKeyDown={(event) => {
        const target = event.target as HTMLElement;
        if (
          event.key !== "Enter" ||
          event.shiftKey ||
          target.closest("button[type='submit']") !== null
        ) {
          return;
        }
        event.preventDefault();
        if (complete && !disabled) formRef.current?.requestSubmit();
      }}
      ref={formRef}
    >
      <input name="answers" type="hidden" value={JSON.stringify(answers)} />
      <input name="questionTurnId" type="hidden" value={turnId} />
      <input name="roleId" type="hidden" value={roleId} />
      <input name="threadId" type="hidden" value={threadId} />
      {component.questions.map((question) => {
        const choice = choices[question.id] ?? { optionId: null, text: "" };
        const textId = `${idPrefix}-${question.id}-text`;
        return (
          <FieldSet className="gap-2" disabled={disabled} key={question.id}>
            <FieldLegend className="mb-0 type-body font-medium" variant="label">
              {question.prompt}
            </FieldLegend>
            <RadioGroup
              className="flex flex-wrap gap-2"
              disabled={disabled}
              onValueChange={(next) =>
                setChoices((current) => ({
                  ...current,
                  [question.id]: { optionId: String(next), text: "" },
                }))
              }
              value={choice.optionId ?? ""}
            >
              {question.options.map((option) => (
                <Label
                  className="min-h-11 max-w-full cursor-pointer rounded-full border border-input bg-background px-3 py-1.5 leading-snug font-normal has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-data-checked:border-primary has-data-checked:bg-primary/5 lg:min-h-8"
                  key={option.id}
                >
                  <RadioGroupItem value={option.id} />
                  <span className="min-w-0 break-words">{option.label}</span>
                </Label>
              ))}
            </RadioGroup>
            {question.allowFreeText ? (
              <Input
                aria-label={t("components.questionOptions.freeTextLabel", {
                  question: question.prompt,
                })}
                className="h-11 lg:h-8"
                id={textId}
                maxLength={maximumSourcingChatAnswerTextLength}
                onChange={(event) => {
                  const text = event.target.value;
                  setChoices((current) => ({
                    ...current,
                    [question.id]: {
                      // Words replace the option; clearing them puts back the
                      // agent's default, so a question is never left empty by
                      // a field the Member only touched.
                      optionId:
                        text.trim() === "" ? question.defaultOptionId : null,
                      text,
                    },
                  }));
                }}
                placeholder={t(
                  "components.questionOptions.freeTextPlaceholder",
                )}
                value={choice.text}
              />
            ) : null}
          </FieldSet>
        );
      })}
      {state.status === "error" ? (
        <Alert role="alert" variant="destructive">
          <AlertDescription>{t(answerErrorKeys[state.code])}</AlertDescription>
        </Alert>
      ) : null}
      <div>
        <Button
          className="min-h-11 w-full sm:w-auto lg:min-h-0"
          disabled={disabled || !complete}
          type="submit"
        >
          {isPending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          ) : null}
          {isPending
            ? t("components.questionOptions.submitting")
            : t("components.questionOptions.submit")}
        </Button>
      </div>
    </form>
  );
}
