"use client";

import { useId, type FormEvent } from "react";

import { useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  FileTextIcon,
  InfoIcon,
  LoaderCircleIcon,
  TriangleAlertIcon,
  UploadIcon,
} from "lucide-react";

import type { RoleTranscriptExtractionRefusal } from "@provena/application";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ChatLink } from "@/features/chat/components/chat-link";
import type { RoleTranscriptContextValue } from "@/features/chat/role-transcript-context";
import {
  roleBrainFailureMessageKey,
  type RoleBrainExtractionKind,
} from "@/features/chat/role-brain-status-contract";
import type { ChatRoleTranscriptErrorCode } from "@/features/chat/role-transcript-action-state";
import type { RoleTranscriptRequestModel } from "@/features/chat/tool-result-view-model";
import type { RoleBrainExtractionWatch } from "@/features/chat/use-role-brain-extraction-watch";
import Link from "next/link";

export type RoleTranscriptInputMethod = "paste" | "upload";

const pasteMethod = "paste" satisfies RoleTranscriptInputMethod;
const uploadMethod = "upload" satisfies RoleTranscriptInputMethod;

/** Where the card is, from the Member's first look to the end of the extraction. */
export type RoleTranscriptCardPhase =
  | Readonly<{ error: ChatRoleTranscriptErrorCode | null; kind: "editing" }>
  | Readonly<{ kind: "submitting" }>
  | Readonly<{
      extraction: RoleBrainExtractionKind;
      kind: "added";
      /** Another extraction of the same transcript is being started. */
      retrying: boolean;
      versionNumber: number;
      watch: RoleBrainExtractionWatch;
    }>
  | Readonly<{
      code: RoleTranscriptExtractionRefusal;
      kind: "not_started";
      versionNumber: number;
    }>;

export type RoleTranscriptCardViewProps = Readonly<{
  access: RoleTranscriptContextValue["access"];
  /** A message of the Member's own to start from; null offers no such button. */
  canUsePrompt: boolean;
  fileName: string | null;
  method: RoleTranscriptInputMethod;
  model: RoleTranscriptRequestModel;
  onFileChange: (file: File | null) => void;
  onMethodChange: (method: RoleTranscriptInputMethod) => void;
  onRetry: () => void;
  onSubmit: () => void;
  onTextChange: (text: string) => void;
  onUsePrompt: () => void;
  phase: RoleTranscriptCardPhase;
  text: string;
}>;

const notStartedKey = {
  conflict: "status.notStartedConflict",
  forbidden: "status.notStartedUnavailable",
  not_found: "status.notStartedUnavailable",
  unavailable: "status.notStartedUnavailable",
} as const satisfies Record<RoleTranscriptExtractionRefusal, string>;

function OpenRoleLink({
  model,
  variant,
}: Readonly<{
  model: RoleTranscriptRequestModel;
  variant: "outline" | "ghost";
}>) {
  const t = useTranslations("Product.Chat.toolResult.roleTranscript");
  return (
    <Link
      aria-label={t("openRoleLabel", { title: model.title })}
      className={buttonVariants({ size: "sm", variant })}
      href={model.roleHref}
    >
      {t("openRole")}
    </Link>
  );
}

function SubmitError({
  code,
}: Readonly<{ code: ChatRoleTranscriptErrorCode }>) {
  const t = useTranslations("Product.Chat.toolResult.roleTranscript");
  const tRole = useTranslations("Product.Role.overview.transcript");
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("errors.title")}</AlertTitle>
      <AlertDescription>
        {code === "conversation_unavailable"
          ? t("errors.conversationUnavailable")
          : tRole(`errors.${code}`)}
      </AlertDescription>
    </Alert>
  );
}

