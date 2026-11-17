import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { PageState } from "@/components/page-state";
import { buttonVariants } from "@/components/ui/button";
import { requireMember } from "@/lib/auth/require-member";

export default async function NotFound() {
  await requireMember();
  const t = await getTranslations("AppState.notFound");

  return (
    <>
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <PageState
        eyebrow={t("code")}
        title={t("title")}
        description={t("description")}
        action={
          <Link
            className={buttonVariants({ variant: "outline" })}
            href="/dashboard"
          >
            {t("home")}
          </Link>
        }
      />
    </>
  );
}
