"use client";

import { ChevronDownIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import { BriefUpdatedItemsProvider } from "@/features/chat/brief-updated-items-context";
import { ChatPartView } from "@/features/chat/components/tool-result";
import type { ConversationBlock } from "@/features/chat/conversation-blocks";
import type {
  ShownBlock,
  TurnCards,
} from "@/features/chat/conversation-card-visibility";

type SendProps = Readonly<{
  onSend: (message: string) => void;
  sendDisabled: boolean;
}>;

/** A search proposal a newer one replaced: one line, with the card behind it. */
function ReplacedSearch({ children }: Readonly<{ children: ReactNode }>) {
  const t = useTranslations("Product.Chat.shell.conversation");
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      className="flex min-w-0 flex-col gap-2"
      onOpenChange={setOpen}
      open={open}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="type-caption text-muted-foreground">
          {t("replaced.summary")}
        </p>
        <CollapsibleTrigger
          render={<Button size="sm" type="button" variant="ghost" />}
        >
          <ChevronDownIcon
            aria-hidden="true"
            className={open ? "rotate-180" : undefined}
          />
          {open ? t("replaced.hide") : t("replaced.show")}
        </CollapsibleTrigger>
      </div>
      <CollapsibleContent>{children}</CollapsibleContent>
    </Collapsible>
  );
}

function DrawnBlock({
  onSend,
  sendDisabled,
  shown,
}: SendProps & Readonly<{ shown: ShownBlock }>) {
  const part = (
    <BriefUpdatedItemsProvider value={shown.briefUpdatedItems}>
      <ChatPartView
        onSend={onSend}
        part={shown.block.part}
        sendDisabled={sendDisabled}
      />
    </BriefUpdatedItemsProvider>
  );
  return shown.replaced ? <ReplacedSearch>{part}</ReplacedSearch> : part;
}

/** The results a turn kept out of the transcript, one click away. */
function CheckedSteps({
  blocks,
  onSend,
  sendDisabled,
}: SendProps & Readonly<{ blocks: readonly ConversationBlock[] }>) {
  const t = useTranslations("Product.Chat.shell.conversation");
  return (
    <Collapsible className="flex min-w-0 flex-col gap-2">
      <CollapsibleTrigger
        className="group w-full justify-between px-3"
        render={<Button size="lg" type="button" variant="outline" />}
      >
        <span className="type-body">
          {t("checked.summary", { count: blocks.length })}
        </span>
        <ChevronDownIcon
          aria-hidden="true"
          className="transition-transform group-data-[panel-open]:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex min-w-0 flex-col gap-3">
        {blocks.map((block) => (
          <ChatPartView
            key={block.key}
            onSend={onSend}
            part={block.part}
            sendDisabled={sendDisabled}
          />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

/**
 * One turn's assistant side as the chat draws it: the cards the Member acts on
 * or asked for and the agent's words, then, once the turn has settled, the
 * steps it took under "What I checked".
 */
export function TurnBlocks({
  cards,
  onSend,
  running,
  sendDisabled,
}: SendProps &
  Readonly<{
    cards: TurnCards;
    running: boolean;
  }>) {
  return (
    <>
      {cards.shown.map((shown) => (
        <DrawnBlock
          key={shown.block.key}
          onSend={onSend}
          sendDisabled={sendDisabled}
          shown={shown}
        />
      ))}
      {!running && cards.checked.length > 0 ? (
        <CheckedSteps
          blocks={cards.checked}
          onSend={onSend}
          sendDisabled={sendDisabled}
        />
      ) : null}
    </>
  );
}