function ExtractionStatus({
  model,
  onRetry,
  phase,
}: Readonly<{
  model: RoleTranscriptRequestModel;
  onRetry: () => void;
  phase: Extract<RoleTranscriptCardPhase, { kind: "added" }>;
}>) {
  const t = useTranslations("Product.Chat.toolResult.roleTranscript");
  const tBrain = useTranslations("Product.Role.overview.brain");
  const { extraction, retrying, versionNumber, watch } = phase;

  if (watch.phase === "failed") {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("status.failedTitle")}</AlertTitle>
        <AlertDescription>
          <p>
            {tBrain(roleBrainFailureMessageKey(extraction, watch.errorCode))}
          </p>
          <p>{t("status.failedHint", { version: versionNumber })}</p>
        </AlertDescription>
        <div className="col-start-2 flex flex-wrap items-center gap-2 pt-1.5">
          <Button
            aria-busy={retrying}
            disabled={retrying}
            onClick={onRetry}
            size="sm"
            type="button"
            variant="outline"
          >
            {retrying ? t("status.retrying") : t("status.retry")}
          </Button>
          <OpenRoleLink model={model} variant="ghost" />
        </div>
      </Alert>
    );
  }

  if (watch.phase === "done" || watch.phase === "done_refinement") {
    return (
      <Alert variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertDescription>
          {watch.phase === "done"
            ? t("status.doneGeneration", { count: watch.itemCount })
            : t("status.doneRefinement", { count: watch.changeCount })}
        </AlertDescription>
        <div className="col-start-2 pt-1.5">
          <OpenRoleLink model={model} variant="outline" />
        </div>
      </Alert>
    );
  }

  if (
    watch.phase === "superseded" ||
    watch.phase === "stalled" ||
    watch.phase === "connection_lost"
  ) {
    const key =
      watch.phase === "superseded"
        ? "status.superseded"
        : watch.phase === "stalled"
          ? "status.stalled"
          : "status.connectionLost";
    return (
      <Alert variant="info">
        <InfoIcon aria-hidden="true" />
        <AlertDescription>{t(key)}</AlertDescription>
        <div className="col-start-2 pt-1.5">
          <OpenRoleLink model={model} variant="outline" />
        </div>
      </Alert>
    );
  }

  const extractingKey =
    extraction === "generation"
      ? ("status.extractingGeneration" as const)
      : ("status.extractingRefinement" as const);
  return (
    <p
      className="flex items-center gap-2 type-body text-muted-foreground"
      role="status"
    >
      <LoaderCircleIcon
        aria-hidden="true"
        className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
      />
      {t(extractingKey, { version: versionNumber })}
    </p>
  );
}

/**
 * The transcript card, drawn for the state it is in. It holds no state of its
 * own: the container owns the text, the file, the keys and the poll, so every
 * state can be drawn from props alone.
 */
