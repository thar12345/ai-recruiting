import { TasksScreen } from "@/features/tasks/components/tasks-screen";
import { loadTasksPageData } from "@/features/tasks/tasks-data";
import { requireMember } from "@/lib/auth/require-member";

export default async function TasksPage() {
  await requireMember();
  return <TasksScreen state={await loadTasksPageData()} />;
}
