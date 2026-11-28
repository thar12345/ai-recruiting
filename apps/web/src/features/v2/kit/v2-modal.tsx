"use client";

import { Dialog } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { useV2FontClassName } from "../shell/v2-shell-provider";

/** A centred dialog over a dimmed page, with a close button and a footer. */
export function V2Modal({
  children,
  closeLabel,
  description,
  footer,
  onOpenChange,
  open,
  size = "default",
  title,
}: Readonly<{
  children: ReactNode;
  closeLabel: string;
  description?: string;
  footer: ReactNode;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  size?: "default" | "narrow";
  title: string;
}>) {
  const fontClassName = useV2FontClassName();

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-60 animate-in bg-v2-foreground/40 fade-in-0 motion-reduce:animate-none" />
        <Dialog.Popup
          className={cn(
            fontClassName,
            "fixed top-1/2 left-1/2 z-60 flex max-h-[calc(100svh-2rem)] w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 animate-in flex-col rounded-[1rem] bg-v2-surface font-v2-sans type-v2-body text-v2-foreground shadow-2xl fade-in-0 outline-none motion-reduce:animate-none",
            size === "narrow" ? "max-w-130" : "max-w-160",
          )}
        >
          <div className="flex items-start justify-between gap-3 border-b border-v2-border px-5 py-4.5">
            <div className="flex min-w-0 flex-col gap-1">
              <Dialog.Title className="type-v2-section-title">
                {title}
              </Dialog.Title>
              {description === undefined ? null : (
                <Dialog.Description className="text-v2-muted-foreground">
                  {description}
                </Dialog.Description>
              )}
            </div>
            <Dialog.Close
              aria-label={closeLabel}
              className="flex size-10 shrink-0 cursor-pointer items-center justify-center rounded-full text-v2-muted-foreground hover:bg-v2-track focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-v2-accent"
            >
              <XIcon aria-hidden="true" className="size-4.5" />
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto px-5 py-4.5">
            {children}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-v2-border px-5 py-3.5">
            {footer}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
