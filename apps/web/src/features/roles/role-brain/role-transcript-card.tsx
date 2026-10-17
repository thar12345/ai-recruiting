"use client";

import { useActionState } from "react";

import { useFormatter, useTranslations } from "next-intl";
import { CheckCircle2Icon, FileTextIcon, UploadIcon } from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import {
  pasteRoleTranscriptAction,
  uploadRoleTranscriptAction,
} from "@/features/roles/role-brain/transcript-actions";
import {
  idleTranscriptActionState,
  type TranscriptActionState,
} from "@/features/roles/role-brain/transcript-action-state";

export type RoleTranscriptView = Readonly<{
  capturedAt: string;
  kind: "intake" | "weekly_sync";
  lineCount: number;
  lines: readonly Readonly<{
    id: string;
    lineNumber: number;
    speakerLabel: string | null;
    startedOffsetMs: number | null;
    text: string;
  }>[];
  mediaType: string | null;
  sourceKind: "granola_paste" | "granola_upload";
  transcriptId: string;
  versionNumber: number;
}>;

type RoleTranscriptCardProps = Readonly<{
  pasteIdempotencyKey: string;
  readOnly?: boolean;
  roleId: string;
  transcripts: readonly RoleTranscriptView[];
  uploadIdempotencyKey: string;
}>;

