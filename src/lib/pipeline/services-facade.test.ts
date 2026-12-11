import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  log: { workflowRunId: null as string | null },
  resumeApproval: vi.fn(),
  undoStep: vi.fn(),
  approveAction: vi.fn(),
  rejectAction: vi.fn(),
  undoAction: vi.fn(),
}));

vi.mock("@/lib/workflow/app", () => ({
  getWorkflowStore: () => ({
    getActionLog: async () => state.log,
  }),
  resumeApproval: state.resumeApproval,
  getWorkflowRunnerDeps: () => ({
    registry: {},
    store: {},
    createContext: () => ({}),
  }),
  getRegistry: () => ({
    listIntegrations: () => [],
  }),
  isWorkflowDocument: () => false,
}));

vi.mock("@/lib/workflow/undo", () => ({ undoStep: state.undoStep }));

vi.mock("@/lib/actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/actions")>();
  return {
    ...actual,
    approveAction: state.approveAction,
    rejectAction: state.rejectAction,
    undoAction: state.undoAction,
  };
});

vi.mock("@/lib/google/oauth", () => ({
  getGoogleClientForUser: vi.fn(async () => ({})),
}));

vi.mock("@/lib/db", () => ({ getDb: () => ({}) }));

import { approveForUser, rejectForUser, undoForUser } from "./services";

beforeEach(() => {
  state.log = { workflowRunId: null };
  state.resumeApproval.mockReset();
  state.undoStep.mockReset();
  state.approveAction.mockReset();
  state.rejectAction.mockReset();
  state.undoAction.mockReset();
});

describe("approveForUser", () => {
  it("resumes a v2 run when the action log has a workflow_run_id", async () => {
    state.log = { workflowRunId: "run-1" };
    state.resumeApproval.mockResolvedValue({
      status: "completed",
      steps: [
        {
          stepId: "s1",
          type: "gmail.star",
          status: "done",
          summary: "starred the email",
          output: null,
          actionLogId: "log-1",
        },
      ],
    });

    const result = await approveForUser("user-1", "log-1");

    expect(state.resumeApproval).toHaveBeenCalledWith(
      "log-1",
      "user-1",
      "approved",
    );
    expect(state.approveAction).not.toHaveBeenCalled();
    expect(result).toEqual({
      actionLogId: "log-1",
      status: "done",
      summary: "starred the email",
    });
  });

  it("maps a failed v2 run to a failed approval result", async () => {
    state.log = { workflowRunId: "run-1" };
    state.resumeApproval.mockResolvedValue({
      status: "failed",
      steps: [
        {
          stepId: "s1",
          type: "gmail.star",
          status: "failed",
          summary: "Star failed",
          output: null,
          error: "Gmail says no",
          actionLogId: "log-1",
        },
      ],
    });

    const result = await approveForUser("user-1", "log-1");

    expect(result).toMatchObject({
      status: "failed",
      summary: "Star failed",
      error: "Gmail says no",
    });
  });

  it("keeps v1 behavior for rows without workflow_run_id", async () => {
    state.log = { workflowRunId: null };
    state.approveAction.mockResolvedValue({
      actionLogId: "log-1",
      status: "done",
      summary: "v1 done",
    });

    const result = await approveForUser("user-1", "log-1");

    expect(state.resumeApproval).not.toHaveBeenCalled();
    expect(state.approveAction).toHaveBeenCalledWith(
      "log-1",
      "user-1",
      expect.objectContaining({ store: expect.anything() }),
    );
    expect(result.summary).toBe("v1 done");
  });
});

describe("rejectForUser", () => {
  it("rejects a v2 run through the workflow engine", async () => {
    state.log = { workflowRunId: "run-1" };
    state.resumeApproval.mockResolvedValue({ status: "stopped", steps: [] });

    const result = await rejectForUser("user-1", "log-1");

    expect(state.resumeApproval).toHaveBeenCalledWith(
      "log-1",
      "user-1",
      "rejected",
    );
    expect(state.rejectAction).not.toHaveBeenCalled();
    expect(result).toEqual({ actionLogId: "log-1", status: "undone" });
  });

  it("keeps v1 behavior for old rows", async () => {
    state.log = { workflowRunId: null };
    state.rejectAction.mockResolvedValue({ actionLogId: "log-1", status: "undone" });

    await rejectForUser("user-1", "log-1");

    expect(state.resumeApproval).not.toHaveBeenCalled();
    expect(state.rejectAction).toHaveBeenCalled();
  });
});

describe("undoForUser", () => {
  it("undoes a v2 step with the workflow engine", async () => {
    state.log = { workflowRunId: "run-1" };
    state.undoStep.mockResolvedValue({
      actionLogId: "log-1",
      alreadyUndone: false,
    });

    const result = await undoForUser("user-1", "log-1");

    expect(state.undoStep).toHaveBeenCalledWith(
      "log-1",
      "user-1",
      expect.objectContaining({ registry: expect.anything() }),
    );
    expect(state.undoAction).not.toHaveBeenCalled();
    expect(result).toEqual({ actionLogId: "log-1", alreadyUndone: false });
  });

  it("keeps v1 behavior for old rows", async () => {
    state.log = { workflowRunId: null };
    state.undoAction.mockResolvedValue({
      actionLogId: "log-1",
      alreadyUndone: true,
    });

    const result = await undoForUser("user-1", "log-1");

    expect(state.undoStep).not.toHaveBeenCalled();
    expect(state.undoAction).toHaveBeenCalled();
    expect(result.alreadyUndone).toBe(true);
  });
});
