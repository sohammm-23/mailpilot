import type { Job } from "pg-boss";
import { describe, expect, it, vi } from "vitest";

import { GoogleNotConnectedError } from "@/lib/google/oauth";
import { LLMProviderError } from "@/lib/llm/types";
import type { TriggerEvent } from "@/lib/workflow/types";

import {
  runRunWorkflowJob,
  runStoredWorkflow,
  type RunWorkflowDeps,
  type StoredRunAutomation,
} from "./run-workflow";

const EVENT: TriggerEvent = {
  userId: "user-1",
  triggerType: "gmail.new_email",
  eventId: "m1",
  ref: { gmailId: "m1" },
  occurredAt: "2026-01-01T00:00:00.000Z",
};

const WORKFLOW = {
  version: 2 as const,
  trigger: { type: "gmail.new_email", config: {} },
  steps: [
    { id: "s1", type: "gmail.star", input: { gmailId: "{{trigger.gmailId}}" } },
  ],
};

function automation(
  overrides: Partial<StoredRunAutomation> = {},
): StoredRunAutomation {
  return {
    id: "automation-1",
    userId: "user-1",
    version: 2,
    mode: "auto",
    enabled: true,
    compiledRule: WORKFLOW,
    ...overrides,
  };
}

function deps(
  stored: StoredRunAutomation | null,
  overrides: Partial<RunWorkflowDeps> = {},
) {
  const run = vi.fn(async () => ({
    status: "completed" as const,
    steps: [],
  }));
  const logger = { warn: vi.fn() };
  const value: RunWorkflowDeps = {
    loadAutomation: vi.fn(async () => stored),
    run,
    logger,
    ...overrides,
  };
  return { deps: value, run, logger };
}

describe("runStoredWorkflow ownership and enabled checks", () => {
  it("runs an enabled automation owned by the event user", async () => {
    const { deps: d, run } = deps(automation());

    const result = await runStoredWorkflow("automation-1", EVENT, d);

    expect(result?.status).toBe("completed");
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "automation-1",
        userId: "user-1",
        mode: "auto",
        workflow: WORKFLOW,
      }),
      EVENT,
    );
  });

  it("skips a disabled automation", async () => {
    const { deps: d, run, logger } = deps(automation({ enabled: false }));

    await expect(
      runStoredWorkflow("automation-1", EVENT, d),
    ).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "automation is disabled; skipping run",
      expect.objectContaining({ automationId: "automation-1" }),
    );
  });

  it("skips an automation owned by another user", async () => {
    const { deps: d, run } = deps(automation({ userId: "user-2" }));

    await expect(
      runStoredWorkflow("automation-1", EVENT, d),
    ).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });

  it("skips a missing automation and an unparseable rule", async () => {
    const missing = deps(null);
    await expect(
      runStoredWorkflow("automation-1", EVENT, missing.deps),
    ).resolves.toBeNull();
    expect(missing.run).not.toHaveBeenCalled();

    const broken = deps(automation({ compiledRule: { nope: true } }));
    await expect(
      runStoredWorkflow("automation-1", EVENT, broken.deps),
    ).resolves.toBeNull();
    expect(broken.run).not.toHaveBeenCalled();
  });

  it("skips a workflow whose trigger does not match the event", async () => {
    const { deps: d, run } = deps(
      automation({
        compiledRule: {
          version: 2,
          trigger: { type: "calendar.event_created", config: {} },
          steps: [{ id: "s1", type: "filter", input: {} }],
        },
      }),
    );

    await expect(
      runStoredWorkflow("automation-1", EVENT, d),
    ).resolves.toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});

describe("runStoredWorkflow error handling", () => {
  it("completes without throwing when Google is not connected", async () => {
    const { deps: d, logger } = deps(automation(), {
      run: vi.fn(async () => {
        throw new GoogleNotConnectedError("user-1");
      }),
    });

    await expect(
      runStoredWorkflow("automation-1", EVENT, d),
    ).resolves.toBeNull();
    expect(logger.warn).toHaveBeenCalledWith(
      "Google account is not connected; completing without running",
      expect.objectContaining({ automationId: "automation-1", eventId: "m1" }),
    );
  });

  it("rethrows LLM errors so pg-boss retries", async () => {
    const { deps: d } = deps(automation(), {
      run: vi.fn(async () => {
        throw new LLMProviderError("provider down");
      }),
    });

    await expect(
      runStoredWorkflow("automation-1", EVENT, d),
    ).rejects.toBeInstanceOf(LLMProviderError);
  });

  it("ignores invalid job data", async () => {
    const logger = { warn: vi.fn() };
    const loadAutomation = vi.fn();
    await runRunWorkflowJob({ data: { automationId: "" } } as Job<unknown>, {
      loadAutomation,
      logger,
    });

    expect(loadAutomation).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "ignoring invalid job data",
      expect.any(Object),
    );
  });
});
