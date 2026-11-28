import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

import { V2ActionLink } from "../../kit/v2-action-link";
import type { V2ChatPartActions } from "./actions";
import type { V2ChatTarget } from "./shared-schemas";

/**
 * A real link to a screen of the preview. It reads "Sourcing", or with
 * `withPrefix` "Open in Sourcing". The label is the screen's navigation name.
 */
export function V2ChatTargetLink({
  actions,
  className,
  target,
  withPrefix = false,
}: Readonly<{
  actions: V2ChatPartActions;
  className?: string;
  target: V2ChatTarget;
  withPrefix?: boolean;
}>) {
  const nav = useTranslations("V2.Shell.nav");
  const message = useTranslations("V2.Chat.message");
  const screen = nav(target.screen);

  return (
    <V2ActionLink
      href={actions.linkTo(target)}
      className={cn("min-h-6", className)}
    >
      {withPrefix ? message("openInScreen", { screen }) : screen}
    </V2ActionLink>
  );
}
