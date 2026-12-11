import { describe, expect, it } from "vitest";
import type { ReportRow } from "../../src/reports/reports";
import {
  buildTaskHandle,
  cancelTask,
  readTask,
  TASK_NOT_FOUND,
  toTaskStatus,
  type TaskDeps,
} from "../../src/tasks/task-status";

const report: ReportRow = {
  report_id: "task-1",
  year: 2025,
  status: "awaiting_approval",
  summary: null,
  reason: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:01:00Z",
};

function deps(overrides: Partial<TaskDeps> = {}): TaskDeps & { terminated: string[]; cancelled: string[] } {
  const terminated: string[] = [];
  const cancelled: string[] = [];
  const base: TaskDeps = {
    findReport: async (taskId) => (taskId === "task-1" ? report : null),
    getWorkflow: async () => ({
      status: async () => ({ status: "waiting" }),
      terminate: async () => {
        terminated.push("task-1");
      },
    }),
    markCancelled: async (taskId) => {
      cancelled.push(taskId);
    },
  };
  return Object.assign({ ...base, ...overrides }, { terminated, cancelled }) as TaskDeps & {
    terminated: string[];
    cancelled: string[];
  };
}

describe("task status", () => {
  it("maps Workflow statuses to the task lifecycle", () => {
    expect(toTaskStatus("queued")).toBe("working");
    expect(toTaskStatus("running")).toBe("working");
    expect(toTaskStatus("waiting")).toBe("input_required");
    expect(toTaskStatus("complete")).toBe("completed");
    expect(toTaskStatus("errored")).toBe("failed");
    expect(toTaskStatus("terminated")).toBe("cancelled");
  });

  it("builds a handle from the report and the Workflow status", () => {
    const handle = buildTaskHandle(report, { status: "waiting" });
    expect(handle).toMatchObject({
      taskId: "task-1",
      status: "input_required",
      pollInterval: 3000,
    });
    expect(handle.statusMessage).toMatch(/approval/i);
  });

  it("reads a task of the caller's company", async () => {
    const result = await readTask(deps(), "task-1");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.task.status).toBe("input_required");
  });

  it("refuses another company's task with the same message as a missing one", async () => {
    const foreign = await readTask(deps(), "task-b");
    const missing = await readTask(deps(), "does-not-exist");
    expect(foreign).toEqual({ ok: false, message: TASK_NOT_FOUND });
    expect(missing).toEqual({ ok: false, message: TASK_NOT_FOUND });
  });

  it("cancelling terminates the Workflow and records it", async () => {
    const d = deps();
    const result = await cancelTask(d, "task-1");
    expect(result.ok).toBe(true);
    expect(d.terminated).toEqual(["task-1"]);
    expect(d.cancelled).toEqual(["task-1"]);
  });

  it("refuses to cancel another company's task, and never terminates it", async () => {
    const d = deps();
    const result = await cancelTask(d, "task-b");
    expect(result).toEqual({ ok: false, message: TASK_NOT_FOUND });
    expect(d.terminated).toEqual([]);
  });

  it("does not cancel a finished task", async () => {
    const d = deps({
      getWorkflow: async () => ({
        status: async () => ({ status: "complete" }),
        terminate: async () => {
          d.terminated.push("task-1");
        },
      }),
    });
    const result = await cancelTask(d, "task-1");
    expect(result.ok).toBe(false);
    expect(d.terminated).toEqual([]);
  });
});