export function RoleTranscriptCardView({
  access,
  canUsePrompt,
  fileName,
  method,
  model,
  onFileChange,
  onMethodChange,
  onRetry,
  onSubmit,
  onTextChange,
  onUsePrompt,
  phase,
  text,
}: RoleTranscriptCardViewProps) {
  const t = useTranslations("Product.Chat.toolResult.roleTranscript");
  const fieldId = useId();
  const submitting = phase.kind === "submitting";
  const formOpen = phase.kind === "editing" || submitting;
  const canSubmit = method === "paste" ? text.trim() !== "" : fileName !== null;

  function changeMethod(value: unknown) {
    onMethodChange(value === uploadMethod ? uploadMethod : pasteMethod);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!submitting && canSubmit) onSubmit();
  }

  return (
    <Card
      aria-label={t("label")}
      className="min-w-0 px-3"
      role="group"
      size="sm"
    >
      <div className="flex flex-col gap-1">
        <p className="type-label text-muted-foreground">{t("label")}</p>
        <ChatLink
          className="w-fit type-card-title font-semibold break-words text-primary"
          href={model.roleHref}
        >
          {t("roleLine", { company: model.company.name, title: model.title })}
        </ChatLink>
        <p className="type-caption text-muted-foreground">
          {model.mode === "extract" ? t("introExtract") : t("introRefine")}
        </p>
      </div>

      {access === "owner" ? null : (
        <p className="type-caption text-muted-foreground" role="status">
          {access === "not_owner" ? t("notOwner") : t("chatArchived")}
        </p>
      )}

      {access === "owner" && formOpen ? (
        <form className="flex min-w-0 flex-col gap-3" onSubmit={handleSubmit}>
          <Tabs onValueChange={changeMethod} value={method}>
            <TabsList aria-label={t("inputMethodLabel")}>
              <TabsTrigger disabled={submitting} value="paste">
                {t("methods.paste")}
              </TabsTrigger>
              <TabsTrigger disabled={submitting} value="upload">
                {t("methods.upload")}
              </TabsTrigger>
            </TabsList>
            <TabsContent className="pt-3" value="paste">
              <Field>
                <FieldLabel htmlFor={`${fieldId}-text`}>
                  {t("pasteLabel")}
                </FieldLabel>
                <Textarea
                  aria-describedby={`${fieldId}-text-help`}
                  className="max-h-72 min-h-32"
                  disabled={submitting}
                  id={`${fieldId}-text`}
                  onChange={(event) => onTextChange(event.target.value)}
                  placeholder={t("pastePlaceholder")}
                  value={text}
                />
                <FieldDescription id={`${fieldId}-text-help`}>
                  {t("pasteHelp")}
                </FieldDescription>
              </Field>
              {canUsePrompt ? (
                <div className="flex flex-col items-start gap-1 pt-3">
                  <Button
                    disabled={submitting}
                    onClick={onUsePrompt}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t("usePrompt")}
                  </Button>
                  <p className="type-caption text-muted-foreground">
                    {t("usePromptHelp")}
                  </p>
                </div>
              ) : null}
            </TabsContent>
            <TabsContent className="pt-3" value="upload">
              <Field>
                <FieldLabel htmlFor={`${fieldId}-file`}>
                  {t("uploadLabel")}
                </FieldLabel>
                <Input
                  accept=".txt,text/plain,.md,text/markdown,.vtt,text/vtt"
                  aria-describedby={`${fieldId}-file-help`}
                  disabled={submitting}
                  id={`${fieldId}-file`}
                  onChange={(event) =>
                    onFileChange(event.target.files?.[0] ?? null)
                  }
                  type="file"
                />
                <FieldDescription id={`${fieldId}-file-help`}>
                  {t("uploadHelp")}
                </FieldDescription>
              </Field>
            </TabsContent>
          </Tabs>
          <p className="type-caption text-muted-foreground">{t("privacy")}</p>
          <Button
            aria-busy={submitting}
            className="self-start"
            disabled={submitting || !canSubmit}
            type="submit"
          >
            {method === "paste" ? (
              <FileTextIcon aria-hidden="true" data-icon="inline-start" />
            ) : (
              <UploadIcon aria-hidden="true" data-icon="inline-start" />
            )}
            {submitting
              ? t("submitting")
              : model.mode === "extract"
                ? t("submitExtract")
                : t("submitRefine")}
          </Button>
          {phase.kind === "editing" && phase.error !== null ? (
            <SubmitError code={phase.error} />
          ) : null}
        </form>
      ) : null}

      {phase.kind === "added" ? (
        <ExtractionStatus model={model} onRetry={onRetry} phase={phase} />
      ) : null}

      {phase.kind === "not_started" ? (
        <Alert variant="warning">
          <TriangleAlertIcon aria-hidden="true" />
          <AlertTitle>{t("status.notStartedTitle")}</AlertTitle>
          <AlertDescription>
            {t(notStartedKey[phase.code], { version: phase.versionNumber })}
          </AlertDescription>
          <div className="col-start-2 flex flex-wrap items-center gap-2 pt-1.5">
            {phase.code === "conflict" ? null : (
              <Button
                onClick={onRetry}
                size="sm"
                type="button"
                variant="outline"
              >
                {t("status.retry")}
              </Button>
            )}
            <OpenRoleLink model={model} variant="ghost" />
          </div>
        </Alert>
      ) : null}
    </Card>
  );
}
