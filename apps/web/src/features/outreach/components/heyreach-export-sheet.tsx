"use client";

import { useActionState, useEffect, useMemo, useState } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";
import {
  CheckCircle2Icon,
  CircleAlertIcon,
  DownloadIcon,
  LoaderCircleIcon,
  UploadIcon,
} from "lucide-react";

import type { HeyReachExportScope } from "@provena/domain";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { createHeyReachExportAction } from "../heyreach-export-actions";
import type { HeyReachExportActionState } from "../heyreach-export-state";
import {
  parseHeyReachExportPreview,
  type HeyReachExportPreview,
} from "../heyreach-export-preview";
import { loadHeyReachExportPreviewAction } from "../heyreach-export-preview-actions";
import type {
  MembersExportView,
  MembersOptionalView,
} from "../members-view-model";

/**
 * `screens.md` §E, PS33-PS38a. One deliberate export, and the files it has
 * already written.
 *
 * The scope is stated rather than chosen: the protected candidate snapshot the
 * sheet reads on open *is* the population the command writes, so the count on
 * the button is the number of CSV rows and never a page total. Exporting moves
 * nobody -- it records who went to HeyReach and changes no membership state --
 * and PS35 says so beside the action rather than in help text nobody opens.
 */

/** Caller-supplied facts. The sheet assembles the words; the caller has none. */
export type HeyReachExportSheetScope =
  | Readonly<{ kind: "campaign" }>
  | Readonly<{ kind: "export"; exportId: string }>
  | Readonly<{ kind: "batch"; batchId: string; confirmedAt: string }>
  | Readonly<{
      kind: "member";
      membershipId: string;
      fullName: string;
      bounced: boolean;
    }>;

const idleExportState: HeyReachExportActionState = { status: "idle" };

const definiteFailureKeys = {
  invalid_request: "failure.invalidRequest",
  idempotency_conflict: "failure.idempotencyConflict",
  role_not_found: "failure.roleNotFound",
  actor_forbidden: "failure.actorForbidden",
  stale_selection: "failure.staleSelection",
  nothing_to_export: "failure.nothingToExport",
  export_too_large: "failure.tooLarge",
  precommit_unavailable: "failure.precommitUnavailable",
  upload_unavailable: "failure.uploadUnavailable",
} as const;

function SkippedNames({
  members,
}: Readonly<{
  members: readonly Readonly<{ membershipId: string; fullName: string }>[];
}>) {
  const t = useTranslations("Product.Outreach.members.export");
  if (members.length === 0) return null;
  return (
    <ul className="flex list-none flex-col gap-1 p-0">
      {members.map((member) => (
        <li className="break-words" key={member.membershipId}>
          {t("result.skipped", { name: member.fullName })}
        </li>
      ))}
    </ul>
  );
}

function ExportSubmit({
  count,
  disabled,
  unconfirmed,
}: Readonly<{ count: number; disabled: boolean; unconfirmed: boolean }>) {
  const t = useTranslations("Product.Outreach.members.export");
  const { pending } = useFormStatus();
  return (
    <Button disabled={disabled || pending} type="submit">
      {pending ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
          data-icon="inline-start"
        />
      ) : (
        <UploadIcon aria-hidden="true" data-icon="inline-start" />
      )}
      {pending
        ? t("submitting")
        : unconfirmed
          ? t("retryUnconfirmed")
          : t("submit", { count })}
    </Button>
  );
}

function DownloadExport({
  ariaLabel,
  exportId,
  label,
  roleId,
}: Readonly<{
  ariaLabel?: string;
  exportId: string;
  label: string;
  roleId: string;
}>) {
  return (
    <Button
      aria-label={ariaLabel}
      nativeButton={false}
      // The route reads the stored artifact and names the attachment from
      // protected persisted facts. A plain document request keeps the response
      // out of the client router, and re-requesting it writes nothing (E4, E8).
      render={<a href={`/roles/${roleId}/outreach/exports/${exportId}`} />}
      // `nativeButton={false}` would otherwise leave the anchor announced as a
      // button; this is a document request, and it reads as the link it is.
      role="link"
      size="sm"
      variant="outline"
    >
      <DownloadIcon aria-hidden="true" data-icon="inline-start" />
      {label}
    </Button>
  );
}

