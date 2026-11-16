"use client";

import { PanelRightOpenIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  usePackPanelHost,
  type PackOpener,
} from "@/features/chat/pack-panel-host";

/**
 * Opens a pack in the side panel. It draws nothing where the chat offers no
 * panel (the development specimens, a teammate reading a shared chat), so the
 * card falls back to its link to the Sourcing tab. It is a disclosure of the
 * panel: it says whether this pack is the one open and which region it controls.
 */
export function PackOpenButton({
  label,
  opener,
  text,
}: Readonly<{ label: string; opener: PackOpener; text: string }>) {
  const host = usePackPanelHost();
  if (host === null) return null;
  const open =
    host.location !== null &&
    host.location.packId === opener.packId.toLowerCase();
  return (
    <Button
      aria-controls="pack-panel"
      aria-expanded={open}
      aria-label={label}
      onClick={() => host.openPack(opener)}
      size="sm"
      type="button"
      variant="outline"
    >
      <PanelRightOpenIcon aria-hidden="true" data-icon="inline-start" />
      {text}
    </Button>
  );
}
