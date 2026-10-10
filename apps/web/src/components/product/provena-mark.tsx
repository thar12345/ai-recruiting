import Image from "next/image";

import { cn } from "@/lib/utils";

type ProvenaMarkProps = {
  alt?: string;
  className?: string;
  priority?: boolean;
  surface?: "page" | "sidebar";
};

export function ProvenaMark({
  alt = "",
  className,
  priority = false,
  surface = "page",
}: ProvenaMarkProps) {
  return (
    <span className={cn("inline-flex size-7 shrink-0", className)}>
      {surface === "page" && (
        <Image
          src="/brand/provena-logo-black.svg"
          alt={alt}
          width={28}
          height={28}
          className="size-full object-contain dark:hidden"
          priority={priority}
        />
      )}
      <Image
        src="/brand/provena-logo.svg"
        alt={alt}
        width={28}
        height={28}
        className={cn(
          "size-full object-contain",
          surface === "page" && "hidden dark:block",
        )}
        priority={priority}
      />
    </span>
  );
}
