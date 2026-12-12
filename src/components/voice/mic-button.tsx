"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Loader2, Mic, MicOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  chooseVoiceStrategy,
  isIosHomeScreenStandalone,
  type VoiceStrategy,
} from "@/lib/voice/capabilities";
import { extensionForMimeType, pickRecorderMimeType } from "@/lib/voice/mime";
import { cn } from "@/lib/utils";

export type MicButtonProps = {
  /**
   * Receives the full transcript of the current capture session. Interim
   * updates (`final: false`) should replace the previous preview; the final
   * event (`final: true`) replaces it for good.
   */
  onTranscript: (text: string, opts: { final: boolean }) => void;
  disabled?: boolean;
  maxSeconds?: number;
  /** BCP-47 tag. `en-IN` handles Indian English and Hinglish phrasing well. */
  lang?: string;
  className?: string;
  /** Called synchronously from the tap handler, before capture starts. */
  onSessionStart?: () => void;
  /** True from the tap until the transcript (or an error) is delivered. */
  onActivityChange?: (active: boolean) => void;
  /** Button only, for placement inside a composer. Status goes to screen readers. */
  embedded?: boolean;
  /** Called whenever the visible error state changes. */
  onError?: (message: string | null) => void;
};

type Status =
  | "idle"
  | "requesting"
  | "listening"
  | "recording"
  | "transcribing";

/* -------------------------------------------------------------------------
 * Web Speech API types. They are not in TypeScript's DOM lib and are still
 * prefixed on Safari, so declare the slice we use.
 * ---------------------------------------------------------------------- */

type SpeechRecognitionAlternativeLike = {
  transcript: string;
  confidence: number;
};

type SpeechRecognitionResultLike = {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
};

type SpeechRecognitionResultListLike = {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
};

type SpeechRecognitionEventLike = {
  results: SpeechRecognitionResultListLike;
};

type SpeechRecognitionErrorEventLike = {
  error: string;
  message?: string;
};

type SpeechRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
};

function getSpeechRecognition(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const scoped = window as SpeechWindow;
  return scoped.SpeechRecognition ?? scoped.webkitSpeechRecognition ?? null;
}

function detectStrategy(): VoiceStrategy {
  if (typeof window === "undefined") return "unsupported";

  const hasSpeechRecognition = getSpeechRecognition() !== null;
  const hasMediaRecorder = typeof window.MediaRecorder !== "undefined";
  const hasGetUserMedia =
    typeof navigator.mediaDevices?.getUserMedia === "function";
  const iosStandalone = isIosHomeScreenStandalone({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints,
    standalone: (navigator as Navigator & { standalone?: boolean }).standalone,
    displayModeStandalone:
      typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches,
  });

  return chooseVoiceStrategy({
    hasSpeechRecognition,
    hasMediaRecorder,
    hasGetUserMedia,
    iosStandalone,
  });
}

let cachedStrategy: VoiceStrategy | null = null;

function strategySnapshot(): VoiceStrategy {
  cachedStrategy ??= detectStrategy();
  return cachedStrategy;
}

function serverStrategySnapshot(): null {
  return null;
}

function subscribeToStrategy(): () => void {
  return () => {};
}

function recognitionErrorMessage(code: string): string {
  switch (code) {
    case "not-allowed":
      return "Microphone access was blocked. Allow the microphone for mailpilot in your browser settings.";
    case "no-speech":
      return "Nothing was heard, so tap the mic and try again.";
    case "audio-capture":
      return "No microphone was found on this device.";
    case "network":
      return "Live dictation needs a connection. Try again, or use the recorder.";
    default:
      return "Voice input failed. Please try again.";
  }
}

function microphoneErrorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const name = String((error as { name?: unknown }).name ?? "");
    if (name === "NotAllowedError" || name === "SecurityError") {
      return "Microphone access was blocked. Allow the microphone for mailpilot in your browser settings.";
    }
    if (name === "NotFoundError" || name === "DevicesNotFoundError") {
      return "No microphone was found on this device.";
    }
    if (name === "NotReadableError") {
      return "The microphone is being used by another app.";
    }
  }
  return "Couldn't start the microphone. Please try again.";
}

