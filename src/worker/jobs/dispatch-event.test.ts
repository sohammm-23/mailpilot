import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { GoogleNotConnectedError } from "@/lib/google/oauth";
import type {
  Integration,
  JsonObject,
  TriggerDef,
  Workflow,
} from "@/lib/workflow/types";
import { createRegistry } from "@/lib/workflow/registry";

const prefilterMocks = vi.hoisted(() => ({
  matchesSearchQuery: vi.fn(),
  attachmentMatches: vi.fn(),
  isMailpilotMessageEvent: vi.fn(),
}));

vi.mock("@/lib/integrations/gmail/triggers", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/integrations/gmail/triggers")>();
  return {
    ...actual,
    matchesSearchQuery: prefilterMocks.matchesSearchQuery,
    attachmentMatches: prefilterMocks.attachmentMatches,
    isMailpilotMessageEvent: prefilterMocks.isMailpilotMessageEvent,
  };
});

import {
  dispatchEvent,
  type DispatchAutomation,
  type DispatchEventDeps,
} from "./dispatch-event";

function triggerDef(
  type: string,
  configSchema: z.ZodType<JsonObject>,
  matches: () => boolean = () => true,
): TriggerDef {
  return {
    type,
    title: type,
    description: type,
    configSchema,
    configFields: [],
    outputFields: [],
    matches,
    hydrate: async () => ({}),
  };
}

function makeRegistry(
  matches: { newEmail?: () => boolean } = {},
): ReturnType<typeof createRegistry> {
  const integration: Integration = {
    id: "gmail",
    title: "Gmail",
    description: "test",
    connection: "google",
    triggers: [
      triggerDef(
        "gmail.new_email",
        z.object({
          from: z.string().optional(),
          subjectContains: z.string().optional(),
          label: z.string().optional(),
          hasAttachment: z.boolean().optional(),
        }),
        matches.newEmail ?? (() => true),
      ),
      triggerDef(
        "gmail.new_email_matching_search",
        z.object({ query: z.string() }),
      ),
      triggerDef(
        "gmail.new_attachment",
        z.object({
          filenameContains: z.string().optional(),
          mimeType: z.string().optional(),
        }),
      ),
      triggerDef("calendar.event_created", z.object({})),
    ],
    actions: [],
  };
  return createRegistry([integration]);
}

function workflow(triggerType: string, config: JsonObject = {}): Workflow {
  return {
    version: 2,
    trigger: { type: triggerType, config },
    steps: [{ id: "s1", type: "filter", input: {} }],
  };
}

function automation(
  id: string,
  triggerType: string | null,
  compiledRule: unknown,
): DispatchAutomation {
  return { id, userId: "user-1", triggerType, compiledRule, mode: "auto" };
}

const EVENT = {
  userId: "user-1",
  triggerType: "gmail.new_email",
  eventId: "m1",
  ref: { gmailId: "m1" },
  occurredAt: "2026-01-01T00:00:00.000Z",
};

function deps(
  automations: DispatchAutomation[],
  overrides: Partial<DispatchEventDeps> = {},
): DispatchEventDeps & { enqueueRun: ReturnType<typeof vi.fn> } {
  return {
    registry: makeRegistry(),
    loadAutomations: vi.fn(async () => automations),
    getServices: vi.fn(async () => ({
      gmail: {} as never,
      calendar: {} as never,
    })),
    enqueueRun: vi.fn(async () => {}),
    logger: { warn: vi.fn() },
    ...overrides,
  } as DispatchEventDeps & { enqueueRun: ReturnType<typeof vi.fn> };
}

beforeEach(() => {
  prefilterMocks.matchesSearchQuery.mockReset();
  prefilterMocks.attachmentMatches.mockReset();
  prefilterMocks.isMailpilotMessageEvent.mockReset();
  prefilterMocks.matchesSearchQuery.mockResolvedValue(true);
  prefilterMocks.attachmentMatches.mockResolvedValue(true);
  prefilterMocks.isMailpilotMessageEvent.mockResolvedValue(false);
});

