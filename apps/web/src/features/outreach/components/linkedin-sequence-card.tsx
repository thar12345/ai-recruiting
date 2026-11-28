"use client";

import { useActionState, useId, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import {
  campaignVariableNames,
  renderLinkedInSequenceCopy,
  linkedInConnectionNoteMaximumCharacters,
} from "@provena/domain";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  saveLinkedInSequenceAction,
  reviewLinkedInSequenceAction,
} from "../linkedin-sequence-actions";
import {
  idleLinkedInSequenceState,
  idleLinkedInReviewState,
  type LinkedInSequenceData,
  type LinkedInVersionView,
} from "../linkedin-sequence-view";

function SequenceForm({
  roleId,
  data,
  roleTitle,
  companyName,
  archived,
  restore,
}: {
  roleId: string;
  data: Extract<LinkedInSequenceData, { status: "ready" }>;
  roleTitle: string;
  companyName: string;
  archived: boolean;
  restore?: LinkedInVersionView;
}) {
  const t = useTranslations("Product.Outreach.linkedin");
  const current =
    restore ??
    data.view.versions.find(
      (version) => version.id === data.view.currentVersionId,
    );
  const [connectionNote, setConnectionNote] = useState(
    current?.connectionNote ?? "",
  );
  const [recruitingMessage, setRecruitingMessage] = useState(
    current?.recruitingMessage ?? "",
  );
  const [committedCopy, setCommittedCopy] = useState({
    connectionNote: current?.connectionNote ?? "",
    recruitingMessage: current?.recruitingMessage ?? "",
  });
  const [idempotencyKey, setIdempotencyKey] = useState(() =>
    crypto.randomUUID(),
  );
  const [revision, setRevision] = useState({
    versionId: data.view.currentVersionId,
    lockVersion: data.view.lockVersion,
  });
  const [state, action, pending] = useActionState(
    async (previous: typeof idleLinkedInSequenceState, form: FormData) => {
      const result = await saveLinkedInSequenceAction(previous, form);
      if (result.status === "success") {
        setRevision({
          versionId: result.versionId,
          lockVersion: result.lockVersion,
        });
        setCommittedCopy({ connectionNote, recruitingMessage });
      }
      return result;
    },
    idleLinkedInSequenceState,
  );
  const id = useId();
  const dirty =
    !restore &&
    (connectionNote !== committedCopy.connectionNote ||
      recruitingMessage !== committedCopy.recruitingMessage);
  const rendered = renderLinkedInSequenceCopy(
    { connectionNote, recruitingMessage },
    {
      "{first_name}": t("sampleFirstName"),
      "{sender_first_name}":
        data.view.sender?.firstName ?? t("sampleSenderFirstName"),
      "{sender_title}": data.view.sender
        ? data.view.sender.title
        : t("sampleSenderTitle"),
      "{role_title}": roleTitle,
      "{company_name}": companyName,
    },
  );
  const validationMessages = rendered.ok
    ? []
    : rendered.refusals.map((refusal) => {
        const field =
          refusal.field === "connectionNote" ? t("note") : t("message");
        if (refusal.code === "too_long")
          return t("fieldLength", {
            field,
            count: String(refusal.characterCount),
            maximum: String(refusal.maximumCharacters),
          });
        if (refusal.code === "empty") return t("fieldEmpty", { field });
        if ("token" in refusal)
          return t("fieldToken", { field, token: refusal.token });
        return t("fieldPlainText", { field });
      });
  // The sample values stand in for real names and titles, so the count is an
  // estimate; admission measures each candidate's rendered note.
  const noteLength = rendered.ok
    ? rendered.copy.connectionNote.length
    : connectionNote.length;
  const previewRole = connectionNote || recruitingMessage ? "alert" : undefined;
  const previewHint =
    connectionNote || recruitingMessage ? t("validation") : t("emptyPreview");
  const submitLabel = pending
    ? t("saving")
    : restore
      ? t("confirmRestore")
      : t("save");
  return (
    <form
      action={action}
      className="flex flex-col gap-4"
      data-outreach-dirty={dirty}
      data-outreach-mutation
      aria-busy={pending}
    >
      <input type="hidden" name="roleId" value={roleId} />
      <input
        type="hidden"
        name="currentVersionId"
        value={revision.versionId ?? ""}
      />
      <input
        type="hidden"
        name="lockVersion"
        value={revision.lockVersion ?? ""}
      />
      <input type="hidden" name="idempotencyKey" value={idempotencyKey} />
      <input
        type="hidden"
        name="restoredFromVersionId"
        value={restore?.id ?? ""}
      />
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-note`}>{t("note")}</Label>
        <Textarea
          id={`${id}-note`}
          name="connectionNote"
          value={connectionNote}
          onChange={(event) => {
            setConnectionNote(event.target.value);
            setIdempotencyKey(crypto.randomUUID());
          }}
          disabled={pending || archived || !!restore}
          required
          aria-describedby={`${id}-note-count ${id}-variables`}
        />
        <p id={`${id}-note-count`} className="text-xs text-muted-foreground">
          {t("noteCount", {
            count: String(noteLength),
            maximum: String(linkedInConnectionNoteMaximumCharacters),
          })}
        </p>
        {restore && (
          <input type="hidden" name="connectionNote" value={connectionNote} />
        )}
      </div>
      <div className="flex flex-col gap-2">
        <Label htmlFor={`${id}-message`}>{t("message")}</Label>
        <Textarea
          id={`${id}-message`}
          name="recruitingMessage"
          value={recruitingMessage}
          onChange={(event) => {
            setRecruitingMessage(event.target.value);
            setIdempotencyKey(crypto.randomUUID());
          }}
          disabled={pending || archived || !!restore}
          required
        />
        {restore && (
          <input
            type="hidden"
            name="recruitingMessage"
            value={recruitingMessage}
          />
        )}
      </div>
      <p id={`${id}-variables`} className="text-sm text-muted-foreground">
        {t("variables", {
          variables: campaignVariableNames.map((name) => name).join(", "),
        })}
      </p>
      <section
        aria-label={t("preview")}
        className="flex flex-col gap-2 rounded-lg border p-3"
      >
        <h4 className="text-sm font-medium">{t("preview")}</h4>
        <p className="text-sm text-muted-foreground">
          {t("previewDescription")}
        </p>
        {rendered.ok ? (
          <>
            <p className="text-sm font-medium">{t("note")}</p>
            <p className="text-sm break-words whitespace-pre-wrap">
              {rendered.copy.connectionNote}
            </p>
            <p className="text-sm font-medium">{t("message")}</p>
            <p className="text-sm break-words whitespace-pre-wrap">
              {rendered.copy.recruitingMessage}
            </p>
          </>
        ) : (
          <p className="text-sm" role={previewRole}>
            {previewHint}
            {connectionNote || recruitingMessage
              ? validationMessages.map((message, index) => (
                  <span className="block" key={index}>
                    {message}
                  </span>
                ))
              : null}
          </p>
        )}
      </section>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.code}`)}
        </p>
      )}
      {state.status === "success" && (
        <p role="status" className="text-sm">
          {t("saved")}
        </p>
      )}
      {restore && <p className="text-sm">{t("restoreConfirm")}</p>}
      <Button
        type="submit"
        disabled={
          pending ||
          archived ||
          !rendered.ok ||
          (state.status === "success" &&
            state.idempotencyKey === idempotencyKey)
        }
      >
        {submitLabel}
      </Button>
    </form>
  );
}

