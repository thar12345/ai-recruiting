"use client";

import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import Link from "next/link";
import type { Route } from "next";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveRestoreIcon,
  CheckIcon,
  CircleAlertIcon,
  EllipsisIcon,
  InfoIcon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  LinkPendingHint,
  NavigationPendingStatus,
  useOptimisticNavigationTarget,
} from "@/components/product/navigation-pending";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import {
  archiveSourcingChatThreadAction,
  createSourcingChatThreadAction,
  renameSourcingChatThreadAction,
  restoreSourcingChatThreadAction,
} from "@/features/roles/sourcing-actions";
import {
  idleSourcingThreadActionState,
  type SourcingThreadActionErrorCode,
  type SourcingThreadActionState,
} from "@/features/roles/sourcing-action-state";
import type {
  SourcingThreadView,
  SourcingWorkspaceView,
} from "@/features/roles/sourcing-view-model";
import { cn } from "@/lib/utils";

import { composerFocus } from "./sourcing-composer-focus";
import { useSourcingPollHold } from "./sourcing-status-poller";

type Translate = ReturnType<typeof useTranslations<"Product.Role.sourcing">>;

const errorKeys = {
  conflict: "conflict",
  "invalid-request": "invalidRequest",
  "not-found": "notFound",
  "role-locked": "roleLocked",
  "run-active": "runActive",
  "thread-limit": "threadLimit",
  "turn-in-flight": "turnInFlight",
  unavailable: "unavailable",
} as const satisfies Record<SourcingThreadActionErrorCode, string>;

/** The chat's name in the list: its title, or "New chat" until the first
 * message names it. */
function threadLabel(
  t: Translate,
  thread: Readonly<{ title: string | null }>,
): string {
  return thread.title ?? t("threads.untitled");
}

/** `?thread=` for a chat. Only the chat is URL state; nothing else survives a
 * move between chats. */
function threadHref(roleId: string, threadId: string): Route {
  return `/roles/${roleId}/sourcing?thread=${threadId}` as Route;
}

