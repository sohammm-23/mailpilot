import { describe, expect, it } from "vitest";

import {
  audioFileExtension,
  isAcceptableAudioType,
  MAX_AUDIO_BYTES,
  validateAudioUpload,
} from "@/lib/voice/validate";

describe("isAcceptableAudioType", () => {
  it("accepts audio/* including codec parameters", () => {
    expect(isAcceptableAudioType("audio/mp4")).toBe(true);
    expect(isAcceptableAudioType("audio/webm;codecs=opus")).toBe(true);
    expect(isAcceptableAudioType("AUDIO/WAV")).toBe(true);
  });

  it("accepts video/mp4 because iOS labels m4a that way", () => {
    expect(isAcceptableAudioType("video/mp4")).toBe(true);
  });

  it("rejects non-audio types", () => {
    expect(isAcceptableAudioType("text/plain")).toBe(false);
    expect(isAcceptableAudioType("image/png")).toBe(false);
    expect(isAcceptableAudioType("audio")).toBe(false);
  });
});

describe("audioFileExtension", () => {
  it("reads the extension, ignoring query strings", () => {
    expect(audioFileExtension("voice-note.M4A")).toBe("m4a");
    expect(audioFileExtension("clip.webm?token=1")).toBe("webm");
    expect(audioFileExtension("no-extension")).toBe("");
    expect(audioFileExtension("trailing.")).toBe("");
    expect(audioFileExtension(null)).toBe("");
  });
});

describe("validateAudioUpload", () => {
  it("accepts a normal recorded blob", () => {
    expect(
      validateAudioUpload({
        name: "voice-note.webm",
        size: 42_000,
        type: "audio/webm",
      }),
    ).toEqual({ ok: true });
  });

  it("accepts iOS audio/mp4 and video/mp4", () => {
    expect(
      validateAudioUpload({
        name: "voice-note.mp4",
        size: 10_000,
        type: "audio/mp4",
      }).ok,
    ).toBe(true);
    expect(
      validateAudioUpload({
        name: "voice-note.m4a",
        size: 10_000,
        type: "video/mp4",
      }).ok,
    ).toBe(true);
  });

  it("rejects an empty recording", () => {
    const result = validateAudioUpload({
      name: "voice-note.webm",
      size: 0,
      type: "audio/webm",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects files over 10 MB", () => {
    const result = validateAudioUpload({
      name: "voice-note.webm",
      size: MAX_AUDIO_BYTES + 1,
      type: "audio/webm",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/10 MB/);
  });

  it("accepts exactly 10 MB", () => {
    expect(
      validateAudioUpload({
        name: "voice-note.webm",
        size: MAX_AUDIO_BYTES,
        type: "audio/webm",
      }).ok,
    ).toBe(true);
  });

  it("rejects a non-audio mime type", () => {
    const result = validateAudioUpload({
      name: "notes.txt",
      size: 100,
      type: "text/plain",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects an unknown filename extension", () => {
    const result = validateAudioUpload({
      name: "voice-note.exe",
      size: 100,
      type: "audio/webm",
    });
    expect(result.ok).toBe(false);
  });

  it("falls back to the extension when the browser omits File.type", () => {
    expect(
      validateAudioUpload({
        name: "voice-note.m4a",
        size: 100,
        type: "",
      }).ok,
    ).toBe(true);
    expect(
      validateAudioUpload({ name: "voice-note", size: 100, type: "" }).ok,
    ).toBe(false);
  });
});
