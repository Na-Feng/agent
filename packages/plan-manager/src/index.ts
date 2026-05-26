import type { ExecutionPlan } from "@agent/contracts";
import { getPlatformStore } from "@agent/platform-store";

export type CreatePlanInput = Omit<ExecutionPlan, "id" | "createdAt">;

export class PlanManager {
  listPlans(taskId: string): ExecutionPlan[] {
    return getPlatformStore().listExecutionPlans(taskId);
  }

  getLatestPlan(taskId: string): ExecutionPlan | undefined {
    const plans = this.listPlans(taskId);
    return plans.at(-1);
  }

  createPlan(input: CreatePlanInput): ExecutionPlan {
    return getPlatformStore().saveExecutionPlan(input);
  }

  nextPlanVersion(taskId: string): number {
    const latest = this.getLatestPlan(taskId);
    return latest ? latest.planVersion + 1 : 1;
  }
}