function ThreadError({
  id,
  state,
  t,
}: Readonly<{
  id: string;
  state: SourcingThreadActionState;
  t: Translate;
}>) {
  if (state.status !== "error") return null;
  return (
    <Alert id={id} role="alert" variant="destructive">
      <CircleAlertIcon aria-hidden="true" />
      <AlertDescription>
        {t(`threads.error.${errorKeys[state.code]}`)}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Rename in place of the chat's row: a field with Save and Cancel. It is its
 * own component so a refused name is forgotten once the field closes.
 */
function RenameForm({
  onDone,
  roleId,
  thread,
}: Readonly<{
  onDone: () => void;
  roleId: string;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const errorId = useId();
  const [state, formAction, pending] = useActionState(
    async (previous: SourcingThreadActionState, formData: FormData) => {
      const next = await renameSourcingChatThreadAction(previous, formData);
      if (next.status === "success") onDone();
      return next;
    },
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(pending);

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <form
        action={formAction}
        aria-busy={pending}
        className="flex min-w-0 items-center gap-1"
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onDone();
        }}
      >
        <input name="roleId" type="hidden" value={roleId} />
        <input name="threadId" type="hidden" value={thread.id} />
        <input name="lockVersion" type="hidden" value={thread.lockVersion} />
        <label className="sr-only" htmlFor={`${errorId}-title`}>
          {t("threads.renameField")}
        </label>
        <Input
          aria-describedby={state.status === "error" ? errorId : undefined}
          aria-invalid={state.status === "error"}
          autoFocus
          className="h-8 min-w-0 flex-1"
          defaultValue={thread.title ?? ""}
          disabled={pending}
          id={`${errorId}-title`}
          maxLength={80}
          name="title"
          placeholder={t("threads.untitled")}
        />
        <Button
          className="size-11 lg:size-7"
          disabled={pending}
          size="icon-sm"
          type="submit"
          variant="ghost"
        >
          <CheckIcon aria-hidden="true" />
          <span className="sr-only">{t("threads.renameSave")}</span>
        </Button>
        <Button
          className="size-11 lg:size-7"
          disabled={pending}
          onClick={onDone}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <XIcon aria-hidden="true" />
          <span className="sr-only">{t("threads.renameCancel")}</span>
        </Button>
      </form>
      {state.status === "error" ? (
        <div id={errorId}>
          <ThreadError id={`${errorId}-alert`} state={state} t={t} />
        </div>
      ) : null}
    </div>
  );
}

/**
 * A chat's options menu: Rename and Close chat. Close chat confirms in a
 * dialog first, because it archives (nothing is deleted or cancelled). The
 * dialog hands focus back to this button.
 */
function ChatOptions({
  buttonRef,
  landOnThreadId,
  onRename,
  readOnly,
  roleId,
  thread,
}: Readonly<{
  buttonRef: RefObject<HTMLButtonElement | null>;
  landOnThreadId: string;
  onRename: () => void;
  readOnly: boolean;
  roleId: string;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const label = threadLabel(t, thread);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const archiveErrorId = useId();
  const [archiveState, archiveAction, archivePending] = useActionState(
    archiveSourcingChatThreadAction,
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(archivePending);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={t("threads.menuLabel", { title: label })}
              className="size-11 shrink-0 lg:size-7"
              ref={buttonRef}
              size="icon-sm"
              type="button"
              variant="ghost"
            />
          }
        >
          <EllipsisIcon aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-auto min-w-40"
          landmarkLabel={t("threads.menuLabel", { title: label })}
        >
          <DropdownMenuItem disabled={readOnly} onClick={onRename}>
            {t("threads.rename")}
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={readOnly}
            onClick={() => setArchiveOpen(true)}
          >
            {t("threads.close")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog onOpenChange={setArchiveOpen} open={archiveOpen}>
        <DialogContent
          closeDisabled={archivePending}
          closeLabel={t("threads.archiveDialog.closeDialog")}
          finalFocus={buttonRef}
        >
          <DialogHeader>
            <DialogTitle>
              {t("threads.archiveDialog.title", { title: label })}
            </DialogTitle>
            <DialogDescription>
              {t("threads.archiveDialog.description")}
            </DialogDescription>
          </DialogHeader>
          <ThreadError id={archiveErrorId} state={archiveState} t={t} />
          <DialogFooter>
            <DialogClose
              render={
                <Button
                  disabled={archivePending}
                  type="button"
                  variant="outline"
                />
              }
            >
              {t("threads.archiveDialog.cancel")}
            </DialogClose>
            <form action={archiveAction} className="contents">
              <input name="roleId" type="hidden" value={roleId} />
              <input name="threadId" type="hidden" value={thread.id} />
              <input
                name="landOnThreadId"
                type="hidden"
                value={landOnThreadId}
              />
              <Button disabled={archivePending} type="submit">
                {archivePending
                  ? t("threads.archiveDialog.confirmPending")
                  : t("threads.archiveDialog.confirm")}
              </Button>
            </form>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

const rowLinkClass =
  "flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg px-3 py-2 type-body outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:min-h-9 lg:py-1.5";

/** One open chat: its name as a link to it, a spinner while it works, and its
 * options menu. The chat the Member just chose reads as current at once. */
function ThreadRow({
  landOnThreadId,
  onChoose,
  onNavigate,
  readOnly,
  roleId,
  selected,
  thread,
}: Readonly<{
  landOnThreadId: string;
  onChoose: (threadId: string) => void;
  onNavigate: ((threadId: string) => void) | undefined;
  readOnly: boolean;
  roleId: string;
  selected: boolean;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const label = threadLabel(t, thread);
  const [renaming, setRenaming] = useState(false);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const focusOptionsAfterRename = useRef(false);

  // The options button exists again only after the render that removes the
  // field, so focus moves to it then, not when the field is dismissed.
  useEffect(() => {
    if (renaming || !focusOptionsAfterRename.current) return;
    focusOptionsAfterRename.current = false;
    optionsRef.current?.focus();
  }, [renaming]);

  if (renaming) {
    return (
      <li className="flex min-w-0 items-start gap-1">
        <RenameForm
          onDone={() => {
            focusOptionsAfterRename.current = true;
            setRenaming(false);
          }}
          roleId={roleId}
          thread={thread}
        />
      </li>
    );
  }

  return (
    <li className="flex min-w-0 items-center gap-1">
      <Link
        aria-current={selected ? "page" : undefined}
        aria-label={
          thread.running ? t("threads.running", { title: label }) : undefined
        }
        className={cn(
          rowLinkClass,
          selected
            ? "bg-muted font-semibold text-foreground"
            : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
        )}
        href={threadHref(roleId, thread.id)}
        onNavigate={() => {
          onChoose(thread.id);
          onNavigate?.(thread.id);
        }}
      >
        {thread.running ? (
          <LoaderCircleIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
          />
        ) : null}
        <span className="min-w-0 flex-1 truncate" title={label}>
          {label}
        </span>
        <LinkPendingHint />
      </Link>
      <ChatOptions
        buttonRef={optionsRef}
        landOnThreadId={landOnThreadId}
        onRename={() => setRenaming(true)}
        readOnly={readOnly}
        roleId={roleId}
        thread={thread}
      />
    </li>
  );
}

/** One archived chat: a link to read it, and Restore. */
function ArchivedRow({
  onChoose,
  onNavigate,
  roleArchived,
  roleId,
  selected,
  thread,
}: Readonly<{
  onChoose: (threadId: string) => void;
  onNavigate: ((threadId: string) => void) | undefined;
  roleArchived: boolean;
  roleId: string;
  selected: boolean;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const label = threadLabel(t, thread);
  const errorId = useId();
  const [state, formAction, pending] = useActionState(
    restoreSourcingChatThreadAction,
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(pending);

  return (
    <li className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1">
        <Link
          aria-current={selected ? "page" : undefined}
          className={cn(
            rowLinkClass,
            "flex-col items-start gap-0",
            selected
              ? "bg-muted font-semibold text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
          href={threadHref(roleId, thread.id)}
          onNavigate={() => {
            onChoose(thread.id);
            onNavigate?.(thread.id);
          }}
        >
          <span className="flex w-full min-w-0 items-center gap-2">
            <span className="min-w-0 flex-1 truncate" title={label}>
              {label}
            </span>
            <LinkPendingHint />
          </span>
          {thread.archivedAt === null ? null : (
            <span className="type-caption font-normal text-muted-foreground">
              {t("threads.archivedOn", {
                date: format.dateTime(new Date(thread.archivedAt), "shortDate"),
              })}
            </span>
          )}
        </Link>
        <form action={formAction} aria-busy={pending}>
          <input name="roleId" type="hidden" value={roleId} />
          <input name="threadId" type="hidden" value={thread.id} />
          <Button
            aria-describedby={state.status === "error" ? errorId : undefined}
            className="size-11 lg:size-7"
            disabled={pending || roleArchived}
            size="icon-sm"
            type="submit"
            variant="ghost"
          >
            {pending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <ArchiveRestoreIcon aria-hidden="true" />
            )}
            <span className="sr-only">
              {pending
                ? t("threads.restorePending")
                : t("threads.restoreChat", { title: label })}
            </span>
          </Button>
        </form>
      </div>
      <ThreadError id={errorId} state={state} t={t} />
    </li>
  );
}

/**
 * The Sourcing tab's chat list: New persona, the Role's open chats newest
 * first, and the archived ones below a divider. It is navigation, not in-page
 * panels: the viewed chat is the URL's `?thread=`, so it survives reload and
 * Back/Forward and the page beside it is server-rendered for it. `footer` is
 * the slot beneath the list, which the Calibration card fills.
 */
export function SourcingChatList({
  footer = null,
  onNavigate,
  roleArchived,
  view,
}: Readonly<{
  footer?: ReactNode;
  /** Called with the chat the Member chose, so a drawer can close when it is
   * the one already in view. */
  onNavigate?: (threadId: string) => void;
  roleArchived: boolean;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const limitId = useId();
  const newChatErrorId = useId();
  const [dismissedNoticeFor, setDismissedNoticeFor] = useState<string | null>(
    null,
  );
  const [newChatState, newChatAction, newChatPending] = useActionState(
    async (previous: SourcingThreadActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      // The chat made for the new persona takes the composer's focus. The
      // request is dropped again if the action answers instead of redirecting.
      composerFocus.request();
      const next = await createSourcingChatThreadAction(previous, formData);
      // A redirect lands the new chat before this resolves, so only a refusal
      // drops the request.
      if (next.status === "error") composerFocus.cancel();
      return next;
    },
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(newChatPending);
  const [shownThreadId, chooseThread] = useOptimisticNavigationTarget<
    string | null
  >(view.threadId);

  const openThreads = view.threads
    .filter((thread) => thread.archivedAt === null)
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
  const archivedThreads = view.threads
    .filter((thread) => thread.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  const opening =
    shownThreadId === view.threadId
      ? undefined
      : view.threads.find((thread) => thread.id === shownThreadId);

  // Closing the viewed chat lands on a neighbour, as closing a browser tab
  // does: the next chat, else the one before it. Closing another chat stays
  // where the Member is.
  const viewedIndex = openThreads.findIndex(
    (thread) => thread.id === view.threadId,
  );
  const landOnAfterClosing = (thread: SourcingThreadView): string =>
    thread.id === view.threadId
      ? ((openThreads[viewedIndex + 1] ?? openThreads[viewedIndex - 1])?.id ??
        "")
      : (view.threadId ?? "");

  const noticeVisible =
    view.threadNotFound && dismissedNoticeFor !== view.threadId;
  const limitReached = view.threadsBlockedReason !== null;

  return (
    <nav
      aria-label={t("threads.navLabel")}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3"
      data-slot="sourcing-chat-list"
    >
      <form action={newChatAction} aria-busy={newChatPending}>
        <input name="roleId" type="hidden" value={view.roleId} />
        <Button
          aria-describedby={limitReached ? limitId : undefined}
          className="min-h-11 w-full justify-start lg:min-h-8"
          disabled={roleArchived || newChatPending || limitReached}
          type="submit"
          variant="outline"
        >
          {newChatPending ? (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          ) : (
            <PlusIcon aria-hidden="true" data-icon="inline-start" />
          )}
          {newChatPending ? t("threads.newPending") : t("threads.new")}
        </Button>
      </form>
      {limitReached ? (
        <p className="type-caption text-muted-foreground" id={limitId}>
          {t("threads.limitReached", { count: view.threadLimit })}
        </p>
      ) : null}
      <ThreadError id={newChatErrorId} state={newChatState} t={t} />
      <NavigationPendingStatus
        target={opening === undefined ? null : threadLabel(t, opening)}
      />

      {noticeVisible ? (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription className="flex items-start justify-between gap-2">
            <span>{t("threads.notFound")}</span>
            <Button
              className="size-11 lg:size-6"
              onClick={() => setDismissedNoticeFor(view.threadId)}
              size="icon-xs"
              type="button"
              variant="ghost"
            >
              <XIcon aria-hidden="true" />
              <span className="sr-only">{t("threads.dismissNotice")}</span>
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}

      {openThreads.length === 0 ? null : (
        <ul className="flex min-w-0 flex-col gap-0.5">
          {openThreads.map((thread) => (
            <ThreadRow
              key={thread.id}
              landOnThreadId={landOnAfterClosing(thread)}
              onChoose={chooseThread}
              onNavigate={onNavigate}
              readOnly={roleArchived}
              roleId={view.roleId}
              selected={thread.id === shownThreadId}
              thread={thread}
            />
          ))}
        </ul>
      )}

      {archivedThreads.length === 0 ? null : (
        <>
          <Separator />
          <section
            aria-label={t("threads.archivedHeading")}
            className="flex min-w-0 flex-col gap-1"
          >
            <h2 className="px-3 type-label text-muted-foreground">
              {t("threads.archivedHeading")}
            </h2>
            <ul className="flex min-w-0 flex-col gap-0.5">
              {archivedThreads.map((thread) => (
                <ArchivedRow
                  key={thread.id}
                  onChoose={chooseThread}
                  onNavigate={onNavigate}
                  roleArchived={roleArchived}
                  roleId={view.roleId}
                  selected={thread.id === shownThreadId}
                  thread={thread}
                />
              ))}
            </ul>
          </section>
        </>
      )}

      {footer === null ? null : <div className="mt-auto">{footer}</div>}
    </nav>
  );
}
