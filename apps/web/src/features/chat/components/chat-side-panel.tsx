"use client";

import type { ComponentProps, ReactNode } from "react";

import { useTranslations } from "next-intl";

import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

type ChatSidePanelProps = Readonly<{
  children: ReactNode;
  description?: string;
  /** Where focus goes when the panel closes, normally the control that opened it. */
  finalFocus?: ComponentProps<typeof SheetContent>["finalFocus"];
  onOpenChange: (open: boolean) => void;
  open: boolean;
  title: string;
}>;

/**
 * Details that sit beside the chat. It is a modal dialog: the chat stays in
 * view but dimmed and inert, focus stays inside until it closes, and Escape or
 * the close button returns focus to where it came from. It docks to the right
 * from the `sm` breakpoint and fills the screen below it.
 */
export function ChatSidePanel({
  children,
  description,
  finalFocus,
  onOpenChange,
  open,
  title,
}: ChatSidePanelProps) {
  const t = useTranslations("Product.Common");

  return (
    <Sheet onOpenChange={onOpenChange} open={open}>
      <SheetContent
        className="gap-0 data-[side=right]:w-full motion-reduce:transition-none data-[side=right]:sm:max-w-xl"
        closeLabel={t("close")}
        finalFocus={finalFocus}
        side="right"
      >
        <SheetHeader className="border-b p-4 pr-12">
          <SheetTitle className="break-words">{title}</SheetTitle>
          {description === undefined ? null : (
            <SheetDescription className="break-words">
              {description}
            </SheetDescription>
          )}
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="flex flex-col gap-4 p-4">{children}</div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  );
}