/** PS36/PS38/PS38a. What the attempt settled as, in the words for that outcome. */
function ExportResult({
  roleId,
  state,
}: Readonly<{ roleId: string; state: HeyReachExportActionState }>) {
  const t = useTranslations("Product.Outreach.members.export");

  if (state.status === "exported")
    return (
      <Alert aria-live="polite" role="status" variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertTitle>
          {t("result.counts", {
            exported: state.rowCount,
            skipped: state.skipped.length,
          })}
        </AlertTitle>
        <AlertDescription>
          <div className="flex flex-col gap-2">
            <SkippedNames members={state.skipped} />
            {state.skipped.length > 0 ? <p>{t("result.skipsStay")}</p> : null}
            <div>
              <DownloadExport
                exportId={state.exportId}
                label={t("result.download")}
                roleId={roleId}
              />
            </div>
          </div>
        </AlertDescription>
      </Alert>
    );
  if (state.status !== "error") return null;

  // PS38a. An unconfirmed outcome is not a failure: a commit may have landed,
  // so the sheet never says nothing was exported and never retires the key.
  if (state.code === "export_outcome_unknown")
    return (
      <Alert aria-live="assertive" role="alert" variant="warning">
        <CircleAlertIcon aria-hidden="true" />
        <AlertTitle>{t("unconfirmed.title")}</AlertTitle>
        <AlertDescription>{t("unconfirmed.description")}</AlertDescription>
      </Alert>
    );

  return (
    <Alert aria-live="assertive" role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("failure.title")}</AlertTitle>
      <AlertDescription>
        <div className="flex flex-col gap-2">
          <p>{t(definiteFailureKeys[state.code])}</p>
          <SkippedNames members={state.skipped} />
        </div>
      </AlertDescription>
    </Alert>
  );
}

/** PS33/PS33a. Who is in this export, stated before it is taken. */
function ExportScopeReading({
  preview,
  scope,
}: Readonly<{
  preview: HeyReachExportPreview;
  scope: HeyReachExportSheetScope;
}>) {
  const t = useTranslations("Product.Outreach.members.export");
  const format = useFormatter();

  if (preview.outcome === "unavailable")
    return (
      <Alert aria-live="polite" role="alert" variant="destructive">
        <CircleAlertIcon aria-hidden="true" />
        <AlertDescription>{t("previewUnavailable")}</AlertDescription>
      </Alert>
    );

  const exportable = preview.candidates.filter(
    (candidate) => candidate.kind === "exportable",
  );
  const skipped = preview.candidates.length - exportable.length;
  return (
    <div className="flex flex-col gap-3">
      <p className="font-medium">
        {scope.kind === "campaign"
          ? t("scope.campaign", { count: exportable.length })
          : scope.kind === "batch"
            ? t("scope.batch", {
                count: exportable.length,
                date: format.dateTime(new Date(scope.confirmedAt), {
                  dateStyle: "medium",
                  timeZone: "UTC",
                }),
              })
            : scope.kind === "export"
              ? t("scope.export", { count: exportable.length })
              : t("scope.member", { name: scope.fullName })}
      </p>

      {/* PS33a. A bounced member was reachable once, so a second channel is a
          decision rather than a consequence, and the sheet says why. */}
      {scope.kind === "member" && scope.bounced ? (
        <p className="text-muted-foreground">{t("scope.bouncedNote")}</p>
      ) : null}

      {preview.candidates.length > 0 &&
      (scope.kind !== "member" || skipped > 0) ? (
        <ul className="flex list-none flex-col gap-1 p-0">
          {preview.candidates.map((candidate) => (
            <li className="break-words" key={candidate.membershipId}>
              {candidate.kind === "exportable"
                ? candidate.fullName
                : t("scope.noUrl", { name: candidate.fullName })}
            </li>
          ))}
        </ul>
      ) : null}

      {exportable.length === 0 ? (
        <p className="text-muted-foreground">
          {skipped > 0 ? t("noneWithUrl") : t("alreadyExported")}
        </p>
      ) : null}
    </div>
  );
}

