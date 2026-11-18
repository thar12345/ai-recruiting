"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  useSourcingBriefContext,
  useSourcingBriefPreview,
} from "@/features/chat/sourcing-brief-context";
import { saveSourcingBriefAnswerAction } from "@/features/chat/sourcing-brief-actions";
import type {
  SaveSourcingBriefAnswerCode,
  SourcingBriefAnswerMode,
} from "@/features/chat/sourcing-brief-action-state";
import {
  briefItemMessageKey,
  useSourcingBriefSummary,
} from "@/features/chat/sourcing-brief-summary";
import type { SourcingQuestionItemModel } from "@/features/chat/tool-result-view-model";

const errorKey = {
  conflict: "error.conflict",
  invalid: "error.invalid",
  not_found: "error.notFound",
  role_brain_not_ready: "error.roleBrainNotReady",
  turn_running: "error.turnRunning",
  unavailable: "error.unavailable",
} as const satisfies Record<SaveSourcingBriefAnswerCode, string>;

const quantifiers = ["current", "any"] as const;
type Quantifier = (typeof quantifiers)[number];
const quantifierDefault: Quantifier = "any";

function isQuantifier(value: unknown): value is Quantifier {
  return quantifiers.some((quantifier) => quantifier === value);
}

/** The items an "any" answer is a real answer to. */
const itemsWithAny = new Set([
  "excluded_companies",
  "location",
  "seniority",
  "target_companies",
]);

/**
 * One question about one brief item, the form the agent asked before question
 * cards. While the brief is waiting on this very
 * question the card is a small form: pick suggestions, or answer in words, or say
 * "any", or skip an optional item. An answer code can build exactly (companies a
 * lookup returned, "any", a skip) is saved by a web action as the Member's own
 * and then announced to the agent in a short message; any other answer is sent
 * to the agent as the Member's message, which records it. Once the item is
 * answered the card collapses to one line with an Edit button that opens the
 * form again. Every control is a native or base control, so the keyboard works:
 * Tab moves between them, Space or Enter toggles a suggestion, Enter on a button
 * presses it, Ctrl+Enter in the text sends and Escape cancels an edit.
 */
