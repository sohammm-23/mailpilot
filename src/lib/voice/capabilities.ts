/**
 * Browser capability detection + strategy choice for voice input.
 *
 * Everything here is pure and receives its environment by injection so it can
 * be unit-tested without a DOM.
 */

export type VoiceDeviceEnvironment = {
  userAgent: string;
  /** `navigator.platform` (used to spot iPadOS's desktop user agent). */
  platform?: string;
  /** `navigator.maxTouchPoints` (iPadOS reports a Macintosh UA). */
  maxTouchPoints?: number;
  /** `navigator.standalone` — only set by iOS Safari / Home Screen apps. */
  standalone?: boolean;
  /** `matchMedia("(display-mode: standalone)").matches`. */
  displayModeStandalone?: boolean;
};

export function isIosDevice(env: VoiceDeviceEnvironment): boolean {
  if (/iPad|iPhone|iPod/.test(env.userAgent)) return true;
  // iPadOS 13+ reports a desktop Mac user agent but still exposes touch.
  return (
    (env.platform === "MacIntel" || /Macintosh/.test(env.userAgent)) &&
    (env.maxTouchPoints ?? 0) > 1
  );
}

/**
 * True when the page is running as an iOS Home Screen app (not just a Safari
 * tab). iOS advertises Web Speech in standalone mode but it is unreliable
 * there, so callers use this to choose server-side transcription instead.
 */
export function isIosHomeScreenStandalone(
  env: VoiceDeviceEnvironment,
): boolean {
  if (!isIosDevice(env)) return false;
  return env.standalone === true || env.displayModeStandalone === true;
}

export type VoiceStrategy = "dictation" | "recording" | "unsupported";

export type VoiceStrategyInput = {
  hasSpeechRecognition: boolean;
  hasMediaRecorder: boolean;
  hasGetUserMedia: boolean;
  iosStandalone: boolean;
};

/**
 * Pick the capture strategy:
 *
 * - `dictation`: live Web Speech transcription (desktop, iOS Safari tab).
 * - `recording`: MediaRecorder upload to `/api/transcribe` (iOS Home Screen
 *   apps, and browsers without a usable Web Speech implementation).
 * - `unsupported`: no way to capture audio in this browser.
 */
export function chooseVoiceStrategy(
  input: VoiceStrategyInput,
): VoiceStrategy {
  if (input.hasSpeechRecognition && !input.iosStandalone) return "dictation";
  if (input.hasMediaRecorder && input.hasGetUserMedia) return "recording";
  // If recording is unavailable, dictation is still better than nothing.
  if (input.hasSpeechRecognition) return "dictation";
  return "unsupported";
}
