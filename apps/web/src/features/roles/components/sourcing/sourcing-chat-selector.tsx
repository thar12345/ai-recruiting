"use client";

import {
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
  type RefObject,
} from "react";
import Link from "next/link";
import type { Route } from "next";
import { useSearchParams } from "next/navigation";
import { useFormatter, useTranslations } from "next-intl";
import {
  ArchiveRestoreIcon,
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  EllipsisIcon,
  InfoIcon,
  LoaderCircleIcon,
  PlusIcon,
  XIcon,
} from "lucide-react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  NavigationPendingStatus,
  useOptimisticNavigationTarget,
} from "@/components/product/navigation-pending";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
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

/** The chat's name in the selector: its title, or "New chat" until the first
 * message names it. */
function threadLabel(
  t: Translate,
  thread: Readonly<{ title: string | null }>,
): string {
  return thread.title ?? t("threads.untitled");
}

/** The chat's name with the work in flight added to it, or undefined when it
 * is idle. Work in progress is part of the name, not left to an icon. */
function busyName(
  t: Translate,
  thread: SourcingThreadView,
  searching: boolean,
): string | undefined {
  const label = threadLabel(t, thread);
  if (thread.hasActiveTurn) return t("threads.tabWorking", { title: label });
  if (searching) return t("threads.tabSearching", { title: label });
  return undefined;
}

/** `?thread=` for a chat, keeping the Role-wide review-list cursor the Member
 * paged to; every per-run and results query is dropped because it names one
 * chat's run. */
