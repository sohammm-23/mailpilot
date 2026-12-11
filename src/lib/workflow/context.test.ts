import { describe, expect, it, vi } from "vitest";

import type { LLMProvider } from "@/lib/llm/types";
import {
  createStepContextFactory,
  type StepContextParams,
} from "@/lib/workflow/context";

function params(overrides: Partial<StepContextParams> = {}): StepContextParams {
  return {
    userId: "user-1",
    automationId: "automation-1",
    eventId: "event-1",
    dryRun: false,
    ...overrides,
  };
}

describe("createStepContextFactory", () => {
  it("memoizes the LLM provider per run", async () => {
    const provider = {
      id: "fake",
      generateJSON: vi.fn(),
    } as unknown as LLMProvider;
    const getProvider = vi.fn(async () => provider);
    const factory = createStepContextFactory({ getProvider });
    const ctx = factory(params());

    await expect(ctx.getLlm()).resolves.toBe(provider);
    await expect(ctx.getLlm()).resolves.toBe(provider);
    expect(getProvider).toHaveBeenCalledTimes(1);
    expect(getProvider).toHaveBeenCalledWith("user-1");
  });

  it("memoizes Google services per run", async () => {
    const services = { gmail: {}, calendar: {} };
    const createGoogleServices = vi.fn(async () => services);
    const ctx = createStepContextFactory({
      createGoogleServices: createGoogleServices as never,
    })(params());

    await expect(ctx.get("google")).resolves.toBe(services);
    await expect(ctx.get("google")).resolves.toBe(services);
    expect(createGoogleServices).toHaveBeenCalledTimes(1);
  });

  it("memoizes the push service per run", async () => {
    const service = { send: vi.fn() };
    const createPushService = vi.fn(() => service);
    const ctx = createStepContextFactory({ createPushService })(params());

    await expect(ctx.get("push")).resolves.toBe(service);
    await expect(ctx.get("push")).resolves.toBe(service);
    expect(createPushService).toHaveBeenCalledTimes(1);
    expect(createPushService).toHaveBeenCalledWith("user-1");
  });

  it("does not share memoized clients between two runs", async () => {
    const createGoogleServices = vi.fn(async () => ({ run: createGoogleServices.mock.calls.length }));
    const factory = createStepContextFactory({
      createGoogleServices: createGoogleServices as never,
    });

    const first = await factory(params()).get("google");
    const second = await factory(params()).get("google");

    expect(first).not.toBe(second);
    expect(createGoogleServices).toHaveBeenCalledTimes(2);
  });

  it("throws a clear error for connections that do not exist yet", async () => {
    const ctx = createStepContextFactory()(params());

    await expect(ctx.get("ios")).rejects.toThrow(
      /"ios" connection is not available yet/,
    );
  });

  it("passes identity, dry-run flag and the injected clock through", () => {
    const now = new Date("2026-05-01T10:00:00.000Z");
    const ctx = createStepContextFactory({ now: () => now })(
      params({ automationId: null, dryRun: true }),
    );

    expect(ctx.userId).toBe("user-1");
    expect(ctx.automationId).toBeNull();
    expect(ctx.eventId).toBe("event-1");
    expect(ctx.dryRun).toBe(true);
    expect(ctx.now()).toBe(now);
  });
});
