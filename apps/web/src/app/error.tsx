"use client";

import * as Sentry from "@sentry/nextjs";
import { useTranslations } from "next-intl";
import { useEffect } from "react";

import { DocumentTitle } from "@/components/document-title";
import { PageState } from "@/components/page-state";
import { Button } from "@/components/ui/button";

type ErrorProps = {
  error: Error & { digest?: string };
  retry: () => void;
};

export default function Error({ error, retry }: ErrorProps) {
  const t = useTranslations("AppState.error");

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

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
