import Image from "next/image";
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
            {/* Google requires the G mark to remain in its official colors. */}
            <Image
              src="/brand/google-g.png"
              alt=""
              width={200}
              height={204}
              className="h-4 w-auto"
              data-icon="inline-start"
              data-slot="google-mark"
              aria-hidden="true"
              unoptimized
            />
            {t("signIn")}
          </Button>
        </form>
      </div>
    </main>
  );
}
