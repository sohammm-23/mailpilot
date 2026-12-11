import { describe, expect, it } from "vitest";
import type { z } from "zod";

import type { FieldSpec, JsonObject, TriggerEvent } from "@/lib/workflow/types";

import { youtubeIntegration } from "./index";
import { newVideoTrigger } from "./triggers";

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
    triggerType: "youtube.new_video",
    eventId: "yt:video:abc123DEF_-",
    ref,
    occurredAt: "2026-09-20T14:00:00.000Z",
  };
}

describe("youtube integration catalog", () => {
  it("declares every trigger FieldSpec in sync with its zod config schema", () => {
    expect(youtubeIntegration.id).toBe("youtube");
    expect(youtubeIntegration.connection).toBe("none");

    for (const trigger of youtubeIntegration.triggers) {
      expectFieldsInSync(trigger.configSchema, trigger.configFields, trigger.type);
    }
  });

  it("declares every action FieldSpec in sync with its zod input schema", () => {
    for (const action of youtubeIntegration.actions) {
      expectFieldsInSync(action.inputSchema, action.inputFields, action.type);
    }
  });

  it("uses unique youtube.* types and literal-only channel/playlist inputs", () => {
    const triggerTypes = youtubeIntegration.triggers.map((trigger) => trigger.type);
    const actionTypes = youtubeIntegration.actions.map((action) => action.type);

    expect(new Set(triggerTypes).size).toBe(triggerTypes.length);
    expect(new Set(actionTypes).size).toBe(actionTypes.length);
    for (const type of [...triggerTypes, ...actionTypes]) {
      expect(type).toMatch(/^youtube\./);
    }

    const channel = youtubeIntegration.triggers
      .find((trigger) => trigger.type === "youtube.new_video")
      ?.configFields.find((field) => field.name === "channel");
    expect(channel?.literalOnly).toBe(true);

    const playlist = youtubeIntegration.triggers
      .find((trigger) => trigger.type === "youtube.new_playlist_item")
      ?.configFields.find((field) => field.name === "playlist");
    expect(playlist?.literalOnly).toBe(true);

    const latest = youtubeIntegration.actions[0];
    expect(latest?.sideEffect).toBe(false);
    expect(latest?.undoable).toBe(false);
  });

  it("marks titles and descriptions untrusted", () => {
    const video = youtubeIntegration.triggers.find(
      (trigger) => trigger.type === "youtube.new_video",
    );
    expect(video?.outputFields.find((field) => field.name === "title")?.untrusted).toBe(true);
    expect(
      video?.outputFields.find((field) => field.name === "description")?.untrusted,
    ).toBe(true);
  });

  it("documents the no-account and no-transcript limitations", () => {
    const limitations = youtubeIntegration.limitations?.join(" ") ?? "";
    expect(limitations).toContain(
      "Can't download videos, post comments, like, or read your watch history/subscriptions (no YouTube account access)",
    );
    expect(limitations).toMatch(/transcripts are not available/i);
    expect(youtubeIntegration.description).toMatch(/without a YouTube account/i);
    expect(
      youtubeIntegration.triggers.find((t) => t.type === "youtube.new_video")
        ?.description,
    ).toMatch(/transcripts are NOT available/i);
  });
});

describe("youtube.new_video matching and hydration", () => {
  it("matches titleContains case-insensitively on any phrase", () => {
    const config = { channel: "@mkbhd", titleContains: ["iphone", "award"] };
    expect(
      newVideoTrigger.matches?.(config, event({ title: "My iPhone 17 Review" })),
    ).toBe(true);
    expect(
      newVideoTrigger.matches?.(config, event({ title: "My PIXEL 10 Review" })),
    ).toBe(false);
    expect(
      newVideoTrigger.matches?.(
        { channel: "@mkbhd" },
        event({ title: "Anything at all" }),
      ),
    ).toBe(true);
  });

  it("hydrates the public fields out of the event ref", async () => {
    const output = await newVideoTrigger.hydrate(
      event({
        videoId: "abc123DEF_-",
        title: "iPhone 17 Review",
        url: "https://www.youtube.com/watch?v=abc123DEF_-",
        channelTitle: "MarTech",
        publishedAt: "2026-09-20T14:00:00.000Z",
        description: "A description",
        thumbnail: "https://i3.ytimg.com/vi/abc123DEF_-/hqdefault.jpg",
      }),
      {} as never,
    );

    expect(output).toEqual({
      videoId: "abc123DEF_-",
      title: "iPhone 17 Review",
      url: "https://www.youtube.com/watch?v=abc123DEF_-",
      channelTitle: "MarTech",
      publishedAt: "2026-09-20T14:00:00.000Z",
      description: "A description",
      thumbnail: "https://i3.ytimg.com/vi/abc123DEF_-/hqdefault.jpg",
    });
  });

  it("derives a missing videoId from the watch URL", async () => {
    const output = await newVideoTrigger.hydrate(
      event({
        title: "No id",
        url: "https://www.youtube.com/watch?v=fallback01",
      }),
      {} as never,
    );
    expect(output.videoId).toBe("fallback01");
  });
});
