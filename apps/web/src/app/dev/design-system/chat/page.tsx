import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/lib/auth/require-member";

import { ChatSpecimens } from "./chat-specimens";

export default async function ChatComponentsPage() {
  if (process.env.NODE_ENV !== "development") {
    notFound();
  }

  await requireMember();
  const t = await getTranslations("DesignSystem.chatKit");

  return (
    <main className="min-h-svh bg-background px-4 py-8 text-foreground sm:px-6 sm:py-12">
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-10">
        <header className="flex flex-col items-start gap-3 border-b pb-8">
          <Link
            className={buttonVariants({ size: "sm", variant: "outline" })}
            href="/dev/design-system"
          >
            {t("backLink")}
          </Link>
          <h1 className="font-heading text-4xl font-semibold tracking-tight text-balance">
            {t("title")}
          </h1>
          <p className="max-w-2xl text-pretty text-muted-foreground">
            {t("description")}
          </p>
        </header>
        <ChatSpecimens />
      </div>
    </main>
  );
}
