import { getTranslations } from "next-intl/server";

import { deploymentEnvironmentAccent } from "@/design-system/environment-accent";
import { v2FontVariables } from "@/features/v2/fonts";
import { sampleHeldReplyCountPlaceholder } from "@/features/v2/shell/held-reply-count-placeholder";
import { V2ShellProvider } from "@/features/v2/shell/v2-shell-provider";
import { V2Sidebar } from "@/features/v2/shell/v2-sidebar";
import { cn } from "@/lib/utils";

export default async function V2Layout({ children }: LayoutProps<"/v2">) {
  const t = await getTranslations("V2.Shell");

  return (
    <div
      className={cn(
        v2FontVariables,
        "flex min-h-svh flex-col bg-v2-surface font-v2-sans type-v2-body text-v2-foreground md:flex-row",
      )}
    >
      <a
        href="#v2-main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-80 focus:rounded-full focus:bg-v2-accent focus:px-4 focus:py-2 focus:font-semibold focus:text-v2-accent-foreground focus:outline-2 focus:outline-offset-2 focus:outline-v2-accent"
      >
        {t("skipLink")}
      </a>
      <V2ShellProvider
        fontClassName={v2FontVariables}
        initialHeldReplyCount={sampleHeldReplyCountPlaceholder}
      >
        <V2Sidebar environment={deploymentEnvironmentAccent} />
        <main
          id="v2-main"
          className="min-w-0 flex-1 px-4 py-6 md:px-10 md:pt-8 md:pb-12"
        >
          {children}
        </main>
      </V2ShellProvider>
    </div>
  );
}
