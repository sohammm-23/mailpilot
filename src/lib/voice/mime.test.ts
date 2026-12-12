import { describe, expect, it } from "vitest";

import {
  extensionForMimeType,
  pickRecorderMimeType,
  RECORDER_MIME_CANDIDATES,
} from "@/lib/voice/mime";

describe("pickRecorderMimeType", () => {
  it("prefers audio/mp4 for iOS Safari", () => {
    expect(pickRecorderMimeType(() => true)).toBe("audio/mp4");
  });

  it("picks the first supported candidate in order", () => {
    const supported = new Set(["audio/webm;codecs=opus", "audio/webm"]);
    expect(
      pickRecorderMimeType((type) => supported.has(type)),
    ).toBe("audio/webm;codecs=opus");
  });

  it("returns null when nothing is supported", () => {
    expect(pickRecorderMimeType(() => false)).toBeNull();
  });

  it("exposes the documented order", () => {
    expect([...RECORDER_MIME_CANDIDATES]).toEqual([
      "audio/mp4",
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg",
    ]);
  });
});

describe("extensionForMimeType", () => {
  it("maps recorder and accepted upload types", () => {
    expect(extensionForMimeType("audio/mp4")).toBe("mp4");
    expect(extensionForMimeType("video/mp4")).toBe("mp4");
    expect(extensionForMimeType("audio/webm;codecs=opus")).toBe("webm");
    expect(extensionForMimeType("AUDIO/OGG")).toBe("ogg");
    expect(extensionForMimeType("audio/mpeg")).toBe("mp3");
    expect(extensionForMimeType("audio/wav")).toBe("wav");
  });

  it("falls back to webm", () => {
    expect(extensionForMimeType("")).toBe("webm");
    expect(extensionForMimeType("application/octet-stream")).toBe("webm");
  });
});
