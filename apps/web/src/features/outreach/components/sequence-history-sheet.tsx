"use client";

import { useActionState, useEffect, useState } from "react";
import { useFormStatus } from "react-dom";
import { useFormatter, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

import {
  CheckCircle2Icon,
  CircleAlertIcon,
  HistoryIcon,
  LoaderCircleIcon,
  RotateCcwIcon,
} from "lucide-react";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import {
  campaignBodyClassName,
  campaignBodyContent,
} from "@/features/outreach/components/campaign-body-content";
import {
  idleSequenceHistoryState,
  idleSequenceMutationState,
  type SequenceHistoryState,
  type SequenceMutationState,
} from "@/features/outreach/sequence-action-state";
import {
  loadCampaignSequenceHistoryAction,
  restoreCampaignSequenceVersionAction,
} from "@/features/outreach/sequence-actions";
import type {
  CampaignSequenceHistoryEntryView,
  CampaignSequenceView,
} from "@/features/outreach/sequence-view-model";
import { campaignVersionHistoryLimit } from "@provena/application";

/**
 * `screens.md` SC20-SC22. Every version the sequence has had, readable and
 * restorable.
 *
 * This is what makes redrafting safe: a CPL who dislikes what a redraft
 * produced is one confirmation away from the copy they had. `campaign_versions`
 * is immutable and nothing deletes a row, so the list is complete by
 * construction and there is no deleted state to render.
 *
 * Restoring appends rather than rewinds -- it writes the chosen version's copy
 * as a new version on top of the current one -- so SC22 says that, and says
 * that the client review tick goes with it, before anything is written.
 */

const originKeys = Object.freeze({
  agent_drafted: "agentDrafted",
  cpl_edited: "cplEdited",
  restored: "restored",
} as const satisfies Readonly<
  Record<CampaignSequenceHistoryEntryView["origin"], string>
>);

function HistoryFeedback({
  state,
}: Readonly<{ state: SequenceMutationState }>) {
  const t = useTranslations("Product.Outreach.sequence");

  if (state.status === "success") {
    return (
      <Alert aria-live="polite" role="status" variant="success">
        <CheckCircle2Icon aria-hidden="true" />
        <AlertDescription>
          {state.code === "unchanged"
            ? t("history.feedback.unchanged")
            : t("history.feedback.restored", { version: state.versionNumber })}
        </AlertDescription>
      </Alert>
    );
  }
  if (state.status !== "error") return null;

  let message: string;
  switch (state.code) {
    case "conflict":
      message =
        state.authorName === null
          ? t("refusals.conflictUnattributed")
          : t("refusals.conflict", { author: state.authorName });
      break;
    case "campaign-locked":
      message = t("editor.feedback.campaignLocked");
      break;
    case "role-brain-not-approved":
      message = t("editor.feedback.roleBrainNotApproved");
      break;
    case "not-found":
      message = t("editor.feedback.notFound");
      break;
    case "restore-source-empty":
      message = t("history.feedback.sourceEmpty");
      break;
    case "restore-source-missing":
      message = t("history.feedback.sourceMissing");
      break;
    case "unavailable":
      message = t("editor.feedback.unavailable");
      break;
    // A stored body the policy has since stopped accepting is refused rather
    // than restored in a shape the database would refuse anyway. The refusals
    // name their steps in the editor; here there is no field to point at, so
    // the sheet says the version could not be restored and the editor is where
    // the copy gets fixed.
    default:
      message = t("editor.feedback.invalidRequest");
      break;
  }

  return (
    <Alert aria-live="assertive" role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertTitle>{t("history.feedback.restoredTitle")}</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

/** SC21. One stored version, exactly as it was written. */
function VersionReading({
  entry,
}: Readonly<{ entry: CampaignSequenceHistoryEntryView }>) {
  const t = useTranslations("Product.Outreach.sequence");

  if (entry.steps.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("history.version.noSteps")}
      </p>
    );
  }

  return (
    <div
      aria-label={t("history.version.label", { version: entry.versionNumber })}
      className="flex flex-col gap-3"
      role="group"
    >
      <p className="text-xs text-muted-foreground">
        {t("history.version.readOnly", { version: entry.versionNumber })}
      </p>
      {entry.steps.map((step) => (
        <article
          className="flex flex-col gap-1 rounded-md border p-3"
          key={step.id}
        >
          <p className="text-sm font-medium">
            {t("history.version.stepLabel", {
              day: step.dayOffset,
              step: step.position,
            })}
          </p>
          <p className="text-xs text-muted-foreground">
            {step.subject === null
              ? t("history.version.inheritedSubject")
              : t("history.version.subjectLine", { subject: step.subject })}
          </p>
          <div className={`text-sm ${campaignBodyClassName}`}>
            {campaignBodyContent(step.body)}
          </div>
        </article>
      ))}
    </div>
  );
}

function RestoreButton() {
  const t = useTranslations("Product.Outreach.sequence");
  const { pending } = useFormStatus();

  return (
    <Button disabled={pending} type="submit" variant="destructive">
      {pending ? (
        <LoaderCircleIcon
          aria-hidden="true"
          className="animate-spin motion-reduce:animate-none"
          data-icon="inline-start"
        />
      ) : (
        <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
      )}
      {pending ? t("history.restore.pending") : t("history.restore.confirm")}
    </Button>
  );
}

function HistoryRow({
  entry,
  expanded,
  onRestore,
  onToggle,
  restorable,
}: Readonly<{
  entry: CampaignSequenceHistoryEntryView;
  expanded: boolean;
  onRestore: () => void;
  onToggle: () => void;
  restorable: boolean;
}>) {
  const t = useTranslations("Product.Outreach.sequence");
  const format = useFormatter();
  const origin = t(
    `history.row.${entry.authorName === null ? "originsUnattributed" : "origins"}.${originKeys[entry.origin]}`,
  );
  const date = format.dateTime(new Date(entry.createdAt), "shortDateTime");

  return (
    <li className="flex flex-col gap-2 rounded-md border p-3">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
        <span className="text-sm font-medium">
          {t("history.row.version", { version: entry.versionNumber })}
        </span>
        <span className="text-sm text-muted-foreground">
          {entry.authorName === null
            ? t("history.row.lineUnattributed", { date, origin })
            : t("history.row.line", {
                author: entry.authorName,
                date,
                origin,
              })}
        </span>
      </div>

      {/* Every mark pairs its colour with a word, so no row is told apart by
          colour alone. */}
      <div className="flex flex-wrap items-center gap-2">
        {entry.isCurrent ? (
          <Badge variant="secondary">{t("history.row.current")}</Badge>
        ) : null}
        {entry.isClientReviewed ? (
          <Badge variant="success">{t("history.row.clientReviewed")}</Badge>
        ) : null}
        {entry.isLaunched ? (
          <Badge variant="info">{t("history.row.launched")}</Badge>
        ) : null}
        <span className="text-xs text-muted-foreground">
          {t("history.row.steps", { count: entry.steps.length })}
        </span>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={onToggle} size="sm" type="button" variant="outline">
          {expanded
            ? t("history.row.hide", { version: entry.versionNumber })
            : t("history.row.view", { version: entry.versionNumber })}
        </Button>
        {restorable ? (
          <Button onClick={onRestore} size="sm" type="button" variant="ghost">
            <RotateCcwIcon aria-hidden="true" data-icon="inline-start" />
            {t("history.row.restore", { version: entry.versionNumber })}
          </Button>
        ) : null}
      </div>

      {expanded ? <VersionReading entry={entry} /> : null}
    </li>
  );
}

export function SequenceHistorySheet({
  view,
}: Readonly<{ view: CampaignSequenceView }>) {
  const t = useTranslations("Product.Outreach.sequence");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [expandedVersionId, setExpandedVersionId] = useState<string | null>(
    null,
  );
  const [confirming, setConfirming] =
    useState<CampaignSequenceHistoryEntryView | null>(null);
  const [history, setHistory] = useState<SequenceHistoryState>(
    idleSequenceHistoryState,
  );
  // One key per attempt, so a restore that landed answers a repeat with the
  // version it already wrote rather than appending a second identical one.
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    crypto.randomUUID(),
  );
  // A live campaign is sending the version it launched, so its copy cannot
  // change. The command refuses it at the door; the confirmation says so rather
  // than offering a button whose only outcome is a refusal.
  const launched = view.summaryLine.kind === "live";

  const [restoreState, restoreAction] = useActionState(
    async (previous: SequenceMutationState, formData: FormData) => {
      const result = await restoreCampaignSequenceVersionAction(
        previous,
        formData,
      );
      setIdempotencyKey(crypto.randomUUID());
      // The confirmation closes either way. What a refusal says -- the campaign
      // is live, someone else saved first -- is about the sequence rather than
      // about the version being restored, so it belongs beside the list the
      // CPL will act on next, not on a dialog asking a question already
      // answered.
      setConfirming(null);
      if (result.status === "success") {
        setExpandedVersionId(null);
        // The Server Action revalidates the route cache, while this refresh
        // asks the open tab for the new Server Component payload immediately.
        // Without it, the editor and preview keep the pre-restore props until
        // the CPL manually reloads the page.
        router.refresh();
        // The pointers moved, so the list the sheet is showing is stale.
        setHistory(await loadCampaignSequenceHistoryAction(view.roleId));
      }
      return result;
    },
    idleSequenceMutationState,
  );

  // The history is read when the sheet opens rather than with the tab: only a
  // CPL who came looking for an older version needs the copy of versions
  // nobody is editing.
  //
  // The effect turns on `open` alone. Keying it on the state it sets would
  // make the render it causes tear down the read it just started, and the
  // sheet would wait on a promise whose result it had already agreed to
  // discard.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void loadCampaignSequenceHistoryAction(view.roleId).then((result) => {
      if (!cancelled) setHistory(result);
    });
    return () => {
      cancelled = true;
    };
  }, [open, view.roleId]);

  return (
    <Sheet
      onOpenChange={(nextOpen) => {
        setOpen(nextOpen);
        // Reopening re-reads: the tab revalidates around this sheet, and a
        // list left over from the last time it was open would be stale.
        setHistory(nextOpen ? { status: "loading" } : idleSequenceHistoryState);
        setExpandedVersionId(null);
      }}
      open={open}
    >
      <SheetTrigger render={<Button size="sm" variant="outline" />}>
        <HistoryIcon aria-hidden="true" data-icon="inline-start" />
        {t("history.open")}
      </SheetTrigger>

      <SheetContent
        className="w-full sm:max-w-xl"
        closeLabel={t("history.close")}
      >
        <SheetHeader>
          <SheetTitle>{t("history.title")}</SheetTitle>
          <SheetDescription>{t("history.description")}</SheetDescription>
        </SheetHeader>

        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-3 px-4 pb-4">
            <HistoryFeedback state={restoreState} />

            {history.status === "loading" || history.status === "idle" ? (
              <p aria-live="polite" className="text-sm text-muted-foreground">
                {t("history.loading")}
              </p>
            ) : null}

            {history.status === "error" ? (
              <Alert role="alert" variant="destructive">
                <CircleAlertIcon aria-hidden="true" />
                <AlertDescription>
                  {history.code === "not-found"
                    ? t("history.notFound")
                    : t("history.unavailable")}
                </AlertDescription>
              </Alert>
            ) : null}

            {history.status === "loaded" ? (
              history.history.versions.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {t("history.empty")}
                </p>
              ) : (
                <>
                  <ul className="flex list-none flex-col gap-2 p-0">
                    {history.history.versions.map((entry) => (
                      <HistoryRow
                        entry={entry}
                        expanded={expandedVersionId === entry.id}
                        key={entry.id}
                        onRestore={() => setConfirming(entry)}
                        onToggle={() =>
                          setExpandedVersionId((current) =>
                            current === entry.id ? null : entry.id,
                          )
                        }
                        // The current copy has nothing to restore to: writing
                        // it again would produce a version identical to the one
                        // the campaign is already on.
                        restorable={!entry.isCurrent && entry.steps.length > 0}
                      />
                    ))}
                  </ul>
                  {history.history.truncated ? (
                    <p className="text-xs text-muted-foreground">
                      {t("history.truncated", {
                        limit: campaignVersionHistoryLimit,
                      })}
                    </p>
                  ) : null}
                </>
              )
            ) : null}
          </div>
        </ScrollArea>
      </SheetContent>

      {/* SC22. Restoring appends and clears the review tick, and both are said
          before anything is written. */}
      <Dialog
        onOpenChange={(nextOpen) => {
          if (!nextOpen) setConfirming(null);
        }}
        open={confirming !== null}
      >
        <DialogContent
          className="sm:max-w-md"
          closeLabel={t("history.restore.close")}
        >
          {confirming === null ? null : (
            <form action={restoreAction}>
              <input name="roleId" type="hidden" value={view.roleId} />
              <input name="versionId" type="hidden" value={confirming.id} />
              <input
                name="currentVersionId"
                type="hidden"
                value={view.currentVersionId ?? ""}
              />
              <input
                name="lockVersion"
                type="hidden"
                value={view.campaignLockVersion ?? ""}
              />
              <input
                name="idempotencyKey"
                readOnly
                type="hidden"
                value={idempotencyKey}
              />

              <DialogHeader>
                <DialogTitle>
                  {t("history.restore.title", {
                    version: confirming.versionNumber,
                  })}
                </DialogTitle>
                <DialogDescription>
                  {t("history.restore.description", {
                    version: confirming.versionNumber,
                  })}
                </DialogDescription>
              </DialogHeader>

              <p className="py-4 text-sm text-muted-foreground">
                {launched
                  ? t("history.restore.launched")
                  : t("history.restore.clearsReview")}
              </p>

              <DialogFooter>
                <DialogClose
                  render={<Button type="button" variant="outline" />}
                >
                  {t("history.restore.cancel")}
                </DialogClose>
                {launched ? null : <RestoreButton />}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Sheet>
  );
}