/** PS37. Every file this Role has written, newest first. */
function PastExports({
  exports,
  roleId,
}: Readonly<{
  exports: MembersOptionalView<readonly MembersExportView[]>;
  roleId: string;
}>) {
  const t = useTranslations("Product.Outreach.members.export");
  const format = useFormatter();
  return (
    <section className="flex flex-col gap-2 border-t pt-4">
      <h3 className="type-label font-medium">{t("past.title")}</h3>
      {exports.status === "unavailable" ? (
        <p className="text-muted-foreground">{t("past.unavailable")}</p>
      ) : exports.value.length === 0 ? (
        <p className="text-muted-foreground">{t("past.empty")}</p>
      ) : (
        <ul className="flex list-none flex-col gap-3 p-0">
          {exports.value.map((item) => {
            const date = format.dateTime(new Date(item.createdAt), {
              dateStyle: "medium",
              timeStyle: "short",
              timeZone: "UTC",
            });
            return (
              <li className="flex flex-col gap-1 break-words" key={item.id}>
                <span>
                  {item.createdByName === null
                    ? t("past.lineUnattributed", { count: item.rowCount, date })
                    : t("past.line", {
                        count: item.rowCount,
                        date,
                        name: item.createdByName,
                      })}
                </span>
                <div>
                  <DownloadExport
                    ariaLabel={t("past.download", { date })}
                    exportId={item.id}
                    label={t("past.downloadLabel")}
                    roleId={roleId}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function HeyReachExportSheet({
  exports,
  roleId,
  scope,
  triggerLabel,
}: Readonly<{
  exports: MembersOptionalView<readonly MembersExportView[]>;
  roleId: string;
  scope: HeyReachExportSheetScope;
  triggerLabel: string;
}>) {
  const t = useTranslations("Product.Outreach.members.export");
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<HeyReachExportPreview | null>(null);
  // A settled outcome belongs to the attempt that produced it. Reopening the
  // sheet is a fresh decision about whoever is still awaiting export, so the
  // result is cleared -- but an unconfirmed one is not settled, and PS38a keeps
  // it, and its key, until a replay can say what happened.
  const [showResult, setShowResult] = useState(true);
  // PS38a. One key per attempt, retired only by an outcome the command could
  // observe. An unconfirmed attempt keeps its key so a retry replays the export
  // that may already have committed rather than writing a second one.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );

  const [state, exportAction] = useActionState(
    async (previous: HeyReachExportActionState, formData: FormData) => {
      const result = await createHeyReachExportAction(previous, formData);
      if (!(
        result.status === "error" && result.code === "export_outcome_unknown"
      ))
        setIdempotencyKey(crypto.randomUUID());
      setShowResult(true);
      return result;
    },
    idleExportState,
  );

  const targetId =
    scope.kind === "batch"
      ? scope.batchId
      : scope.kind === "export"
        ? scope.exportId
        : scope.kind === "member"
          ? scope.membershipId
          : null;
  const exportScope = useMemo<HeyReachExportScope>(
    () =>
      targetId === null
        ? { kind: "campaign" }
        : scope.kind === "batch"
          ? { kind: "batch", batchId: targetId }
          : scope.kind === "export"
            ? { kind: "export", exportId: targetId }
            : { kind: "member", membershipId: targetId },
    [scope.kind, targetId],
  );

  // The population is read when the sheet opens, so the count on the button is
  // the one the command will write rather than one carried from the last time
  // the tab rendered. A response that no longer answers the scope asked for is
  // discarded rather than shown against the wrong people.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const expected = { roleId, scope: exportScope };
    void loadHeyReachExportPreviewAction(expected).then((result) => {
      if (!cancelled) setPreview(parseHeyReachExportPreview(result, expected));
    });
    return () => {
      cancelled = true;
    };
  }, [exportScope, open, roleId]);

  const exportable =
    preview?.outcome === "loaded"
      ? preview.candidates.filter(
          (candidate) => candidate.kind === "exportable",
        ).length
      : 0;
  const unconfirmed =
    state.status === "error" && state.code === "export_outcome_unknown";

  return (
    <Sheet
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        // Reopening re-reads: the tab revalidates around this sheet, and a
        // population read the last time it was open would be stale.
        setPreview(null);
        if (nextOpen) setShowResult(unconfirmed);
      }}
      open={open}
    >
      {/* Every entry point sits inside the Members card, which is asserted to
          contain its controls at 320px with doubled text. `Button` is
          `whitespace-nowrap` by default, so a label this long has to be allowed
          to wrap the way the refresher beside it already does. */}
      <SheetTrigger
        render={
          <Button
            className="h-auto min-h-7 max-w-full min-w-0 py-1 whitespace-normal"
            size="sm"
            variant="outline"
          />
        }
      >
        <UploadIcon aria-hidden="true" data-icon="inline-start" />
        <span className="min-w-0 break-words">{triggerLabel}</span>
      </SheetTrigger>

      <SheetContent className="w-full sm:max-w-xl" closeLabel={t("close")}>
        <SheetHeader>
          <SheetTitle>
            {scope.kind === "member" ? t("titleMember") : t("title")}
          </SheetTitle>
          <SheetDescription>{t("description")}</SheetDescription>
        </SheetHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-4 px-4 pb-4">
            {showResult ? <ExportResult roleId={roleId} state={state} /> : null}

            {preview === null ? (
              <p aria-live="polite" className="text-muted-foreground">
                {t("loading")}
              </p>
            ) : (
              <ExportScopeReading preview={preview} scope={scope} />
            )}

            {/* PS34. The columns, in the order the file writes them. */}
            <p className="type-caption text-muted-foreground">
              {t("formatNote")}
            </p>

            <form action={exportAction} className="flex flex-col gap-2">
              <input name="roleId" type="hidden" value={roleId} />
              <input
                name="scope"
                type="hidden"
                value={JSON.stringify(exportScope)}
              />
              <input
                name="idempotencyKey"
                readOnly
                type="hidden"
                value={idempotencyKey}
              />
              <div>
                <ExportSubmit
                  count={exportable}
                  // A settled export has written its file; a second one is a
                  // fresh decision taken from a reopened sheet, not a second
                  // press of the button that already succeeded.
                  disabled={
                    (state.status === "exported" && showResult) ||
                    (exportable === 0 && !unconfirmed)
                  }
                  unconfirmed={unconfirmed}
                />
              </div>
              {/* PS35. Said beneath the action, before it is taken. */}
              <p className="type-caption text-muted-foreground">
                {t("movesNobody")}
              </p>
            </form>

            <PastExports exports={exports} roleId={roleId} />
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
