"use client";

import { useTranslations } from "next-intl";

import { DocumentTitle } from "@/components/document-title";
import { PageState } from "@/components/page-state";
import { Button } from "@/components/ui/button";

type ErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

export default function Error({ retry }: ErrorProps) {
  const t = useTranslations("AppState.error");

  return (
    <>
      <DocumentTitle>{t("documentTitle")}</DocumentTitle>
      <PageState
        eyebrow={t("code")}
        title={t("title")}
        description={t("description")}
        action={<Button onClick={retry}>{t("retry")}</Button>}
        announceError
      />
    </>
  );
}
