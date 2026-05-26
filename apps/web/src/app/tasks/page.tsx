import { DashboardPage } from "../../components/dashboard-page";
import { LiveRefresh } from "../../components/live-refresh";
import {
  fetchApprovals,
  fetchEventVersion,
  fetchRepositoryProfiles,
  fetchTasks,
} from "../../lib/api";

export default async function TasksPage() {
  const [tasks, approvals, repositoryProfiles, eventVersion] = await Promise.all([
    fetchTasks(),
    fetchApprovals(),
    fetchRepositoryProfiles(),
    fetchEventVersion(),
  ]);

  return (
    <>
      <LiveRefresh initialEventVersion={eventVersion} />
      <DashboardPage
        tasks={tasks}
        approvals={approvals}
        repositoryProfiles={repositoryProfiles}
      />
    </>
  );
}
