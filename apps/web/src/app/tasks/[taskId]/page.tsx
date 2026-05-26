import { fetchTaskDetail } from "../../../lib/api";
import { LiveRefresh } from "../../../components/live-refresh";
import { TaskDetailPage } from "../../../components/task-detail-page";

export default async function TaskPage({
  params,
}: {
  params: Promise<{ taskId: string }>;
}) {
  const { taskId } = await params;
  const detail = await fetchTaskDetail(taskId);

  return (
    <>
      <LiveRefresh initialEventVersion={detail.eventVersion} />
      <TaskDetailPage {...detail} />
    </>
  );
}
