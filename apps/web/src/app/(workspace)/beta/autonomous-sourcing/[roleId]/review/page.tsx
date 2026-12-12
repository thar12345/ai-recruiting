import { notFound } from "next/navigation";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { buttonVariants } from "@/components/ui/button";

import { loadAutonomousSourcingReviewData } from "@/features/autonomous-sourcing/autonomous-sourcing-review-data";
import { AutonomousSourcingReviewScreen } from "@/features/autonomous-sourcing/components/autonomous-sourcing-review-screen";
import { requireMember } from "@/lib/auth/require-member";

export default async function AutonomousSourcingReviewPage(
  props: PageProps<"/beta/autonomous-sourcing/[roleId]/review">,
) {
  await requireMember();
  const { roleId } = await props.params;
  const searchParams = await props.searchParams;
  const includeAboveBudget = searchParams.includeAboveBudget === "1";
  const state = await loadAutonomousSourcingReviewData(
    roleId,
    includeAboveBudget,
  );
  const t = await getTranslations("Product.Compensation");

  if (state.status === "not_found") notFound();
  if (state.status === "unavailable") {
    throw new Error("Autonomous sourcing review data is unavailable.");
  }

  const aboveBudgetCount = state.view.aboveBudgetCount ?? 0;
  const revealHref = includeAboveBudget
    ? (`/beta/autonomous-sourcing/${roleId}/review` as const)
    : (`/beta/autonomous-sourcing/${roleId}/review?includeAboveBudget=1` as const);
  return (
    <div className="flex flex-col gap-4">
      {aboveBudgetCount > 0 ? (
        <div className="mx-auto flex w-full max-w-3xl">
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={revealHref}
          >
            {includeAboveBudget
              ? t("hideAboveBudget")
              : t("includeAboveBudget", { count: aboveBudgetCount })}
          </Link>
        </div>
      ) : null}
      <AutonomousSourcingReviewScreen view={state.view} />
    </div>
  );
}
