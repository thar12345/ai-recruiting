import { getTranslations } from "next-intl/server";

import { ProvenaMark } from "@/components/product/provena-mark";
import { Button } from "@/components/ui/button";
import { signInWithGoogle } from "@/lib/auth/actions";

export default async function LoginPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-6">
      <div className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <ProvenaMark alt={t("appName")} className="size-12" priority />
        <form action={signInWithGoogle}>
          <Button type="submit" variant="outline" size="lg">
            {t("signIn")}
          </Button>
        </form>
      </div>
    </main>
  );
}