function threadHref(
  roleId: string,
  threadId: string,
  currentSearch: string,
): Route {
  const params = new URLSearchParams();
  params.set("thread", threadId);
  const reviewRunsBefore = new URLSearchParams(currentSearch).get(
    "reviewRunsBefore",
  );
  if (reviewRunsBefore !== null) {
    params.set("reviewRunsBefore", reviewRunsBefore);
  }
  return `/roles/${roleId}/sourcing?${params.toString()}` as Route;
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
 * The selector's trigger and menu: the viewed chat's name opens the Role's open
 * chats as links and, below them, its archived chats, newest closure first. The
 * viewed chat's item is marked with aria-current and a check, so the current
 * chat does not depend on colour.
 *
 * The menu closes on a click, which unmounts its links, so the pending state
 * lives on the trigger: it names the chat just chosen, with a spinner, until
 * the server's chat is that one or the URL moves on.
 */
function ChatMenu({
  openThreads,
  archivedThreads,
  search,
  view,
  viewed,
}: Readonly<{
  openThreads: readonly SourcingThreadView[];
  archivedThreads: readonly SourcingThreadView[];
  search: string;
  view: SourcingWorkspaceView;
  viewed: SourcingThreadView | null;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const format = useFormatter();
  const searching = (thread: SourcingThreadView) =>
    view.activeRun?.strategyId === thread.id;

  const [shownThreadId, chooseThread] = useOptimisticNavigationTarget<
    string | null
  >(view.threadId);
  const opening =
    shownThreadId === view.threadId
      ? undefined
      : [...openThreads, ...archivedThreads].find(
          (thread) => thread.id === shownThreadId,
        );
  const shown = opening ?? viewed;
  const openingName =
    opening === undefined
      ? undefined
      : t("threads.tabOpening", { title: threadLabel(t, opening) });
  const viewedBusyName =
    openingName ??
    (viewed === null ? undefined : busyName(t, viewed, searching(viewed)));
  const viewedLabel =
    shown === null ? t("threads.untitled") : threadLabel(t, shown);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={t("threads.selectorLabel", {
                chat: viewedBusyName ?? viewedLabel,
              })}
              className="max-w-full min-w-0 shrink justify-start sm:max-w-80"
              size="sm"
              type="button"
              variant="ghost"
            />
          }
        >
          {viewedBusyName === undefined ? null : (
            <LoaderCircleIcon
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
              data-icon="inline-start"
            />
          )}
          <span className="truncate">{viewedLabel}</span>
          {shown !== null && shown.archivedAt !== null ? (
            <Badge variant="secondary">{t("threads.archivedBadge")}</Badge>
          ) : null}
          <ChevronDownIcon aria-hidden="true" data-icon="inline-end" />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-auto max-w-[min(24rem,calc(100vw-2rem))] min-w-56"
          landmarkLabel={t("threads.navLabel")}
        >
          {openThreads.map((thread) => {
            const selected = thread.id === view.threadId;
            const ariaCurrent = selected ? ("page" as const) : undefined;
            const name = busyName(t, thread, searching(thread));
            return (
              <DropdownMenuItem
                className="whitespace-normal aria-[current=page]:font-semibold"
                key={thread.id}
                render={
                  <Link
                    aria-current={ariaCurrent}
                    aria-label={name}
                    href={threadHref(view.roleId, thread.id, search)}
                    onNavigate={() => chooseThread(thread.id)}
                  />
                }
              >
                {name === undefined ? null : (
                  <LoaderCircleIcon
                    aria-hidden="true"
                    className="animate-spin motion-reduce:animate-none"
                  />
                )}
                <span className="min-w-0 break-words">
                  {threadLabel(t, thread)}
                </span>
                {selected ? (
                  <CheckIcon aria-hidden="true" className="ml-auto" />
                ) : null}
              </DropdownMenuItem>
            );
          })}
          {archivedThreads.length === 0 ? null : (
            <>
              {openThreads.length === 0 ? null : <DropdownMenuSeparator />}
              <DropdownMenuGroup>
                <DropdownMenuLabel>
                  {t("threads.archivedMenuHeading")}
                </DropdownMenuLabel>
                {archivedThreads.map((thread) => {
                  const selected = thread.id === view.threadId;
                  const ariaCurrent = selected ? ("page" as const) : undefined;
                  return (
                    <DropdownMenuItem
                      className="whitespace-normal aria-[current=page]:font-semibold"
                      key={thread.id}
                      render={
                        <Link
                          aria-current={ariaCurrent}
                          href={threadHref(view.roleId, thread.id, search)}
                          onNavigate={() => chooseThread(thread.id)}
                        />
                      }
                    >
                      <span className="flex min-w-0 flex-col">
                        <span className="break-words">
                          {threadLabel(t, thread)}
                        </span>
                        {thread.archivedAt === null ? null : (
                          <span className="type-caption text-muted-foreground">
                            {t("threads.archivedOn", {
                              date: format.dateTime(
                                new Date(thread.archivedAt),
                                "shortDate",
                              ),
                            })}
                          </span>
                        )}
                      </span>
                      {selected ? (
                        <CheckIcon aria-hidden="true" className="ml-auto" />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
              </DropdownMenuGroup>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <NavigationPendingStatus
        target={openingName === undefined ? null : viewedLabel}
      />
    </>
  );
}

/**
 * Rename in place of the chat menu: a field with Save and Cancel. It is its own
 * component so a refused name is forgotten once the field closes.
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
    <div className="flex min-w-0 flex-col gap-1">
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
          className="h-7 w-56 max-w-full min-w-0"
          defaultValue={thread.title ?? ""}
          disabled={pending}
          id={`${errorId}-title`}
          maxLength={80}
          name="title"
          placeholder={t("threads.untitled")}
        />
        <Button disabled={pending} size="icon-sm" type="submit" variant="ghost">
          <CheckIcon aria-hidden="true" />
          <span className="sr-only">{t("threads.renameSave")}</span>
        </Button>
        <Button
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
 * The viewed open chat's options menu: Rename and Close chat. Close chat
 * confirms in a dialog first, because it archives (nothing is deleted or
 * cancelled). The dialog hands focus back to this button. It is keyed by chat,
 * so an open dialog or a refusal never carries to another chat.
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

function ArchivedBanner({
  roleArchived,
  roleId,
  thread,
}: Readonly<{
  roleArchived: boolean;
  roleId: string;
  thread: SourcingThreadView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const errorId = useId();
  const [state, formAction, pending] = useActionState(
    restoreSourcingChatThreadAction,
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(pending);
  return (
    <div className="flex flex-col gap-2">
      <Alert role="status" variant="info">
        <InfoIcon aria-hidden="true" />
        <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
          <span>
            {t("threads.archivedBanner", {
              title: threadLabel(t, thread),
            })}
          </span>
          <form action={formAction} aria-busy={pending}>
            <input name="roleId" type="hidden" value={roleId} />
            <input name="threadId" type="hidden" value={thread.id} />
            <Button
              disabled={pending || roleArchived}
              size="sm"
              type="submit"
              variant="outline"
            >
              <ArchiveRestoreIcon aria-hidden="true" data-icon="inline-start" />
              {pending ? t("threads.restorePending") : t("threads.restore")}
            </Button>
          </form>
        </AlertDescription>
      </Alert>
      <ThreadError id={errorId} state={state} t={t} />
    </div>
  );
}

/**
 * The Sourcing tab's chat selector: the viewed chat's name opens a menu of the
 * Role's chats, an options menu renames or closes the viewed chat, and New chat
 * opens another. It is navigation, not in-page panels: the viewed chat is the
 * URL's `?thread=`, so it survives reload and Back/Forward and the page below is
 * server-rendered for it.
 */
export function SourcingChatSelector({
  roleArchived,
  view,
}: Readonly<{ roleArchived: boolean; view: SourcingWorkspaceView }>) {
  const t = useTranslations("Product.Role.sourcing");
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? "";
  const limitId = useId();
  const newChatErrorId = useId();
  const [dismissedNoticeFor, setDismissedNoticeFor] = useState<string | null>(
    null,
  );
  const [renamingThreadId, setRenamingThreadId] = useState<string | null>(null);
  const optionsRef = useRef<HTMLButtonElement>(null);
  const focusOptionsAfterRename = useRef(false);
  const [newChatState, newChatAction, newChatPending] = useActionState(
    (previous: SourcingThreadActionState, formData: FormData) => {
      formData.set("idempotencyKey", crypto.randomUUID());
      return createSourcingChatThreadAction(previous, formData);
    },
    idleSourcingThreadActionState,
  );
  useSourcingPollHold(newChatPending);

  const openThreads = view.threads.filter(
    (thread) => thread.archivedAt === null,
  );
  const archivedThreads = view.threads
    .filter((thread) => thread.archivedAt !== null)
    .sort((a, b) => (b.archivedAt ?? "").localeCompare(a.archivedAt ?? ""));
  const viewed =
    view.threads.find((thread) => thread.id === view.threadId) ?? null;
  const viewedArchived = view.threadArchived ? viewed : null;
  const viewedOpen =
    viewed !== null && viewed.archivedAt === null ? viewed : null;
  const viewedIndex = openThreads.findIndex(
    (thread) => thread.id === view.threadId,
  );
  const renaming =
    viewedOpen !== null && renamingThreadId === viewedOpen.id
      ? viewedOpen
      : null;

  // The options button exists again only after the render that removes the
  // field, so focus moves to it then, not when the field is dismissed.
  function endRename() {
    focusOptionsAfterRename.current = true;
    setRenamingThreadId(null);
  }
  useEffect(() => {
    if (renaming !== null || !focusOptionsAfterRename.current) return;
    focusOptionsAfterRename.current = false;
    optionsRef.current?.focus();
  }, [renaming]);

  // Closing the viewed chat lands on a neighbour, as closing a browser tab
  // does: the next chat, else the one before it, else the bare tab.
  const landOnAfterClosing =
    (openThreads[viewedIndex + 1] ?? openThreads[viewedIndex - 1])?.id ?? "";

  const noticeVisible =
    view.threadNotFound && dismissedNoticeFor !== view.threadId;
  const limitReached = view.threadsBlockedReason !== null;

  return (
    <div
      className="flex min-w-0 flex-col gap-2"
      data-slot="sourcing-chat-selector"
    >
      <div className="flex min-w-0 items-start gap-1">
        {renaming !== null ? (
          <RenameForm
            key={renaming.id}
            onDone={endRename}
            roleId={view.roleId}
            thread={renaming}
          />
        ) : view.threads.length === 0 ? null : (
          <div className="flex min-w-0 items-center gap-1">
            <ChatMenu
              archivedThreads={archivedThreads}
              openThreads={openThreads}
              search={search}
              view={view}
              viewed={viewed}
            />
            {viewedOpen === null ? null : (
              <ChatOptions
                buttonRef={optionsRef}
                key={viewedOpen.id}
                landOnThreadId={landOnAfterClosing}
                onRename={() => setRenamingThreadId(viewedOpen.id)}
                readOnly={roleArchived}
                roleId={view.roleId}
                thread={viewedOpen}
              />
            )}
          </div>
        )}
        <form action={newChatAction} aria-busy={newChatPending}>
          <input name="roleId" type="hidden" value={view.roleId} />
          <Button
            aria-describedby={limitReached ? limitId : undefined}
            aria-label={
              newChatPending ? t("threads.newPending") : t("threads.new")
            }
            disabled={roleArchived || newChatPending || limitReached}
            size="icon-sm"
            type="submit"
            variant="outline"
          >
            {newChatPending ? (
              <LoaderCircleIcon
                aria-hidden="true"
                className="animate-spin motion-reduce:animate-none"
              />
            ) : (
              <PlusIcon aria-hidden="true" />
            )}
          </Button>
        </form>
      </div>
      {limitReached ? (
        <p className="type-caption text-muted-foreground" id={limitId}>
          {t("threads.limitReached", { count: view.threadLimit })}
        </p>
      ) : null}
      <ThreadError id={newChatErrorId} state={newChatState} t={t} />

      {noticeVisible ? (
        <Alert role="status" variant="info">
          <InfoIcon aria-hidden="true" />
          <AlertDescription className="flex items-start justify-between gap-2">
            <span>{t("threads.notFound")}</span>
            <Button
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

      {viewedArchived === null ? null : (
        <ArchivedBanner
          roleArchived={roleArchived}
          roleId={view.roleId}
          thread={viewedArchived}
        />
      )}
    </div>
  );
}
