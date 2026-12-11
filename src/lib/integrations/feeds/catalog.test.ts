import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { FieldSpec, JsonObject, TriggerEvent } from "@/lib/workflow/types";

import { feedsIntegration } from "./index";
import {
  hydrateFeedItem,
  matchesKeywords,
  normalizeFeedUrl,
} from "./shared";
import { newItemTrigger } from "./triggers";

type ZodObjectLike = { shape: Record<string, z.ZodType> };

function isZodObject(schema: unknown): schema is ZodObjectLike {
  return (
    typeof schema === "object" &&
    schema !== null &&
    "shape" in schema &&
    typeof (schema as { shape?: unknown }).shape === "object"
  );
}

function expectFieldsInSync(schema: unknown, fields: FieldSpec[], label: string) {
  expect(isZodObject(schema), `${label} must be a Zod object`).toBe(true);
  if (!isZodObject(schema)) return;

  expect(
    fields.map((field) => field.name).sort(),
    `${label} FieldSpec names`,
  ).toEqual(Object.keys(schema.shape).sort());

  for (const field of fields) {
    const optional = schema.shape[field.name].safeParse(undefined).success;
    expect(Boolean(field.required), `${label}.${field.name} required flag`).toBe(
      !optional,
    );
  }
}

function event(ref: JsonObject): TriggerEvent {
  return {
    userId: "user-1",
    triggerType: "feeds.new_item",
    eventId: "item-1",
    ref,
    occurredAt: "2026-12-10T12:20:00.000Z",
  };
}

describe("feeds integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(feedsIntegration.id).toBe("feeds");
    expect(feedsIntegration.connection).toBe("none");

    for (const trigger of feedsIntegration.triggers) {
      expectFieldsInSync(trigger.configSchema, trigger.configFields, trigger.type);
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    for (const action of feedsIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("uses unique feeds.* types and literal-only URLs", () => {
    const triggerTypes = feedsIntegration.triggers.map((trigger) => trigger.type);
    const actionTypes = feedsIntegration.actions.map((action) => action.type);

    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of [...triggerTypes, ...actionTypes]) {
      expect(type).toMatch(/^feeds\./);
    }

    expect(
      newItemTrigger.configFields.find((field) => field.name === "url")?.literalOnly,
    ).toBe(true);
    expect(feedsIntegration.actions[0]?.sideEffect).toBe(false);
    expect(feedsIntegration.actions[0]?.undoable).toBe(false);
  });

  it("marks item text untrusted", () => {
    expect(
      newItemTrigger.outputFields.find((field) => field.name === "title")?.untrusted,
    ).toBe(true);
    expect(
      newItemTrigger.outputFields.find((field) => field.name === "summary")?.untrusted,
    ).toBe(true);
  });

  it("documents public-only/read-only limitations", () => {
    const limitations = feedsIntegration.limitations?.join(" ") ?? "";
    expect(limitations).toContain("Reads public feeds only; can't post or comment");
    expect(limitations).toMatch(/Reddit/);
  });
});

describe("normalizeFeedUrl", () => {
  it.each([
    ["r/india", "https://www.reddit.com/r/india/.rss"],
    ["/r/india/", "https://www.reddit.com/r/india/.rss"],
    ["https://www.reddit.com/r/india", "https://www.reddit.com/r/india/.rss"],
    ["https://www.reddit.com/r/india/.rss", "https://www.reddit.com/r/india/.rss"],
    ["reddit.com/r/India", "https://www.reddit.com/r/India/.rss"],
  ])("maps %s to the public Reddit feed", (input, expected) => {
    expect(normalizeFeedUrl(input)).toBe(expected);
  });

  it("adds https to bare domains and keeps normal URLs", () => {
    expect(normalizeFeedUrl("blog.example.com/feed.xml")).toBe(
      "https://blog.example.com/feed.xml",
    );
    expect(normalizeFeedUrl("https://example.com/feed?x=1")).toBe(
      "https://example.com/feed?x=1",
    );
  });

  it("rejects nonsense", () => {
    expect(() => normalizeFeedUrl("")).toThrow();
    expect(() => normalizeFeedUrl("not a url")).toThrow();
  });
});

describe("feed matching and hydration", () => {
  it("matches keywords against title and summary, case-insensitively", () => {
    expect(matchesKeywords(["bengaluru"], "Metro in Bengaluru", "")).toBe(true);
    expect(matchesKeywords(["metro"], "", "The new METRO line")).toBe(true);
    expect(matchesKeywords(["chennai"], "Metro in Bengaluru", "")).toBe(false);
    expect(matchesKeywords(undefined, "anything", "")).toBe(true);
    expect(matchesKeywords([], "anything", "")).toBe(true);
  });

  it("uses the same keywords in the trigger's matches prefilter", () => {
    const config = { url: "r/india", keywords: ["nainital", "metro"] };
    expect(
      newItemTrigger.matches?.(
        config,
        event({ title: "A quiet lake near Nainital", summary: "" }),
      ),
    ).toBe(true);
    expect(
      newItemTrigger.matches?.(
        config,
        event({ title: "Something else", summary: "The metro is open" }),
      ),
    ).toBe(true);
    expect(
      newItemTrigger.matches?.(
        config,
        event({ title: "Something else", summary: "Nothing relevant" }),
      ),
    ).toBe(false);
    expect(
      newItemTrigger.matches?.({ url: "r/india" }, event({ title: "Anything" })),
    ).toBe(true);
  });

  it("hydrates from the event ref", () => {
    expect(
      hydrateFeedItem(
        event({
          id: "t3_1abc234",
          title: "A quiet lake",
          url: "https://reddit.com/r/india/comments/1abc234",
          author: "/u/quiet_observer",
          publishedAt: "2026-12-10T12:20:00.000Z",
          summary: "A photo near Nainital",
          feedTitle: "r/india",
        }),
      ),
    ).toEqual({
      id: "t3_1abc234",
      title: "A quiet lake",
      url: "https://reddit.com/r/india/comments/1abc234",
      author: "/u/quiet_observer",
      publishedAt: "2026-12-10T12:20:00.000Z",
      summary: "A photo near Nainital",
      feedTitle: "r/india",
    });
  });
});
