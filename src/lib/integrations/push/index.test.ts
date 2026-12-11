import { describe, expect, it, vi } from "vitest";

import { NoPushDevicesError, type PushMessage, type PushSendResult } from "@/lib/push/send";
import type { StepContext } from "@/lib/workflow/types";

import {
  pushIntegration,
  pushNotifyAction,
  pushNotifyInputSchema,
} from "./index";

function context(result: PushSendResult | Error) {
  type SendFn = (message: PushMessage) => Promise<PushSendResult>;
  const send = vi.fn<SendFn>(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
  const get = vi.fn(async () => ({ send }));
  return { ctx: { get } as unknown as StepContext, get, send };
}

const VALID = { title: "Expense logged", body: "₹349 at Swiggy" };

describe("pushNotifyInputSchema", () => {
  it("accepts a minimal notification", () => {
    expect(pushNotifyInputSchema.parse(VALID)).toEqual(VALID);
  });

  it("enforces the title and body limits", () => {
    expect(() =>
      pushNotifyInputSchema.parse({ title: "x".repeat(61), body: "ok" }),
    ).toThrow();
    expect(() =>
      pushNotifyInputSchema.parse({ title: "ok", body: "x".repeat(241) }),
    ).toThrow();
    expect(
      pushNotifyInputSchema.parse({
        title: "x".repeat(60),
        body: "x".repeat(240),
      }),
    ).toBeTruthy();
  });

  it("accepts same-origin paths and https URLs", () => {
    expect(
      pushNotifyInputSchema.parse({ ...VALID, url: "/activity" }).url,
    ).toBe("/activity");
    expect(
      pushNotifyInputSchema.parse({ ...VALID, url: "https://example.com/x?y=1" })
        .url,
    ).toBe("https://example.com/x?y=1");
  });

  it.each([
    "//evil.example/phish",
    "http://example.com",
    "javascript:alert(1)",
    "data:text/html,hello",
    "activity",
    "/\\evil.example",
    "",
  ])("rejects unsafe notification target %s", (url) => {
    expect(() => pushNotifyInputSchema.parse({ ...VALID, url })).toThrow();
  });

  it("marks the url field literal-only in the catalog", () => {
    const field = pushNotifyAction.inputFields.find((f) => f.name === "url");
    expect(field?.literalOnly).toBe(true);
  });
});

describe("push.notify action", () => {
  it("sends through the push connection and reports device counts", async () => {
    const { ctx, get, send } = context({ sent: 2, failed: 0 });

    const result = await pushNotifyAction.execute(
      { ...VALID, url: "/automations" },
      ctx,
    );

    expect(get).toHaveBeenCalledWith("push");
    expect(send).toHaveBeenCalledWith({
      title: "Expense logged",
      body: "₹349 at Swiggy",
      url: "/automations",
      tag: "mailpilot",
    });
    expect(result.output).toEqual({ sent: 2, failed: 0 });
    expect(result.summary).toBe("sent a notification to 2 device(s)");
  });

  it("omits the url when the user did not set one", async () => {
    const { ctx, send } = context({ sent: 1, failed: 0 });

    await pushNotifyAction.execute(VALID, ctx);

    expect(send.mock.calls[0]![0]).not.toHaveProperty("url");
  });

  it("fails clearly when the user has no subscribed devices", async () => {
    const { ctx } = context({ sent: 0, failed: 0 });

    await expect(pushNotifyAction.execute(VALID, ctx)).rejects.toThrow(
      NoPushDevicesError,
    );
    await expect(pushNotifyAction.execute(VALID, ctx)).rejects.toThrow(
      "No devices with notifications enabled — open Settings → Notifications",
    );
  });

  it("fails when every device rejected the notification", async () => {
    const { ctx } = context({ sent: 0, failed: 2 });

    await expect(pushNotifyAction.execute(VALID, ctx)).rejects.toThrow(
      /Could not deliver the notification to any of the 2 device/,
    );
  });

  it("reports partial delivery as success", async () => {
    const { ctx } = context({ sent: 1, failed: 1 });

    const result = await pushNotifyAction.execute(VALID, ctx);
    expect(result.output).toEqual({ sent: 1, failed: 1 });
    expect(result.summary).toBe("sent a notification to 1 device(s)");
  });

  it("re-validates the input the runner hands over", async () => {
    const { ctx, send } = context({ sent: 1, failed: 0 });

    await expect(
      pushNotifyAction.execute({ title: "", body: "x" }, ctx),
    ).rejects.toThrow();
    expect(send).not.toHaveBeenCalled();
  });
});

describe("push integration", () => {
  it("declares a side-effect action with no undo", () => {
    expect(pushIntegration.id).toBe("push");
    expect(pushIntegration.connection).toBe("push");
    expect(pushIntegration.triggers).toEqual([]);
    expect(pushIntegration.actions).toEqual([pushNotifyAction]);
    expect(pushNotifyAction.type).toBe("push.notify");
    expect(pushNotifyAction.sideEffect).toBe(true);
    expect(pushNotifyAction.undoable).toBe(false);
  });

  it("explains the Home Screen requirement in its limitations", () => {
    const limitations = pushIntegration.limitations ?? [];
    expect(limitations.join(" ")).toMatch(/Home Screen/);
    expect(limitations.join(" ")).toMatch(/where you enabled them/);
  });
});