describe("dispatchEvent fan-out", () => {
  it("enqueues new-email, matching-search and attachment automations for one sync event", async () => {
    const d = deps([
      automation("a-email", "gmail.new_email", workflow("gmail.new_email")),
      automation(
        "a-search",
        "gmail.new_email_matching_search",
        workflow("gmail.new_email_matching_search", { query: "from:amazon.in" }),
      ),
      automation(
        "a-attachment",
        "gmail.new_attachment",
        workflow("gmail.new_attachment"),
      ),
      automation(
        "a-calendar",
        "calendar.event_created",
        workflow("calendar.event_created"),
      ),
    ]);

    const count = await dispatchEvent(EVENT, d);

    expect(count).toBe(3);
    expect(d.enqueueRun.mock.calls.map(([data]) => data.automationId)).toEqual([
      "a-email",
      "a-search",
      "a-attachment",
    ]);
    expect(prefilterMocks.matchesSearchQuery).toHaveBeenCalledWith(
      expect.anything(),
      "from:amazon.in",
      "m1",
    );
    expect(prefilterMocks.attachmentMatches).toHaveBeenCalledWith(
      expect.anything(),
      "m1",
      expect.any(Object),
    );
  });

  it("applies matchesSearchQuery and attachmentMatches prefilters", async () => {
    prefilterMocks.matchesSearchQuery.mockResolvedValue(false);
    prefilterMocks.attachmentMatches.mockResolvedValue(false);

    const d = deps([
      automation(
        "a-search",
        "gmail.new_email_matching_search",
        workflow("gmail.new_email_matching_search", { query: "from:amazon.in" }),
      ),
      automation(
        "a-attachment",
        "gmail.new_attachment",
        workflow("gmail.new_attachment"),
      ),
    ]);

    expect(await dispatchEvent(EVENT, d)).toBe(0);
    expect(d.enqueueRun).not.toHaveBeenCalled();
  });

  it("applies the trigger's synchronous matches() pre-check", async () => {
    const d = deps(
      [automation("a-email", "gmail.new_email", workflow("gmail.new_email"))],
      { registry: makeRegistry({ newEmail: () => false }) },
    );

    expect(await dispatchEvent(EVENT, d)).toBe(0);
    expect(d.enqueueRun).not.toHaveBeenCalled();
  });

  it("ignores mail sent by mailpilot (X-Mailpilot loop guard)", async () => {
    prefilterMocks.isMailpilotMessageEvent.mockResolvedValue(true);

    const d = deps([
      automation("a-email", "gmail.new_email", workflow("gmail.new_email")),
      automation(
        "a-search",
        "gmail.new_email_matching_search",
        workflow("gmail.new_email_matching_search", { query: "from:x" }),
      ),
      automation(
        "a-attachment",
        "gmail.new_attachment",
        workflow("gmail.new_attachment"),
      ),
    ]);

    expect(await dispatchEvent(EVENT, d)).toBe(0);
    expect(d.enqueueRun).not.toHaveBeenCalled();
    // The header is checked once per event, not once per automation.
    expect(prefilterMocks.isMailpilotMessageEvent).toHaveBeenCalledTimes(1);
  });

  it("migrates a v1 automation whose trigger_type is still null", async () => {
    const v1Rule = {
      trigger: { type: "new_email" },
      conditions: { all: [{ type: "from_domain", value: "acme.com" }] },
      actions: [{ type: "star" }],
    };

    const d = deps([automation("a-v1", null, v1Rule)]);

    expect(await dispatchEvent(EVENT, d)).toBe(1);
    expect(d.enqueueRun).toHaveBeenCalledWith({
      automationId: "a-v1",
      event: EVENT,
    });
  });

  it("derives the trigger type from a v2 document when trigger_type is null", async () => {
    const d = deps([
      automation(
        "a-null-v2",
        null,
        workflow("gmail.new_email_matching_search", { query: "has:attachment" }),
      ),
    ]);

    expect(await dispatchEvent(EVENT, d)).toBe(1);
    expect(prefilterMocks.matchesSearchQuery).toHaveBeenCalled();
  });

  it("logs and skips when Google is not connected", async () => {
    const logger = { warn: vi.fn() };
    const d = deps(
      [
        automation(
          "a-search",
          "gmail.new_email_matching_search",
          workflow("gmail.new_email_matching_search", { query: "from:x" }),
        ),
      ],
      {
        getServices: vi.fn(async () => {
          throw new GoogleNotConnectedError("user-1");
        }),
        logger,
      },
    );

    await expect(dispatchEvent(EVENT, d)).resolves.toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      "Google account is not connected; skipping message",
      expect.objectContaining({ userId: "user-1", eventId: "m1" }),
    );
    expect(d.enqueueRun).not.toHaveBeenCalled();
  });

  it("skips automations with an unparseable rule", async () => {
    const logger = { warn: vi.fn() };
    const d = deps([automation("a-broken", "gmail.new_email", { nope: true })], {
      logger,
    });

    expect(await dispatchEvent(EVENT, d)).toBe(0);
    expect(logger.warn).toHaveBeenCalledWith(
      "skipping automation with an unparseable rule",
      expect.objectContaining({ automationId: "a-broken" }),
    );
  });
});
