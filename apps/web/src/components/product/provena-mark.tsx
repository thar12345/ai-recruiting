import Image from "next/image";

import { cn } from "@/lib/utils";

type ProvenaMarkProps = {
  alt?: string;
  className?: string;
  priority?: boolean;
};

export function ProvenaMark({
  alt = "",
  className,
  priority = false,
}: ProvenaMarkProps) {
  return (
    <Image
      src="/brand/provena-logo.png"
      alt={alt}
      width={28}
      height={32}
      className={cn("size-7 object-contain", className)}
      priority={priority}
    />
  );
}
