import { useTranslations } from "next-intl";

import { V2Tag } from "../../kit/v2-tag";
import type { HomeDueTask } from "../../sample-data/home";
import { homeRoleLabel } from "../home-labels";
import { homeTaskHref, sortDueTasks } from "../home-lists";
import type { HomeSectionStatus } from "../use-home-section";
import { HomeList, HomeListRow } from "./home-list";

function DueTaskRow({ task }: Readonly<{ task: HomeDueTask }>) {
  const t = useTranslations("V2.Home.due");
  const { companyName: company, title: role } = homeRoleLabel(task.roleId);
  let title: string;
  let detail: string;

  switch (task.kind) {
    case "chaseDecision":
      title = t("tasks.chaseDecision.title");
      detail = t("tasks.chaseDecision.detail", {
        role,
        company,
        businessDays: task.businessDays,
      });
      break;
    case "approveTemplate":
      title = t("tasks.approveTemplate.title");
      detail = t("tasks.approveTemplate.detail", {
        role,
        company,
        days: task.draftedDaysAgo,
      });
      break;
    case "chaseBooking":
      title = t("tasks.chaseBooking.title");
      detail = t("tasks.chaseBooking.detail", {
        role,
        company,
        days: task.daysSinceIntro,
      });
      break;
    case "reviewBrief":
      title = t("tasks.reviewBrief.title");
      detail = t("tasks.reviewBrief.detail", {
        role,
        count: task.decisionCount,
      });
      break;
  }

  return (
    <HomeListRow
      href={homeTaskHref(task)}
      title={title}
      detail={detail}
      tag={
        <V2Tag tone={task.due === "overdue" ? "warning" : "positive"}>
          {t(`tags.${task.due}`)}
        </V2Tag>
      }
    />
  );
}

/** Tasks with a deadline, overdue ones first. Alerts never appear here. */
export function HomeDueList({
  onRetry,
  status,
  tasks,
}: Readonly<{
  onRetry: () => void;
  status: HomeSectionStatus;
  tasks: readonly HomeDueTask[];
}>) {
  const t = useTranslations("V2.Home.due");

  return (
    <HomeList
      title={t("title")}
      countLabel={t("count", { count: tasks.length })}
      emptyLabel={t("empty")}
      rowCount={tasks.length}
      onRetry={onRetry}
      status={status}
    >
      {sortDueTasks(tasks).map((task) => (
        <DueTaskRow key={task.id} task={task} />
      ))}
    </HomeList>
  );
}