export function SourcingItemQuestionCard({
  model,
  onSend,
  sendDisabled,
}: Readonly<{
  model: SourcingQuestionItemModel;
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>) {
  const t = useTranslations("Product.Chat.sourcingBrief");
  const context = useSourcingBriefContext();
  const preview = useSourcingBriefPreview();
  const summarise = useSourcingBriefSummary();
  const fieldId = useId();
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<readonly string[]>([]);
  const [text, setText] = useState("");
  const [quantifier, setQuantifier] = useState<Quantifier>(quantifierDefault);
  const [error, setError] = useState<SaveSourcingBriefAnswerCode | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const sentRef = useRef<HTMLParagraphElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (sent !== null) sentRef.current?.focus();
  }, [sent]);

  // Opening an edit moves focus into the form, so Escape reaches it; closing one
  // without sending returns focus to the Edit button the Member came from.
  useEffect(() => {
    if (editing) {
      formRef.current
        ?.querySelector<HTMLElement>("button, input, textarea")
        ?.focus();
    } else if (wasEditing.current && sent === null) {
      editButtonRef.current?.focus();
    }
    wasEditing.current = editing;
  }, [editing, sent]);

  const itemKey = model.itemKey;
  const title = t(`item.${briefItemMessageKey[itemKey]}`);
  const forThisRole = context !== null && context.roleId === model.roleId;
  const item = forThisRole ? context.brief.items[itemKey] : null;
  const waitingOnThis =
    forThisRole &&
    context.brief.pendingQuestion?.kind === "item" &&
    context.brief.pendingQuestion.toolCallId === model.toolCallId &&
    item?.status === "open";
  // Only the design-system specimens preview a card as a form. On a chat page a
  // card with no brief to answer into offers no way to answer.
  const canSave = forThisRole && context.canAnswer;
  const readOnly = forThisRole && !context.canAnswer;
  const active =
    !readOnly && (editing || waitingOnThis || preview) && sent === null;
  const isCompanyItem =
    itemKey === "target_companies" || itemKey === "excluded_companies";
  const companyChoices = model.suggestions.filter(
    (suggestion) => suggestion.providerCompanyId !== null,
  );
  const disabled = pending || sendDisabled;

  const submit = (mode: SourcingBriefAnswerMode | "words", words: string) => {
    setError(null);
    const finish = (message: string, shown: string) => {
      onSend(message);
      setSent(shown);
      setEditing(false);
    };
    const messageFor = (key: "answerMessage" | "editMessage", answer: string) =>
      t(`question.${key}`, { answer, item: title });
    const talk = (answer: string) =>
      finish(
        messageFor(editing ? "editMessage" : "answerMessage", answer),
        answer,
      );

    if (mode === "words") {
      talk(words);
      return;
    }
    const answerText =
      mode === "any"
        ? t("question.any")
        : mode === "skip"
          ? t("question.skip")
          : words;
    const message =
      mode === "any"
        ? t("question.anyMessage", { item: title })
        : mode === "skip"
          ? t("question.skipMessage", { item: title })
          : messageFor(editing ? "editMessage" : "answerMessage", words);
    if (!canSave || context === null) {
      finish(message, answerText);
      return;
    }
    const form = new FormData();
    form.set("companyIds", JSON.stringify(mode === "companies" ? picked : []));
    form.set("conversationId", context.conversationId);
    form.set("expectedVersion", String(context.versionNumber));
    form.set("itemKey", itemKey);
    form.set("mode", mode);
    form.set("quantifier", quantifier);
    form.set("roleId", context.roleId);
    startTransition(async () => {
      const state = await saveSourcingBriefAnswerAction(form);
      if (state.status === "saved") finish(message, answerText);
      else setError(state.code);
    });
  };

  const onSubmit = () => {
    const words = text.trim();
    if (isCompanyItem && picked.length > 0 && words === "" && canSave) {
      const names = companyChoices
        .filter((suggestion) =>
          picked.includes(suggestion.providerCompanyId ?? ""),
        )
        .map((suggestion) => suggestion.label)
        .join(", ");
      submit("companies", names);
      return;
    }
    const chosen = isCompanyItem
      ? companyChoices
          .filter((suggestion) =>
            picked.includes(suggestion.providerCompanyId ?? ""),
          )
          .map((suggestion) => suggestion.label)
      : [...picked];
    const answer = [...chosen, words].filter((part) => part !== "").join("; ");
    if (answer !== "") submit("words", answer);
  };

  if (!active) {
    const summary =
      item !== null && item.status !== "open" && context !== null
        ? summarise(itemKey, context.brief)
        : null;
    const status =
      sent !== null
        ? t("question.sent", { answer: sent })
        : item === null || item.status === "open"
          ? waitingOnThis
            ? t("question.waiting")
            : t("question.notWaiting")
          : t(`status.${item.status}`);
    return (
      <Card className="min-w-0 px-3" size="sm">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="type-reading font-medium">{title}</span>
          <p
            className="type-body break-words text-muted-foreground"
            ref={sentRef}
            tabIndex={-1}
          >
            {status}
          </p>
          {canSave &&
          item !== null &&
          item.status !== "open" &&
          sent === null ? (
            <Button
              aria-label={t("question.edit", { item: title })}
              disabled={disabled}
              onClick={() => setEditing(true)}
              ref={editButtonRef}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t("question.editLabel")}
            </Button>
          ) : null}
        </div>
        {summary === null ? null : (
          <p className="type-body break-words text-foreground">{summary}</p>
        )}
      </Card>
    );
  }

  return (
    <Card className="min-w-0 px-3" size="sm">
      <form
        className="flex min-w-0 flex-col gap-3"
        ref={formRef}
        onKeyDown={(event) => {
          if (event.key === "Escape" && editing) {
            event.preventDefault();
            setEditing(false);
          }
        }}
        onSubmit={(event) => {
          event.preventDefault();
          if (!disabled) onSubmit();
        }}
      >
        <FieldSet className="min-w-0">
          <FieldLegend
            className="flex flex-wrap items-center gap-2"
            variant="label"
          >
            <span>{title}</span>
            <Badge size="lg" variant="secondary">
              {model.required ? t("question.required") : t("question.optional")}
            </Badge>
          </FieldLegend>
          <p className="type-body text-muted-foreground">
            {t("question.progress", {
              number: model.progress.questionNumber,
              total: model.progress.aboutTotal,
            })}
          </p>
          <p className="type-reading break-words">{model.whyAsking}</p>

          {model.suggestions.length === 0 ? null : (
            <ToggleGroup
              aria-label={t("question.suggestionsLabel", { item: title })}
              className="flex-wrap"
              disabled={disabled}
              multiple
              onValueChange={(next) => setPicked(next.map(String))}
              size="sm"
              value={[...picked]}
              variant="outline"
            >
              {model.suggestions.map((suggestion) => (
                <ToggleGroupItem
                  className="h-auto min-h-8 max-w-full whitespace-normal"
                  key={suggestion.providerCompanyId ?? suggestion.label}
                  value={suggestion.providerCompanyId ?? suggestion.label}
                >
                  {suggestion.label}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          )}

          {isCompanyItem && companyChoices.length > 0 ? (
            <FieldSet>
              <FieldLegend variant="label">
                {t("question.quantifierLabel")}
              </FieldLegend>
              <RadioGroup
                disabled={disabled}
                onValueChange={(next) =>
                  setQuantifier(isQuantifier(next) ? next : quantifierDefault)
                }
                value={quantifier}
              >
                {quantifiers.map((option) => (
                  <Field key={option} orientation="horizontal">
                    <RadioGroupItem
                      aria-labelledby={`${fieldId}-quantifier-${option}-label`}
                      id={`${fieldId}-quantifier-${option}`}
                      value={option}
                    />
                    <FieldContent>
                      <FieldLabel
                        htmlFor={`${fieldId}-quantifier-${option}`}
                        id={`${fieldId}-quantifier-${option}-label`}
                      >
                        {t(`question.quantifier.${option}`)}
                      </FieldLabel>
                    </FieldContent>
                  </Field>
                ))}
              </RadioGroup>
            </FieldSet>
          ) : null}

          <Field>
            <FieldLabel htmlFor={`${fieldId}-text`}>
              {t("question.freeTextLabel")}
            </FieldLabel>
            <Textarea
              aria-describedby={`${fieldId}-hint`}
              disabled={disabled}
              id={`${fieldId}-text`}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                  event.preventDefault();
                  if (!disabled) onSubmit();
                }
              }}
              rows={2}
              value={text}
            />
            <FieldDescription id={`${fieldId}-hint`}>
              {t("question.freeTextHint")}
            </FieldDescription>
          </Field>
        </FieldSet>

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

        <div className="flex flex-wrap items-center gap-2">
          <Button
            className="min-h-11 lg:min-h-0"
            disabled={disabled || (picked.length === 0 && text.trim() === "")}
            size="sm"
            type="submit"
          >
            {t("question.submit")}
          </Button>
          {itemsWithAny.has(itemKey) ? (
            <Button
              className="min-h-11 lg:min-h-0"
              disabled={disabled}
              onClick={() => submit("any", "")}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("question.any")}
            </Button>
          ) : null}
          {model.skippable ? (
            <Button
              className="min-h-11 lg:min-h-0"
              disabled={disabled}
              onClick={() => submit("skip", "")}
              size="sm"
              type="button"
              variant="outline"
            >
              {t("question.skip")}
            </Button>
          ) : null}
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
        </div>
      </form>
    </Card>
  );
}
