"use client";

import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { ListIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import type { SourcingWorkspaceView } from "@/features/roles/sourcing-view-model";

import { SourcingChatList } from "./sourcing-chat-list";

/**
 * Below the `lg` breakpoint the chat list is not a column but a drawer: a strip
 * above the chat shows the current chat's name and a list icon, and activating
 * it opens the same list in a sheet. Escape closes it and focus returns to the
 * strip. The drawer is open for one chat only, so it closes once another chat
 * is in view, whether chosen from the list or arrived at as a new persona.
 */
export function SourcingChatDrawer({
  footer = null,
  roleArchived,
  view,
}: Readonly<{
  footer?: ReactNode;
  roleArchived: boolean;
  view: SourcingWorkspaceView;
}>) {
  const t = useTranslations("Product.Role.sourcing");
  const stripRef = useRef<HTMLButtonElement>(null);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const viewing = view.threadId ?? "";
  const open = openFor === viewing;
  const title = view.threadTitle ?? t("threads.untitled");

  return (
    <Sheet
      onOpenChange={(next) => setOpenFor(next ? viewing : null)}
      open={open}
    >
      <SheetTrigger
        render={
          <Button
            aria-label={t("threads.openList", { title })}
            className="min-h-11 w-full justify-start lg:hidden"
            ref={stripRef}
            type="button"
            variant="outline"
          />
        }
      >
        <ListIcon aria-hidden="true" data-icon="inline-start" />
        <span className="min-w-0 truncate">{title}</span>
      </SheetTrigger>
      <SheetContent
        closeLabel={t("threads.closeList")}
        finalFocus={stripRef}
        side="left"
      >
        <SheetHeader className="sr-only">
          <SheetTitle>{t("threads.navLabel")}</SheetTitle>
          <SheetDescription>{t("threads.drawerDescription")}</SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 pt-12">
          <SourcingChatList
            footer={footer}
            onNavigate={(chosen) => {
              // Choosing another chat keeps the drawer open, with the choice
              // marked, until that chat is the one in view; choosing the one
              // already in view has nothing to wait for.
              if (chosen === view.threadId) setOpenFor(null);
            }}
            roleArchived={roleArchived}
            view={view}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
