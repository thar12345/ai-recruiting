"use client";

import {
  useActionState,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import type { ChatFocusOptions } from "@/features/chat/chat-focus-options-data";
import {
  withFocus,
  type ChatDetailsSection,
} from "@/features/chat/chat-shell-view-model";
import { ConversationActionOutcome } from "@/features/chat/components/conversation-action-outcome";
import { ChatSidePanel } from "@/features/chat/components/chat-side-panel";
import {
  FocusPickers,
  type ChatFocusValue,
} from "@/features/chat/components/focus-pickers";
import {
  archiveConversationAction,
  renameConversationAction,
  restoreConversationAction,
  setConversationFocusAction,
  setConversationVisibilityAction,
} from "@/features/chat/conversation-actions";
import { idleConversationAction } from "@/features/chat/conversation-action-state";
import type { ConversationView } from "@/features/chat/conversation-view-model";

const visibilityOptions = ["private", "link"] as const;

function Section({
  children,
  heading,
}: Readonly<{ children: ReactNode; heading: string }>) {
  return (
    <section className="flex min-w-0 flex-col gap-3 border-b pb-4 last:border-b-0">
      <h3 className="font-heading type-card-title font-semibold">{heading}</h3>
      {children}
    </section>
  );
}

/** The version the Member saw, so a change made elsewhere meanwhile is refused. */
function Versioned({ view }: Readonly<{ view: ConversationView }>) {
  return (
    <>
      <input name="conversationId" type="hidden" value={view.id} />
      <input
        name="expectedLockVersion"
        type="hidden"
        value={view.lockVersion}
      />
    </>
  );
}

function FocusSection({
  options,
  view,
}: Readonly<{ options: ChatFocusOptions | null; view: ConversationView }>) {
  const t = useTranslations("Product.Chat.shell");
  const [state, action, pending] = useActionState(
    setConversationFocusAction,
    idleConversationAction,
  );
  const pickerOptions =
    options === null
      ? null
      : withFocus(options, view.focus, {
          company: t("focus.companyUnnamed"),
          role: t("focus.roleUnnamed"),
        });
  const [value, setValue] = useState<ChatFocusValue>({
    companyId: view.focus.companyId,
    roleId: view.focus.roleId,
  });
  return (
    <Section heading={t("details.focus.heading")}>
      {pickerOptions === null ? (
        <p className="type-body text-muted-foreground">
          {t("focus.unavailable")}
        </p>
      ) : (
        <form action={action} className="flex min-w-0 flex-col gap-3">
          <Versioned view={view} />
          <input name="companyId" type="hidden" value={value.companyId ?? ""} />
          <input name="roleId" type="hidden" value={value.roleId ?? ""} />
          <FocusPickers
            disabled={pending}
            onChange={setValue}
            options={pickerOptions}
            value={value}
          />
          <Button className="w-fit" disabled={pending} type="submit">
            {pending ? t("details.focus.saving") : t("details.focus.save")}
          </Button>
          <ConversationActionOutcome state={state} />
        </form>
      )}
    </Section>
  );
}

function RenameSection({
  standalone,
  view,
}: Readonly<{ standalone: boolean; view: ConversationView }>) {
  const t = useTranslations("Product.Chat.shell.details.rename");
  const [state, action, pending] = useActionState(
    renameConversationAction,
    idleConversationAction,
  );
  const form = (
    <form action={action} className="flex min-w-0 flex-col gap-3">
      <Versioned view={view} />
      <Field>
        <FieldLabel htmlFor="chat-rename">{t("label")}</FieldLabel>
        <Input
          defaultValue={view.title ?? ""}
          id="chat-rename"
          key={`${view.id}-${view.lockVersion}`}
          maxLength={120}
          name="title"
          required
        />
      </Field>
      <Button className="w-fit" disabled={pending} type="submit">
        {pending ? t("saving") : t("save")}
      </Button>
      <ConversationActionOutcome state={state} />
    </form>
  );
  return standalone ? form : <Section heading={t("heading")}>{form}</Section>;
}

function ShareSection({ view }: Readonly<{ view: ConversationView }>) {
  const t = useTranslations("Product.Chat.shell.details.share");
  const [state, action, pending] = useActionState(
    setConversationVisibilityAction,
    idleConversationAction,
  );
  const [visibility, setVisibility] = useState(view.visibility);
  const [copied, setCopied] = useState(false);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(`${location.origin}/chat/${view.id}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <Section heading={t("heading")}>
      <form action={action} className="flex min-w-0 flex-col gap-3">
        <Versioned view={view} />
        <input name="visibility" type="hidden" value={visibility} />
        <RadioGroup
          aria-label={t("legend")}
          onValueChange={(next) =>
            setVisibility(next === "link" ? "link" : "private")
          }
          value={visibility}
        >
          {visibilityOptions.map((option) => (
            <label className="flex items-center gap-2 type-body" key={option}>
              <RadioGroupItem value={option} />
              {t(option)}
            </label>
          ))}
        </RadioGroup>
        {visibility === "link" ? (
          <p className="type-caption text-muted-foreground">{t("linkHint")}</p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <Button disabled={pending} type="submit">
            {pending ? t("saving") : t("save")}
          </Button>
          {view.visibility === "link" ? (
            <Button
              onClick={() => void copyLink()}
              type="button"
              variant="outline"
            >
              {t("copy")}
            </Button>
          ) : null}
        </div>
        {copied ? (
          <p className="type-caption text-muted-foreground" role="status">
            {t("copied")}
          </p>
        ) : null}
        <ConversationActionOutcome state={state} />
      </form>
    </Section>
  );
}

function ArchiveSection({
  standalone,
  view,
}: Readonly<{ standalone: boolean; view: ConversationView }>) {
  const t = useTranslations("Product.Chat.shell.details.archive");
  const [state, action, pending] = useActionState(
    view.archived ? restoreConversationAction : archiveConversationAction,
    idleConversationAction,
  );
  const form = (
    <form action={action} className="flex min-w-0 flex-col gap-3">
      <Versioned view={view} />
      {!standalone ? (
        <p className="type-body text-muted-foreground">{t("description")}</p>
      ) : null}
      <Button
        className="w-fit"
        disabled={pending}
        type="submit"
        variant="outline"
      >
        {view.archived
          ? pending
            ? t("restoring")
            : t("restore")
          : pending
            ? t("archiving")
            : t("archive")}
      </Button>
      <ConversationActionOutcome state={state} />
    </form>
  );
  return standalone ? form : <Section heading={t("heading")}>{form}</Section>;
}

/**
 * Everything the owner can change about one chat, in the side panel: its focus,
 * name, sharing and archive state. Each form carries the version the Member
 * saw, so a change made elsewhere meanwhile is refused instead of overwritten.
 */
export function ChatDetailsPanel({
  finalFocus,
  onOpenChange,
  open,
  options,
  section,
  view,
}: Readonly<{
  finalFocus: ComponentProps<typeof ChatSidePanel>["finalFocus"];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  options: ChatFocusOptions | null;
  section?: ChatDetailsSection | undefined;
  view: ConversationView;
}>) {
  const t = useTranslations("Product.Chat.shell");
  const title =
    section === "rename"
      ? t("details.rename.title")
      : section === "archive"
        ? view.archived
          ? t("details.archive.restore")
          : t("details.archive.archive")
        : t("conversation.details");
  const description =
    section === "rename"
      ? t("details.rename.description")
      : section === "archive"
        ? view.archived
          ? t("details.archive.restoreDescription")
          : t("details.archive.description")
        : t("details.description");
  return (
    <ChatSidePanel
      description={description}
      finalFocus={finalFocus}
      onOpenChange={onOpenChange}
      open={open}
      title={title}
    >
      {section === undefined ? (
        <>
          <FocusSection
            key={`${view.id}-${view.lockVersion}`}
            options={options}
            view={view}
          />
          <RenameSection standalone={false} view={view} />
          <ShareSection key={`${view.id}-${view.lockVersion}-s`} view={view} />
          <ArchiveSection standalone={false} view={view} />
        </>
      ) : section === "rename" ? (
        <RenameSection standalone view={view} />
      ) : (
        <ArchiveSection standalone view={view} />
      )}
    </ChatSidePanel>
  );
}
