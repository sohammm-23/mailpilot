/**
 * `POST /api/transcribe`: turn a short voice recording into text via Groq's
 * OpenAI-compatible Whisper endpoint.
 *
 * Used when live Web Speech dictation is unavailable (notably iOS Home Screen
 * apps). The recording is forwarded and never stored or logged.
 *
 * Note: this repo enables `cacheComponents`, which removes the `dynamic` and
 * `runtime` route segment exports. `POST` handlers are never cached and the
 * default runtime is Node.js, so no extra config is needed beyond a timeout.
 */
import { getEnv } from "@/lib/env";
import {
  assertResponseOk,
  isRecord,
  readJsonResponse,
  safeFetch,
  sanitizeErrorMessage,
} from "@/lib/llm/errors";
import { LLMRateLimitError } from "@/lib/llm/types";
import { getCurrentSession } from "@/lib/session";
import {
  GROQ_TRANSCRIPTION_MODEL,
  GROQ_TRANSCRIPTIONS_URL,
  TRANSCRIPTION_PROMPT,
} from "@/lib/voice/groq";
import { checkVoiceRateLimit } from "@/lib/voice/rate-limit";
import {
  MAX_AUDIO_BYTES,
  validateAudioUpload,
} from "@/lib/voice/validate";

/** Whisper on a 60-second clip finishes well within this. */
export const maxDuration = 60;

const PROVIDER_ID = "groq-transcribe";

/** Allowance for multipart headers/boundaries on top of the audio itself. */
const MULTIPART_OVERHEAD_BYTES = 64 * 1024;

function jsonError(error: string, status: number, headers?: HeadersInit) {
  return Response.json({ error }, { status, headers });
}

function isFileLike(value: FormDataEntryValue | null): value is File {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Blob).size === "number" &&
    typeof (value as Blob).arrayBuffer === "function" &&
    typeof (value as File).name === "string"
  );
}

function upstreamErrorResponse(error: unknown, apiKey: string): Response {
  if (error instanceof LLMRateLimitError) {
    return jsonError(
      "Speech-to-text is busy right now. Please wait a moment and try again.",
      429,
    );
  }

  const message =
    error instanceof Error ? error.message : "Unknown transcription error";
  // `sanitizeErrorMessage` redacts the key and collapses/truncates the detail.
  const detail = sanitizeErrorMessage(message, [apiKey]);
  return jsonError(
    `Couldn't transcribe that recording. ${detail}`,
    502,
  );
}

export async function POST(request: Request): Promise<Response> {
  const session = await getCurrentSession();
  if (!session?.user) {
    return jsonError("Not signed in", 401);
  }

  const { GROQ_API_KEY } = getEnv();
  if (!GROQ_API_KEY) {
    return jsonError("Voice transcription isn't configured", 503);
  }

  const limit = checkVoiceRateLimit(session.user.id);
  if (!limit.allowed) {
    return jsonError(
      "Too many voice requests. Please wait a moment and try again.",
      429,
      { "Retry-After": String(limit.retryAfterSeconds) },
    );
  }

  // Reject obviously oversized bodies before buffering them into FormData.
  const contentLength = Number(request.headers.get("content-length") ?? "");
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_AUDIO_BYTES + MULTIPART_OVERHEAD_BYTES
  ) {
    return jsonError("That recording is too long. Keep it under 10 MB.", 400);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonError(
      'Expected a multipart form with an "audio" file',
      400,
    );
  }

  const audio = form.get("audio");
  if (!isFileLike(audio)) {
    return jsonError('Attach a recording in the "audio" field', 400);
  }

  const validation = validateAudioUpload({
    name: audio.name,
    size: audio.size,
    type: audio.type,
  });
  if (!validation.ok) {
    return jsonError(validation.error, 400);
  }

  const langEntry = form.get("lang");
  const lang =
    typeof langEntry === "string" ? langEntry.trim().toLowerCase() : "";

  const upstream = new FormData();
  upstream.append("file", audio, audio.name || "voice-note");
  upstream.append("model", GROQ_TRANSCRIPTION_MODEL);
  upstream.append("response_format", "json");
  upstream.append("prompt", TRANSCRIPTION_PROMPT);
  upstream.append("temperature", "0");
  // Pin English only for non-Indian English. Indian users often mix Hindi and
  // English ("jab bhi debited SMS aaye, sheet mein daal do"), so en-IN and
  // everything else let Whisper auto-detect.
  if (lang.startsWith("en") && lang.toLowerCase() !== "en-in") {
    upstream.append("language", "en");
  }

  let data: unknown;
  try {
    const response = await safeFetch(
      PROVIDER_ID,
      GROQ_TRANSCRIPTIONS_URL,
      {
        method: "POST",
        headers: { authorization: `Bearer ${GROQ_API_KEY}` },
        body: upstream,
      },
      [GROQ_API_KEY],
    );
    await assertResponseOk(PROVIDER_ID, response, [GROQ_API_KEY]);
    data = await readJsonResponse(PROVIDER_ID, response);
  } catch (error) {
    return upstreamErrorResponse(error, GROQ_API_KEY);
  }

  if (!isRecord(data) || typeof data.text !== "string") {
    return jsonError(
      "The transcription service returned an unexpected response.",
      502,
    );
  }

  return Response.json({ text: data.text });
}