function ClientReview({
  data,
  roleId,
  archived,
}: {
  data: Extract<LinkedInSequenceData, { status: "ready" }>;
  roleId: string;
  archived: boolean;
}) {
  const t = useTranslations("Product.Outreach.linkedin");
  const [state, action, pending] = useActionState(
    reviewLinkedInSequenceAction,
    idleLinkedInReviewState,
  );
  const [confirmed, setConfirmed] = useState(false);
  const current = data.view.versions.find(
    (version) => version.id === data.view.currentVersionId,
  );
  const previous = data.view.reviewedVersion;
  const sender = data.view.sender;
  const reviewed =
    data.view.currentVersionId !== null &&
    data.view.currentVersionId === data.view.reviewedVersionId;
  const reviewLabel = reviewed
    ? t("reviewed")
    : data.view.reviewedVersionId
      ? t("staleReview")
      : t("needsReview");
  if (!sender)
    return (
      <div className="rounded-lg border p-3">
        <p className="text-sm font-medium">{reviewLabel}</p>
        <p className="text-sm text-muted-foreground">{t("senderRequired")}</p>
      </div>
    );
  return (
    <form
      action={action}
      className="flex flex-col gap-3 rounded-lg border p-3"
      data-outreach-mutation
      aria-busy={pending}
    >
      <p className="text-sm font-medium">{reviewLabel}</p>
      <p className="text-sm">
        {t("sender", { name: sender.firstName, title: sender.title ?? "" })}
      </p>
      {previous && !reviewed && (
        <>
          <p className="text-sm">{t("reviewDiff")}</p>
          <h4 className="text-sm font-medium">{t("previousCopy")}</h4>
          <p className="text-sm break-words whitespace-pre-wrap">
            {previous.connectionNote}
          </p>
          <p className="text-sm break-words whitespace-pre-wrap">
            {previous.recruitingMessage}
          </p>
        </>
      )}
      {current && !reviewed && (
        <>
          <h4 className="text-sm font-medium">{t("currentCopy")}</h4>
          <p className="text-sm break-words whitespace-pre-wrap">
            {current.connectionNote}
          </p>
          <p className="text-sm break-words whitespace-pre-wrap">
            {current.recruitingMessage}
          </p>
        </>
      )}
      <input type="hidden" name="roleId" value={roleId} />
      <input
        type="hidden"
        name="versionId"
        value={data.view.currentVersionId ?? ""}
      />
      <input
        type="hidden"
        name="lockVersion"
        value={data.view.lockVersion ?? ""}
      />
      <input type="hidden" name="senderContextId" value={sender.id} />
      {!reviewed && (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox
            checked={confirmed}
            onCheckedChange={setConfirmed}
            disabled={pending || archived || !current}
          />
          {t("attest")}
        </label>
      )}
      {!reviewed && (
        <Button
          type="submit"
          disabled={!confirmed || pending || archived || !current}
        >
          {t("confirmReview")}
        </Button>
      )}
      {state.status === "error" && (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${state.code}`)}
        </p>
      )}
      {state.status === "success" && (
        <p role="status" className="text-sm">
          {t("reviewRecorded")}
        </p>
      )}
    </form>
  );
}

export function LinkedInSequenceCard({
  data,
  roleId,
  roleTitle,
  companyName,
  archived = false,
}: {
  data: LinkedInSequenceData;
  roleId: string;
  roleTitle: string;
  companyName: string;
  archived?: boolean;
}) {
  const t = useTranslations("Product.Outreach.linkedin");
  const format = useFormatter();
  const [restore, setRestore] = useState<LinkedInVersionView | undefined>();
  const unavailableLabel =
    data.status === "unavailable" ? t("unavailable") : t("missing");
  if (data.status !== "ready")
    return (
      <Alert>
        <AlertDescription>{unavailableLabel}</AlertDescription>
      </Alert>
    );

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle>
            <h3>{t("title")}</h3>
          </CardTitle>
          <Sheet>
            <SheetTrigger render={<Button variant="outline" />}>
              {t("history")}
            </SheetTrigger>
            <SheetContent className="overflow-y-auto">
              <SheetHeader>
                <SheetTitle>{t("history")}</SheetTitle>
                <SheetDescription>{t("historyDescription")}</SheetDescription>
              </SheetHeader>
              <div className="flex flex-col gap-4 p-4">
                {data.view.versions.length === 0 && (
                  <p className="text-sm">{t("emptyHistory")}</p>
                )}
                {data.view.versions.map((version) => (
                  <article
                    className="flex flex-col gap-2 rounded-lg border p-3"
                    key={version.id}
                  >
                    <h4 className="text-sm font-medium">
                      {t("version", { number: String(version.versionNumber) })}
                    </h4>
                    <p className="text-xs text-muted-foreground">
                      {t("author", {
                        name: version.authorName ?? t("unknownAuthor"),
                        date: format.dateTime(new Date(version.createdAt), {
                          dateStyle: "medium",
                          timeStyle: "short",
                        }),
                      })}
                    </p>
                    <p className="text-xs">
                      {version.origin === "restored"
                        ? t("restored")
                        : t("edited")}
                    </p>
                    {version.id === data.view.currentVersionId && (
                      <p className="text-xs">{t("current")}</p>
                    )}
                    {version.id === data.view.reviewedVersionId && (
                      <p className="text-xs">{t("reviewed")}</p>
                    )}
                    <p className="text-sm font-medium">{t("note")}</p>
                    <p className="text-sm break-words whitespace-pre-wrap">
                      {version.connectionNote}
                    </p>
                    <p className="text-sm font-medium">{t("message")}</p>
                    <p className="text-sm break-words whitespace-pre-wrap">
                      {version.recruitingMessage}
                    </p>
                    <Button
                      variant="outline"
                      disabled={
                        archived || version.id === data.view.currentVersionId
                      }
                      onClick={() => setRestore(version)}
                    >
                      {t("restore")}
                    </Button>
                    {restore?.id === version.id && (
                      <SequenceForm
                        key={version.id}
                        roleId={roleId}
                        data={data}
                        roleTitle={roleTitle}
                        companyName={companyName}
                        archived={archived}
                        restore={version}
                      />
                    )}
                  </article>
                ))}
                {data.view.hasMore && (
                  <p className="text-sm text-muted-foreground">
                    {t("truncated")}
                  </p>
                )}
              </div>
            </SheetContent>
          </Sheet>
        </div>
        <CardDescription>{t("description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Alert>
          <AlertDescription>{t("noteAllowance")}</AlertDescription>
        </Alert>
        <SequenceForm
          key={data.view.currentVersionId ?? "empty"}
          roleId={roleId}
          data={data}
          roleTitle={roleTitle}
          companyName={companyName}
          archived={archived}
        />
        <p className="text-sm text-muted-foreground">{t("futureVersions")}</p>
        <ClientReview
          key={`${data.view.currentVersionId}-${data.view.sender?.id}`}
          data={data}
          roleId={roleId}
          archived={archived}
        />
      </CardContent>
    </Card>
  );
}
