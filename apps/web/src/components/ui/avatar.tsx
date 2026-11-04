"use client";

import * as React from "react";

import { cn } from "@/lib/utils";

type AvatarSize = "default" | "sm" | "lg";

const AVATAR_PIXELS: Record<AvatarSize, number> = {
  default: 32,
  lg: 40,
  sm: 24,
};

type AvatarContextValue = Readonly<{
  imageLoaded: boolean;
  pixels: number;
  setImageLoaded: (loaded: boolean) => void;
}>;

const AvatarContext = React.createContext<AvatarContextValue | null>(null);

function useAvatarContext(): AvatarContextValue {
  const context = React.useContext(AvatarContext);
  if (context === null) {
    throw new Error("AvatarImage and AvatarFallback must render inside Avatar");
  }
  return context;
}

function Avatar({
  className,
  size = "default",
  ...props
}: React.ComponentProps<"span"> & {
  size?: AvatarSize;
}) {
  const [imageLoaded, setImageLoaded] = React.useState(false);
  const pixels = AVATAR_PIXELS[size];
  const context = React.useMemo(
    () => ({ imageLoaded, pixels, setImageLoaded }),
    [imageLoaded, pixels],
  );

  return (
    <AvatarContext value={context}>
      <span
        data-slot="avatar"
        data-size={size}
        className={cn(
          "group/avatar relative flex size-8 shrink-0 rounded-full select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten",
          className,
        )}
        {...props}
      />
    </AvatarContext>
  );
}

type ImageOutcome = Readonly<{ src: string; status: "loaded" | "error" }>;

/**
 * Renders a native lazy `<img>` straight away. The browser decides when to
 * fetch it, which a JavaScript preload (`new Image()`) would defeat. The image
 * stays invisible over the initials until it has loaded, and is removed when it
 * fails so the initials stay.
 */
function AvatarImage({
  alt = "",
  className,
  height,
  onError,
  onLoad,
  src: sourceProp,
  width,
  ...props
}: Omit<React.ComponentProps<"img">, "ref">) {
  const { pixels, setImageLoaded } = useAvatarContext();
  const src = typeof sourceProp === "string" ? sourceProp : undefined;
  const [outcome, setOutcome] = React.useState<ImageOutcome | null>(null);
  const status =
    src !== undefined && outcome?.src === src ? outcome.status : "loading";
  const loaded = status === "loaded";

  const settle = React.useCallback(
    (next: ImageOutcome["status"]) => {
      if (src === undefined) {
        return;
      }
      setOutcome((previous) =>
        previous?.src === src && previous.status === next
          ? previous
          : { src, status: next },
      );
    },
    [src],
  );

  // The browser can finish or fail the request before React hydrates, and the
  // `load` and `error` events are then never seen.
  const settleIfAlreadyComplete = React.useCallback(
    (image: HTMLImageElement | null) => {
      if (image?.complete === true) {
        settle(image.naturalWidth > 0 ? "loaded" : "error");
      }
    },
    [settle],
  );

  React.useLayoutEffect(() => {
    if (!loaded) {
      return;
    }
    setImageLoaded(true);
    return () => setImageLoaded(false);
  }, [loaded, setImageLoaded]);

  if (src === undefined || src === "" || status === "error") {
    return null;
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- images are third-party or uploaded and stay out of the Next.js optimizer
    <img
      {...props}
      ref={settleIfAlreadyComplete}
      alt={alt}
      data-slot="avatar-image"
      data-status={status}
      decoding="async"
      height={height ?? pixels}
      loading="lazy"
      width={width ?? pixels}
      className={cn(
        "absolute inset-0 aspect-square size-full rounded-full object-cover opacity-0 data-[status=loaded]:opacity-100",
        className,
      )}
      src={src}
      onError={(event) => {
        settle("error");
        onError?.(event);
      }}
      onLoad={(event) => {
        settle("loaded");
        onLoad?.(event);
      }}
    />
  );
}

function AvatarFallback({ className, ...props }: React.ComponentProps<"span">) {
  const { imageLoaded } = useAvatarContext();

  if (imageLoaded) {
    return null;
  }

  return (
    <span
      aria-hidden="true"
      data-slot="avatar-fallback"
      className={cn(
        "flex size-full items-center justify-center rounded-full bg-muted text-sm text-muted-foreground group-data-[size=sm]/avatar:text-xs",
        className,
      )}
      {...props}
    />
  );
}

function AvatarBadge({ className, ...props }: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="avatar-badge"
      className={cn(
        "absolute right-0 bottom-0 z-10 inline-flex items-center justify-center rounded-full bg-primary text-primary-foreground bg-blend-color ring-2 ring-background select-none",
        "group-data-[size=sm]/avatar:size-2 group-data-[size=sm]/avatar:[&>svg]:hidden",
        "group-data-[size=default]/avatar:size-2.5 group-data-[size=default]/avatar:[&>svg]:size-2",
        "group-data-[size=lg]/avatar:size-3 group-data-[size=lg]/avatar:[&>svg]:size-2",
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroup({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="avatar-group"
      className={cn(
        "group/avatar-group flex -space-x-2 *:data-[slot=avatar]:ring-2 *:data-[slot=avatar]:ring-background",
        className,
      )}
      {...props}
    />
  );
}

function AvatarGroupCount({
  className,
  ...props
}: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="avatar-group-count"
      className={cn(
        "relative flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm text-muted-foreground ring-2 ring-background group-has-data-[size=lg]/avatar-group:size-10 group-has-data-[size=sm]/avatar-group:size-6 [&>svg]:size-4 group-has-data-[size=lg]/avatar-group:[&>svg]:size-5 group-has-data-[size=sm]/avatar-group:[&>svg]:size-3",
        className,
      )}
      {...props}
    />
  );
}

export {
  Avatar,
  AvatarImage,
  AvatarFallback,
  AvatarGroup,
  AvatarGroupCount,
  AvatarBadge,
};