function ActionFeedback({ state }: Readonly<{ state: TranscriptActionState }>) {
  const t = useTranslations("Product.Role.overview.transcript");
  if (state.status === "idle") return null;
  if (state.status === "success") {
    return (
      <Alert variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertTitle>{t("success.title")}</AlertTitle>
        <AlertDescription>
          {t("success.description", { version: state.versionNumber })}
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertTitle>{t("errors.title")}</AlertTitle>
      <AlertDescription>{t(`errors.${state.code}`)}</AlertDescription>
    </Alert>
  );
}

function millisecondsLabel(value: number): string {
  const totalSeconds = Math.floor(value / 1_000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}

export function RoleTranscriptCard({
  pasteIdempotencyKey,
  readOnly = false,
  roleId,
  transcripts,
  uploadIdempotencyKey,
}: RoleTranscriptCardProps) {
  const t = useTranslations("Product.Role.overview.transcript");
  const format = useFormatter();
  const [pasteState, pasteAction, pastePending] = useActionState(
    pasteRoleTranscriptAction,
    idleTranscriptActionState,
  );
  const [uploadState, uploadAction, uploadPending] = useActionState(
    uploadRoleTranscriptAction,
    idleTranscriptActionState,
  );

  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{t("title")}</CardTitle>
        <CardDescription>{t("liveDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {readOnly ? (
          <p className="rounded-lg border p-3 text-muted-foreground">
            {t("archivedNote")}
          </p>
        ) : (
          <Tabs defaultValue="paste">
            <TabsList aria-label={t("inputMethodLabel")}>
              <TabsTrigger value="paste">{t("methods.paste")}</TabsTrigger>
              <TabsTrigger value="upload">{t("methods.upload")}</TabsTrigger>
            </TabsList>
            <TabsContent value="paste" className="pt-3">
              <form action={pasteAction} className="flex flex-col gap-3">
                <input type="hidden" name="roleId" value={roleId} />
                <input
                  type="hidden"
                  name="idempotencyKey"
                  value={pasteIdempotencyKey}
                />
                <Field>
                  <FieldLabel htmlFor="role-intake-transcript-text">
                    {t("pasteLabel")}
                  </FieldLabel>
                  <Textarea
                    id="role-intake-transcript-text"
                    name="transcriptText"
                    placeholder={t("pastePlaceholder")}
                    className="min-h-32"
                    required
                    disabled={pastePending}
                  />
                  <FieldDescription>{t("pasteHelp")}</FieldDescription>
                </Field>
                <Button
                  type="submit"
                  className="self-start"
                  disabled={pastePending}
                >
                  <FileTextIcon data-icon="inline-start" aria-hidden="true" />
                  {pastePending ? t("saving") : t("savePaste")}
                </Button>
                <div aria-live="polite">
                  <ActionFeedback state={pasteState} />
                </div>
              </form>
            </TabsContent>
            <TabsContent value="upload" className="pt-3">
              <form action={uploadAction} className="flex flex-col gap-3">
                <input type="hidden" name="roleId" value={roleId} />
                <input
                  type="hidden"
                  name="idempotencyKey"
                  value={uploadIdempotencyKey}
                />
                <Field>
                  <FieldLabel htmlFor="role-intake-transcript-file">
                    {t("uploadLabel")}
                  </FieldLabel>
                  <Input
                    id="role-intake-transcript-file"
                    name="transcriptFile"
                    type="file"
                    accept=".txt,text/plain,.md,text/markdown,.vtt,text/vtt"
                    required
                    disabled={uploadPending}
                  />
                  <FieldDescription>{t("uploadHelp")}</FieldDescription>
                </Field>
                <Button
                  type="submit"
                  className="self-start"
                  disabled={uploadPending}
                >
                  <UploadIcon data-icon="inline-start" aria-hidden="true" />
                  {uploadPending ? t("uploading") : t("saveUpload")}
                </Button>
                <div aria-live="polite">
                  <ActionFeedback state={uploadState} />
                </div>
              </form>
            </TabsContent>
          </Tabs>
        )}

        <section
          aria-labelledby="role-transcript-history-title"
          className="flex flex-col gap-3"
        >
          <div>
            <h2
              id="role-transcript-history-title"
              className="font-heading type-card-title font-semibold"
            >
              {t("history.title")}
            </h2>
            <p className="text-muted-foreground">{t("history.description")}</p>
          </div>
          {transcripts.length === 0 ? (
            <p className="rounded-lg border p-3 text-muted-foreground">
              {t("history.empty")}
            </p>
          ) : (
            <ol className="flex flex-col gap-2" aria-label={t("history.label")}>
              {transcripts.map((transcript) => (
                <li key={transcript.transcriptId}>
                  <details className="rounded-lg border p-3">
                    <summary className="cursor-pointer font-semibold focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none">
                      {t("history.summary", {
                        date: format.dateTime(
                          new Date(transcript.capturedAt),
                          "shortDate",
                        ),
                        lines: transcript.lineCount,
                        version: transcript.versionNumber,
                      })}
                      <Badge variant="outline" className="ml-2">
                        {t(`kinds.${transcript.kind}`)}
                      </Badge>
                      <Badge variant="secondary" className="ml-2">
                        {transcript.sourceKind === "granola_paste"
                          ? t("sources.paste")
                          : t("sources.upload")}
                      </Badge>
                    </summary>
                    <ol
                      className="mt-3 flex max-h-80 flex-col gap-2 overflow-auto border-t pt-3"
                      aria-label={t("history.linesLabel", {
                        version: transcript.versionNumber,
                      })}
                    >
                      {transcript.lines.map((line) => (
                        <li
                          key={line.id}
                          className="grid grid-cols-[3rem_minmax(0,1fr)] gap-2 rounded-md p-1 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                          tabIndex={0}
                          aria-label={t("history.lineLabel", {
                            line: line.lineNumber,
                          })}
                        >
                          <span
                            className="text-muted-foreground"
                            aria-hidden="true"
                          >
                            {line.startedOffsetMs === null
                              ? line.lineNumber
                              : millisecondsLabel(line.startedOffsetMs)}
                          </span>
                          <span>
                            {line.speakerLabel === null ? null : (
                              <strong>
                                {t("history.speaker", {
                                  speaker: line.speakerLabel,
                                })}
                              </strong>
                            )}
                            {line.text}
                          </span>
                        </li>
                      ))}
                    </ol>
                  </details>
                </li>
              ))}
            </ol>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
