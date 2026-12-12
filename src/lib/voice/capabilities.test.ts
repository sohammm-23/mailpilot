import { describe, expect, it } from "vitest";

import {
  chooseVoiceStrategy,
  isIosDevice,
  isIosHomeScreenStandalone,
} from "@/lib/voice/capabilities";

const IPHONE_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const IPAD_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15";
const MAC_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

describe("isIosDevice", () => {
  it("detects iPhone/iPad/iPod user agents", () => {
    expect(isIosDevice({ userAgent: IPHONE_UA })).toBe(true);
    expect(isIosDevice({ userAgent: "Mozilla/5.0 (iPad; CPU OS 17_5" })).toBe(
      true,
    );
  });

  it("detects iPadOS's desktop user agent via touch points", () => {
    expect(
      isIosDevice({
        userAgent: IPAD_UA,
        platform: "MacIntel",
        maxTouchPoints: 5,
      }),
    ).toBe(true);
    expect(
      isIosDevice({ userAgent: IPAD_UA, platform: "MacIntel", maxTouchPoints: 0 }),
    ).toBe(false);
  });

  it("does not treat a desktop Mac as iOS", () => {
    expect(
      isIosDevice({ userAgent: MAC_UA, platform: "MacIntel", maxTouchPoints: 0 }),
    ).toBe(false);
  });
});

describe("isIosHomeScreenStandalone", () => {
  it("is true for an iPhone Home Screen app", () => {
    expect(
      isIosHomeScreenStandalone({
        userAgent: IPHONE_UA,
        standalone: true,
        displayModeStandalone: true,
      }),
    ).toBe(true);
  });

  it("is false for an iPhone Safari tab", () => {
    expect(
      isIosHomeScreenStandalone({
        userAgent: IPHONE_UA,
        standalone: false,
        displayModeStandalone: false,
      }),
    ).toBe(false);
  });

  it("uses display-mode when navigator.standalone is missing", () => {
    expect(
      isIosHomeScreenStandalone({
        userAgent: IPAD_UA,
        platform: "MacIntel",
        maxTouchPoints: 5,
        displayModeStandalone: true,
      }),
    ).toBe(true);
  });

  it("is false for a desktop installed PWA", () => {
    expect(
      isIosHomeScreenStandalone({
        userAgent: MAC_UA,
        platform: "MacIntel",
        maxTouchPoints: 0,
        displayModeStandalone: true,
      }),
    ).toBe(false);
  });
});

describe("chooseVoiceStrategy", () => {
  const base = {
    hasSpeechRecognition: true,
    hasMediaRecorder: true,
    hasGetUserMedia: true,
    iosStandalone: false,
  };

  it("uses live dictation on desktop and iOS Safari tabs", () => {
    expect(chooseVoiceStrategy(base)).toBe("dictation");
  });

  it("uses recording in iOS Home Screen apps", () => {
    expect(chooseVoiceStrategy({ ...base, iosStandalone: true })).toBe(
      "recording",
    );
  });

  it("falls back to dictation when recording APIs are absent", () => {
    expect(
      chooseVoiceStrategy({
        ...base,
        iosStandalone: true,
        hasMediaRecorder: false,
      }),
    ).toBe("dictation");
  });

  it("uses recording when Web Speech is absent", () => {
    expect(
      chooseVoiceStrategy({ ...base, hasSpeechRecognition: false }),
    ).toBe("recording");
  });

  it("reports unsupported when neither API is available", () => {
    expect(
      chooseVoiceStrategy({
        hasSpeechRecognition: false,
        hasMediaRecorder: false,
        hasGetUserMedia: false,
        iosStandalone: false,
      }),
    ).toBe("unsupported");
  });
});
