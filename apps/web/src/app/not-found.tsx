import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { DocumentTitle } from "@/components/document-title";
import { PageState } from "@/components/page-state";
import { buttonVariants } from "@/components/ui/button";

export default async function NotFound() {
  const t = await getTranslations("AppState.notFound");

  return (
    <>
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <PageState
        eyebrow={t("code")}
        title={t("title")}
        description={t("description")}
        action={
          <Link className={buttonVariants({ variant: "outline" })} href="/">
            {t("home")}
          </Link>
        }
      />
    </>
  );
}
