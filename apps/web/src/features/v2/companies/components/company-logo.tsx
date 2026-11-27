"use client";

import { useState } from "react";

import { cn } from "@/lib/utils";

/**
 * The company's logo, or its initial when it has none or the image fails. The
 * name is written next to the logo, so the image carries no text of its own.
 */
export function CompanyLogo({
  logoSrc,
  name,
  tone,
}: Readonly<{
  logoSrc: string | null;
  name: string;
  tone: "active" | "settingUp";
}>) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const initial = Array.from(name)[0]?.toLocaleUpperCase() ?? "?";

  return (
    <span
      className={cn(
        "relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-xl type-v2-section-title",
        tone === "active"
          ? "bg-v2-accent-tint text-v2-accent"
          : "bg-v2-track text-v2-track-foreground",
      )}
    >
      {logoSrc !== null && failedSrc !== logoSrc ? (
        // eslint-disable-next-line @next/next/no-img-element -- a logo is a small static asset and stays out of the Next.js optimizer
        <img
          alt=""
          src={logoSrc}
          width={44}
          height={44}
          className="size-full object-cover"
          onError={() => setFailedSrc(logoSrc)}
        />
      ) : (
        <span aria-hidden="true">{initial}</span>
      )}
    </span>
  );
}
