import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { PageState } from "@/components/page-state";
import { Button } from "@/components/ui/button";

export default async function NotAuthorizedPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <PageState
      eyebrow={t("notAuthorized.eyebrow")}
      title={t("notAuthorized.title")}
      description={t("notAuthorized.description")}
      action={
        <Button
          render={<Link href="/login" />}
          nativeButton={false}
          variant="link"
        >
          {t("signOut")}
        </Button>
      }
    />
  );
}
