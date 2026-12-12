/**
 * MediaRecorder mime-type choices, ordered by reliability on the devices we
 * target. iOS Safari produces `audio/mp4`; Chromium typically produces WebM.
 */
export const RECORDER_MIME_CANDIDATES = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg",
] as const;

/**
 * Return the first candidate accepted by the browser, or `null` when none are.
 * Callers can then let MediaRecorder pick its own default.
 */
export function pickRecorderMimeType(
  isTypeSupported: (mimeType: string) => boolean,
  candidates: readonly string[] = RECORDER_MIME_CANDIDATES,
): string | null {
  for (const candidate of candidates) {
    if (isTypeSupported(candidate)) return candidate;
  }
  return null;
}

/** Filename extension for a recorded blob's mime type. */
export function extensionForMimeType(mimeType: string): string {
  const base = (mimeType.split(";")[0] ?? "").trim().toLowerCase();

  switch (base) {
    case "audio/mp4":
    case "video/mp4":
      return "mp4";
    case "audio/ogg":
    case "audio/opus":
      return "ogg";
    case "audio/mpeg":
    case "audio/mp3":
      return "mp3";
    case "audio/wav":
    case "audio/wave":
    case "audio/x-wav":
      return "wav";
    case "audio/flac":
    case "audio/x-flac":
      return "flac";
    case "audio/webm":
    default:
      return "webm";
  }
}
