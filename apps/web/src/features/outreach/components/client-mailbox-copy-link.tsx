"use client";

import { useId, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

const subscribeToOrigin = () => () => undefined;
const readOrigin = () => location.origin;
const serverOrigin = () => "";

export function ClientMailboxCopyLink({
  path,
  kind,
}: Readonly<{ path: string; kind: "connection" | "admin" }>) {
  const t = useTranslations("Product.Outreach.clientMailbox");
  const id = useId();
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );
  // The browser's origin is the destination the CPL is actually using; a
  // forwarded Host header must never choose where a bearer link points.
  const origin = useSyncExternalStore(
    subscribeToOrigin,
    readOrigin,
    serverOrigin,
  );
  const value = origin === "" ? path : new URL(path, origin).href;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>
        {kind === "connection" ? t("connectionLink") : t("adminLink")}
      </Label>
      <div className="flex min-w-0 flex-wrap gap-2">
        <Input id={id} readOnly value={value} className="min-w-0 flex-1" />
        <Button
          variant="outline"
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(value);
              setCopyState("copied");
            } catch {
              setCopyState("failed");
            }
          }}
        >
          {copyState === "copied" ? t("copied") : t("copy")}
        </Button>
      </div>
      {copyState === "failed" ? (
        <p role="status" className="type-caption text-muted-foreground">
          {t("copyFailed")}
        </p>
      ) : null}
    </div>
  );
}
