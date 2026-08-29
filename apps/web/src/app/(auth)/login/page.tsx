import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LogInIcon } from "lucide-react";

import { ProvenaMark } from "@/components/product/provena-mark";
import { Button } from "@/components/ui/button";

export default async function LoginPage() {
  const t = await getTranslations("Product.Auth");

  return (
    <main className="flex min-h-svh items-center justify-center bg-background p-6">
      <section className="flex w-full max-w-sm flex-col items-center gap-6 text-center">
        <div className="flex flex-col items-center gap-3">
          <ProvenaMark className="size-12" priority />
          <h1 className="font-heading text-xl font-semibold tracking-tight">
            {t("appName")}
          </h1>
        </div>
        <Button
          render={<Link href="/roles" />}
          nativeButton={false}
          variant="outline"
          size="lg"
        >
          <LogInIcon data-icon="inline-start" />
          {t("signIn")}
        </Button>
      </section>
    </main>
  );
}
