/**
 * Validation for audio uploaded to `POST /api/transcribe`. Kept pure so the
 * route and its tests share exactly the same rules.
 */

/** Groq's free tier accepts 25 MB; we cap well below that. */
export const MAX_AUDIO_BYTES = 10 * 1024 * 1024;

/**
 * Formats Groq accepts for transcription. `.mp4`/`.m4a` cover iOS Safari,
 * `.webm`/`.ogg` cover Chromium and Firefox.
 */
export const ALLOWED_AUDIO_EXTENSIONS = [
  "aac",
  "flac",
  "m4a",
  "mp3",
  "mp4",
  "mpeg",
  "mpga",
  "oga",
  "ogg",
  "opus",
  "wav",
  "webm",
] as const;

const allowedExtensions = new Set<string>(ALLOWED_AUDIO_EXTENSIONS);

export type AudioUploadInfo = {
  name?: string | null;
  size: number;
  type: string;
};

export type AudioValidation =
  | { ok: true }
  | { ok: false; error: string };

export function isAcceptableAudioType(type: string): boolean {
  const base = (type.split(";")[0] ?? "").trim().toLowerCase();
  if (base.startsWith("audio/")) return true;
  // iOS sometimes labels m4a recordings as video/mp4.
  return base === "video/mp4";
}

export function audioFileExtension(
  name: string | null | undefined,
): string {
  if (!name) return "";
  const withoutQuery = name.trim().toLowerCase().split(/[?#]/)[0] ?? "";
  const dot = withoutQuery.lastIndexOf(".");
  if (dot < 0 || dot === withoutQuery.length - 1) return "";
  return withoutQuery.slice(dot + 1);
}

export function validateAudioUpload(
  upload: AudioUploadInfo,
): AudioValidation {
  if (!Number.isFinite(upload.size) || upload.size <= 0) {
    return { ok: false, error: "The recording was empty. Please try again." };
  }

  if (upload.size > MAX_AUDIO_BYTES) {
    return {
      ok: false,
      error: "That recording is too long. Keep it under 10 MB.",
    };
  }

  const extension = audioFileExtension(upload.name);
  const type = upload.type.trim();

  // Some browsers omit File.type. Fall back to the filename extension.
  if (type === "") {
    if (extension && allowedExtensions.has(extension)) return { ok: true };
    return { ok: false, error: "That audio format isn't supported." };
  }

  if (!isAcceptableAudioType(type)) {
    return {
      ok: false,
      error: "That file type isn't supported for voice input.",
    };
  }

  if (extension && !allowedExtensions.has(extension)) {
    return { ok: false, error: "That audio format isn't supported." };
  }

  return { ok: true };
}