function readRecognitionTranscript(event: SpeechRecognitionEventLike): {
  text: string;
  final: boolean;
} {
  let text = "";
  let final = false;

  for (let index = 0; index < event.results.length; index += 1) {
    const result = event.results[index];
    if (!result) continue;
    const alternative = result[0];
    if (alternative && typeof alternative.transcript === "string") {
      text += alternative.transcript;
    }
    if (index === event.results.length - 1) {
      final = Boolean(result.isFinal);
    }
  }

  return { text: text.trim(), final };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Round voice-input button for the automation prompt.
 *
 * Strategy is chosen from browser capabilities:
 * - live Web Speech dictation when available and not an iOS Home Screen app;
 * - MediaRecorder + `POST /api/transcribe` otherwise (iOS standalone, or when
 *   Web Speech fails with `network` / `service-not-allowed`);
 * - hidden when the browser can do neither.
 *
 * Microphone permission is requested inside the tap handler because iOS only
 * grants it from a user gesture.
 */
export function MicButton({
  onTranscript,
  disabled = false,
  maxSeconds = 60,
  lang = "en-IN",
  className,
  onSessionStart,
  onActivityChange,
  embedded = false,
  onError,
}: MicButtonProps) {
  const strategy = useSyncExternalStore(
    subscribeToStrategy,
    strategySnapshot,
    serverStrategySnapshot,
  );

  const [status, setStatus] = useState<Status>("idle");
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hasUsedRecorder, setHasUsedRecorder] = useState(false);

  const statusRef = useRef<Status>("idle");
  const disposedRef = useRef(false);
  const activityRef = useRef(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const elapsedTimerRef = useRef<number | null>(null);
  const maxTimerRef = useRef<number | null>(null);

  // Keep the latest callbacks in refs so long-lived media callbacks never
  // call a stale prop.
  const onTranscriptRef = useRef(onTranscript);
  const onSessionStartRef = useRef(onSessionStart);
  const onActivityChangeRef = useRef(onActivityChange);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
    onSessionStartRef.current = onSessionStart;
    onActivityChangeRef.current = onActivityChange;
    onErrorRef.current = onError;
  }, [onTranscript, onSessionStart, onActivityChange, onError]);

  useEffect(() => {
    onErrorRef.current?.(error);
  }, [error]);

  function updateStatus(next: Status) {
    statusRef.current = next;
    setStatus(next);
  }

  function setSessionActive(next: boolean) {
    if (activityRef.current === next) return;
    activityRef.current = next;
    onActivityChangeRef.current?.(next);
  }

  function clearElapsedTimer() {
    if (elapsedTimerRef.current !== null) {
      window.clearInterval(elapsedTimerRef.current);
      elapsedTimerRef.current = null;
    }
  }

  function clearMaxTimer() {
    if (maxTimerRef.current !== null) {
      window.clearTimeout(maxTimerRef.current);
      maxTimerRef.current = null;
    }
  }

  function clearTimers() {
    clearElapsedTimer();
    clearMaxTimer();
  }

  function stopStream() {
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => track.stop());
  }

  function finish() {
    clearTimers();
    setSessionActive(false);
    updateStatus("idle");
    setElapsed(0);
  }

  function stopDictation() {
    clearMaxTimer();
    const recognition = recognitionRef.current;
    if (!recognition) {
      finish();
      return;
    }
    // Leave the reference in place: `stop()` can still deliver a final result.
    // `onend` clears it.
    try {
      recognition.stop();
    } catch {
      recognitionRef.current = null;
      finish();
    }
  }

  function handleRecognitionResult(
    recognition: SpeechRecognitionLike,
    event: SpeechRecognitionEventLike,
  ) {
    if (disposedRef.current) return;

    const { text, final } = readRecognitionTranscript(event);
    if (text) onTranscriptRef.current(text, { final });

    if (!final) return;

    // One utterance per tap (continuous=false). Stop and wait for `onend`.
    if (recognitionRef.current === recognition) {
      recognitionRef.current = null;
    }
    clearMaxTimer();
    try {
      recognition.stop();
    } catch {
      // Already stopped.
    }
    finish();
  }

  function handleRecognitionError(
    recognition: SpeechRecognitionLike,
    event: SpeechRecognitionErrorEventLike,
  ) {
    if (disposedRef.current) return;
    if (recognitionRef.current !== recognition) return;

    const code = event.error;
    recognitionRef.current = null;
    clearMaxTimer();

    if (code === "aborted") {
      finish();
      return;
    }

    finish();

    if (code === "network" || code === "service-not-allowed") {
      // The Web Speech service is unreachable (common on iOS): record the
      // audio and send it to the server instead.
      void startRecording();
      return;
    }

    setError(recognitionErrorMessage(code));
  }

  function startDictation() {
    const Recognition = getSpeechRecognition();
    if (!Recognition) {
      setError("Voice input isn't supported in this browser.");
      finish();
      return;
    }

    setSessionActive(true);
    onSessionStartRef.current?.();

    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Recognition();
    } catch {
      setError("Voice input could not start. Please try again.");
      finish();
      return;
    }

    recognition.lang = lang;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.onresult = (event) =>
      handleRecognitionResult(recognition, event);
    recognition.onerror = (event) =>
      handleRecognitionError(recognition, event);
    recognition.onend = () => {
      if (recognitionRef.current !== recognition) return;
      recognitionRef.current = null;
      clearMaxTimer();
      if (statusRef.current === "listening") finish();
    };

    recognitionRef.current = recognition;
    updateStatus("listening");
    maxTimerRef.current = window.setTimeout(stopDictation, maxSeconds * 1000);

    try {
      recognition.start();
    } catch {
      recognitionRef.current = null;
      setError("Voice input could not start. Please try again.");
      finish();
    }
  }

  function startRecordingTimer() {
    const startedAt = Date.now();
    setElapsed(0);
    clearElapsedTimer();
    clearMaxTimer();

    elapsedTimerRef.current = window.setInterval(() => {
      setElapsed(
        Math.min(maxSeconds, Math.floor((Date.now() - startedAt) / 1000)),
      );
    }, 1000);
    maxTimerRef.current = window.setTimeout(stopRecording, maxSeconds * 1000);
  }

  function handleRecorderStop(recorder: MediaRecorder) {
    const chunks = chunksRef.current;
    chunksRef.current = [];
    stopStream();
    if (recorderRef.current === recorder) recorderRef.current = null;
    clearTimers();

    if (disposedRef.current) return;

    const type = recorder.mimeType || chunks[0]?.type || "audio/webm";
    const blob = new Blob(chunks, { type });
    if (blob.size === 0) {
      setError("We couldn't hear anything. Tap the mic and try again.");
      finish();
      return;
    }

    updateStatus("transcribing");
    void uploadRecording(blob);
  }

  function stopRecording() {
    clearTimers();
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") {
      updateStatus("transcribing");
      try {
        recorder.stop();
      } catch {
        recorderRef.current = null;
        stopStream();
        setError("Recording failed. Please try again.");
        finish();
      }
      return;
    }

    recorderRef.current = null;
    stopStream();
    finish();
  }

  async function uploadRecording(blob: Blob) {
    const form = new FormData();
    form.append(
      "audio",
      blob,
      `voice-note.${extensionForMimeType(blob.type)}`,
    );
    form.append("lang", lang);

    let response: Response;
    try {
      response = await fetch("/api/transcribe", {
        method: "POST",
        body: form,
      });
    } catch {
      if (disposedRef.current) return;
      setError("Couldn't reach the server. Check your connection and try again.");
      finish();
      return;
    }

    if (disposedRef.current) return;

    let data: unknown = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const message =
        isRecord(data) && typeof data.error === "string"
          ? data.error
          : "Couldn't transcribe that recording. Please try again.";
      setError(message);
      finish();
      return;
    }

    const text =
      isRecord(data) && typeof data.text === "string" ? data.text.trim() : "";
    if (!text) {
      setError(
        "We couldn't make out any words. Try speaking a little closer to the mic.",
      );
      finish();
      return;
    }

    onTranscriptRef.current(text, { final: true });
    finish();
  }

  async function startRecording() {
    if (
      typeof MediaRecorder === "undefined" ||
      typeof navigator.mediaDevices?.getUserMedia !== "function"
    ) {
      setError("Voice recording isn't supported in this browser.");
      finish();
      return;
    }

    // Also reached when live dictation fails and we fall back: recapture the
    // prompt base so an interim preview is kept, not overwritten.
    setSessionActive(true);
    onSessionStartRef.current?.();

    updateStatus("requesting");
    setError(null);

    let stream: MediaStream;
    try {
      // Must run inside the tap handler's call stack (iOS requires a gesture).
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true },
      });
    } catch (caught) {
      if (disposedRef.current) return;
      setError(microphoneErrorMessage(caught));
      finish();
      return;
    }

    if (disposedRef.current) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    streamRef.current = stream;

    let recorder: MediaRecorder;
    try {
      const mimeType =
        typeof MediaRecorder.isTypeSupported === "function"
          ? pickRecorderMimeType((type) => MediaRecorder.isTypeSupported(type))
          : null;
      recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
    } catch {
      stopStream();
      setError("Voice recording isn't supported in this browser.");
      finish();
      return;
    }

    chunksRef.current = [];
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };
    recorder.onstop = () => handleRecorderStop(recorder);
    recorder.onerror = () => {
      clearTimers();
      recorderRef.current = null;
      stopStream();
      setError("Recording failed. Please try again.");
      finish();
    };

    recorderRef.current = recorder;
    setHasUsedRecorder(true);
    recorder.start();
    updateStatus("recording");
    startRecordingTimer();
  }

  function handleClick() {
    if (disabled) return;

    if (statusRef.current === "listening") {
      stopDictation();
      return;
    }
    if (statusRef.current === "recording") {
      stopRecording();
      return;
    }
    if (statusRef.current !== "idle") return;

    setError(null);

    if (strategy === "dictation") {
      startDictation();
      return;
    }
    if (strategy === "recording") {
      void startRecording();
      return;
    }

    setError("Voice input isn't supported in this browser.");
    finish();
  }

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;

      if (elapsedTimerRef.current !== null) {
        window.clearInterval(elapsedTimerRef.current);
      }
      if (maxTimerRef.current !== null) {
        window.clearTimeout(maxTimerRef.current);
      }

      const recognition = recognitionRef.current;
      recognitionRef.current = null;
      if (recognition) {
        try {
          recognition.abort();
        } catch {
          // Already stopped.
        }
      }

      const recorder = recorderRef.current;
      recorderRef.current = null;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          // Already stopped.
        }
      }

      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    };
  }, []);

  // Never render on the server or when the browser cannot capture audio.
  if (!strategy || strategy === "unsupported") return null;

  const active = status === "listening" || status === "recording";
  const busy = status === "requesting" || status === "transcribing";

  let statusLabel = "";
  if (status === "requesting") statusLabel = "Waiting for microphone…";
  else if (status === "listening") statusLabel = "Listening… tap to stop";
  else if (status === "transcribing") statusLabel = "Transcribing…";

  const buttonLabel =
    status === "listening" || status === "recording"
      ? "Stop voice input"
      : status === "transcribing"
        ? "Transcribing audio"
        : status === "requesting"
          ? "Waiting for microphone"
          : "Speak your automation";

  if (embedded) {
    return (
      <div className={cn("flex flex-col", className)}>
        <Button
          type="button"
          variant={active ? "default" : "outline"}
          size="icon"
          className={cn(
            "size-11 shrink-0 rounded-md border-hairline bg-surface/95 text-foreground",
            active && "border-signal bg-signal text-primary-foreground",
          )}
          aria-pressed={active}
          aria-label={buttonLabel}
          aria-busy={busy}
          title={buttonLabel}
          onClick={handleClick}
          disabled={disabled || busy}
        >
          {busy ? (
            <Loader2 className="animate-spin" />
          ) : active ? (
            <MicOff />
          ) : (
            <Mic />
          )}
        </Button>
        <span
          role={error ? "alert" : "status"}
          aria-live={error ? "assertive" : "polite"}
          className="sr-only"
        >
          {error ?? (status === "recording" ? `Recording ${elapsed} seconds` : statusLabel)}
        </span>
      </div>
    );
  }

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <div className="flex min-h-11 items-center gap-2">
        <Button
          type="button"
          variant={active ? "destructive" : "outline"}
          size="icon-lg"
          className="size-11 shrink-0 rounded-full"
          aria-pressed={active}
          aria-label={buttonLabel}
          aria-busy={busy}
          title={buttonLabel}
          onClick={handleClick}
          disabled={disabled || busy}
        >
          {busy ? (
            <Loader2 className="animate-spin" />
          ) : active ? (
            <MicOff />
          ) : (
            <Mic />
          )}
        </Button>

        <span
          role={error ? "alert" : "status"}
          aria-live={error ? "assertive" : "polite"}
          className={cn(
            "flex items-center gap-1.5 text-xs",
            error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {active ? (
            <span
              aria-hidden
              className="inline-block size-2 animate-pulse rounded-full bg-red-500"
            />
          ) : null}
          {error ??
            (status === "recording" ? (
              <>
                Recording{" "}
                {/* Keep the ticking counter out of the live region. */}
                <span aria-hidden>{elapsed}s</span>. Tap to stop
              </>
            ) : (
              statusLabel
            ))}
        </span>
      </div>

      {hasUsedRecorder ? (
        <p className="text-xs text-muted-foreground">
          Audio is sent to Groq to transcribe and isn&apos;t stored by
          mailpilot.
        </p>
      ) : null}
    </div>
  );
}
