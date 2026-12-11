import { describe, expect, it } from "vitest";

import { createIosCommandCollector } from "./commands";
import { createIosAwareContextFactory } from "./context";
import type { StepContextFactory } from "@/lib/workflow/context";
import type { ConnectionKind, StepContext } from "@/lib/workflow/types";

function baseFactory(): StepContextFactory {
  return ({ userId, automationId, eventId, dryRun }) =>
    ({
      userId,
      automationId,
      eventId,
      dryRun,
      now: () => new Date("2026-06-01T10:00:00.000Z"),
      async getLlm() {
        throw new Error("no LLM");
      },
      async get<T = unknown>(connection: ConnectionKind): Promise<T> {
        if (connection === "google") return { kind: "google" } as T;
        throw new Error(`no ${connection}`);
      },
    }) satisfies StepContext;
}

describe("createIosAwareContextFactory", () => {
  it("resolves 'ios' to the run's collector", async () => {
    const collector = createIosCommandCollector();
    const factory = createIosAwareContextFactory(baseFactory(), collector);
    const context = factory({
      userId: "user-1",
      automationId: "automation-1",
      eventId: "event-1",
      dryRun: false,
    });

    await expect(context.get("ios")).resolves.toBe(collector);
    collector.push({ type: "speak", text: "hi" });
    expect(collector.list()).toEqual([{ type: "speak", text: "hi" }]);
  });

  it("delegates every other connection and field to the base context", async () => {
    const collector = createIosCommandCollector();
    const factory = createIosAwareContextFactory(baseFactory(), collector);
    const context = factory({
      userId: "user-2",
      automationId: null,
      eventId: "event-2",
      dryRun: true,
    });

    expect(context.userId).toBe("user-2");
    expect(context.eventId).toBe("event-2");
    expect(context.dryRun).toBe(true);
    await expect(context.get("google")).resolves.toEqual({ kind: "google" });
    await expect(context.get("push")).rejects.toThrow("no push");
  });
});
