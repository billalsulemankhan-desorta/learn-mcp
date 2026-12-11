import type { ReportRow } from "../reports/reports";

/** The MCP Tasks lifecycle status. */
export type TaskStatus = "working" | "input_required" | "completed" | "failed" | "cancelled";

export interface WorkflowStatusLike {
  status: string;
  error?: { message?: string } | null;
  output?: unknown;
}

/** One task handle, as tasks/get returns it. */
export interface TaskHandle {
  taskId: string;
  status: TaskStatus;
  statusMessage?: string;
  createdAt: string;
  lastUpdatedAt: string;
  pollInterval: number;
}

/** The same message for a missing task and for another company's task. */
export const TASK_NOT_FOUND = "No task with that id in your company.";

/** Maps a Cloudflare Workflow instance status to the MCP task status. */
export function toTaskStatus(workflowStatus: string): TaskStatus {
  switch (workflowStatus) {
    case "queued":
    case "running":
      return "working";
    case "waiting":
    case "waitingForPause":
    case "paused":
      return "input_required";
    case "complete":
      return "completed";
    case "errored":
      return "failed";
    case "terminated":
      return "cancelled";
    default:
      return "working";
  }
}

export function buildTaskHandle(report: ReportRow, workflow: WorkflowStatusLike): TaskHandle {
  const status = toTaskStatus(workflow.status);
  return {
    taskId: report.report_id,
    status,
    statusMessage:
      workflow.error?.message ??
      report.reason ??
      (status === "input_required"
        ? "Waiting for a manager's approval."
        : status === "working"
          ? "Building the report."
          : undefined),
    createdAt: report.created_at,
    lastUpdatedAt: report.updated_at,
    pollInterval: 3000,
  };
}

export interface TaskDeps {
  /** Row-level security already hides other companies' reports. */
  findReport(taskId: string): Promise<ReportRow | null>;
  getWorkflow(taskId: string): Promise<{
    status(): Promise<WorkflowStatusLike>;
    terminate(): Promise<void>;
  }>;
  markCancelled(taskId: string): Promise<void>;
}

export type TaskRead =
  | { ok: true; task: TaskHandle; report: ReportRow; output: unknown }
  | { ok: false; message: string };

/**
 * Reads one task. The report row is looked up FIRST under the caller's company,
 * so a guessed id from another company is refused before the Workflow is asked
 * anything.
 */
export async function readTask(deps: TaskDeps, taskId: string): Promise<TaskRead> {
  const report = await deps.findReport(taskId);
  if (!report) return { ok: false, message: TASK_NOT_FOUND };
  const instance = await deps.getWorkflow(taskId);
  const status = await instance.status();
  return { ok: true, task: buildTaskHandle(report, status), report, output: status.output ?? null };
}

export interface CancelResult {
  ok: boolean;
  message: string;
}

/** Cancelling terminates the Workflow run and records why. */
export async function cancelTask(deps: TaskDeps, taskId: string): Promise<CancelResult> {
  const report = await deps.findReport(taskId);
  if (!report) return { ok: false, message: TASK_NOT_FOUND };

  const instance = await deps.getWorkflow(taskId);
  const status = await instance.status();
  if (status.status === "complete" || status.status === "terminated") {
    return { ok: false, message: `Task ${taskId} has already finished (${status.status}).` };
  }

  await instance.terminate();
  await deps.markCancelled(taskId);
  return { ok: true, message: `Cancelled task ${taskId}.` };
}
