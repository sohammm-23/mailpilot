import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/transcribe/route";
import { getEnv } from "@/lib/env";
import { GROQ_TRANSCRIPTIONS_URL } from "@/lib/voice/groq";
import {
  checkVoiceRateLimit,
  resetVoiceRateLimiter,
  VOICE_REQUESTS_PER_MINUTE,
} from "@/lib/voice/rate-limit";
import { MAX_AUDIO_BYTES } from "@/lib/voice/validate";
import { getCurrentSession } from "@/lib/session";

vi.mock("@/lib/session", () => ({
  getCurrentSession: vi.fn(),
}));

vi.mock("@/lib/env", () => ({
  getEnv: vi.fn(),
}));

const SECRET = "gsk_test_secret_do_not_leak_123";
const session = vi.mocked(getCurrentSession);
const env = vi.mocked(getEnv);
const fetchMock = vi.fn();

type AudioRequestOptions = {
  type?: string;
  filename?: string;
  byteLength?: number;
  lang?: string;
  field?: "audio" | "wrong";
};

function audioRequest(options: AudioRequestOptions = {}): Request {
  const form = new FormData();
  const bytes = new Uint8Array(options.byteLength ?? 1024);
  if (options.field !== "wrong") {
    form.append(
      "audio",
      new Blob([bytes], { type: options.type ?? "audio/webm" }),
      options.filename ?? "voice-note.webm",
    );
  }
  if (options.lang !== undefined) form.append("lang", options.lang);

  return new Request("http://localhost/api/transcribe", {
    method: "POST",
    body: form,
  });
}

function upstreamForm(): FormData {
  const call = fetchMock.mock.calls[0] as [string, RequestInit];
  return call[1].body as FormData;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetVoiceRateLimiter();
  session.mockResolvedValue({ user: { id: "user-1" } } as never);
  env.mockReturnValue({ GROQ_API_KEY: SECRET } as never);
  fetchMock.mockResolvedValue(
    Response.json({ text: "star recruiter emails", x_groq: { id: "req_1" } }),
  );
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("POST /api/transcribe", () => {
  it("rejects signed-out requests", async () => {
    session.mockResolvedValue(null as never);

    const response = await POST(audioRequest());

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({ error: "Not signed in" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 503 when GROQ_API_KEY is missing", async () => {
    env.mockReturnValue({} as never);

    const response = await POST(audioRequest());

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: "Voice transcription isn't configured",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a non-multipart body", async () => {
    const response = await POST(
      new Request("http://localhost/api/transcribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires the audio field", async () => {
    const response = await POST(audioRequest({ field: "wrong" }));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a non-audio file type", async () => {
    const response = await POST(
      audioRequest({ type: "text/plain", filename: "notes.txt" }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an unknown filename extension", async () => {
    const response = await POST(
      audioRequest({ type: "audio/webm", filename: "voice-note.exe" }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a file over 10 MB", async () => {
    const response = await POST(
      audioRequest({ byteLength: MAX_AUDIO_BYTES + 1 }),
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an oversized request before parsing it", async () => {
    const request = new Request("http://localhost/api/transcribe", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=test",
        "content-length": String(MAX_AUDIO_BYTES * 2),
      },
      body: "not really form data",
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an empty recording", async () => {
    const response = await POST(audioRequest({ byteLength: 0 }));

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rate-limits each user to 20 requests per minute", async () => {
    for (let i = 0; i < VOICE_REQUESTS_PER_MINUTE; i += 1) {
      checkVoiceRateLimit("user-1");
    }

    const response = await POST(audioRequest());

    expect(response.status).toBe(429);
    expect(response.headers.get("Retry-After")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards the recording to Groq and returns the text", async () => {
    const response = await POST(audioRequest({ lang: "en-IN" }));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      text: "star recruiter emails",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(GROQ_TRANSCRIPTIONS_URL);
    expect(init.method).toBe("POST");
    expect(new Headers(init.headers).get("authorization")).toBe(
      `Bearer ${SECRET}`,
    );

    const form = upstreamForm();
    expect(form.get("model")).toBe("whisper-large-v3-turbo");
    expect(form.get("response_format")).toBe("json");
    // Default lang is en-IN → Whisper auto-detects (Hinglish).
    expect(form.get("language")).toBeNull();
    expect(String(form.get("prompt"))).toContain("mailpilot");
    const file = form.get("file");
    expect(file).toBeInstanceOf(Blob);
    expect((file as File).name).toBe("voice-note.webm");
  });

  it("accepts iOS audio/mp4 uploads", async () => {
    const response = await POST(
      audioRequest({ type: "audio/mp4", filename: "voice-note.mp4" }),
    );

    expect(response.status).toBe(200);
    expect((upstreamForm().get("file") as File).type).toBe("audio/mp4");
  });

  it("lets Whisper auto-detect for en-IN (Hinglish is common)", async () => {
    const response = await POST(audioRequest({ lang: "en-IN" }));

    expect(response.status).toBe(200);
    expect(upstreamForm().get("language")).toBeNull();
  });

  it("pins English for en-US", async () => {
    const response = await POST(audioRequest({ lang: "en-US" }));

    expect(response.status).toBe(200);
    expect(upstreamForm().get("language")).toBe("en");
  });

  it("lets Whisper auto-detect when the client is not English", async () => {
    const response = await POST(audioRequest({ lang: "hi-IN" }));

    expect(response.status).toBe(200);
    expect(upstreamForm().get("language")).toBeNull();
  });

  it("maps an upstream 429 to a friendly 429", async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ error: { message: "rate limited" } }), {
        status: 429,
      }),
    );

    const response = await POST(audioRequest());

    expect(response.status).toBe(429);
    const body = (await response.json()) as { error: string };
    expect(body.error).toMatch(/busy right now/i);
  });

  it("returns a sanitized 502 without ever echoing the key", async () => {
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: { message: `Incorrect API key provided: ${SECRET}` },
        }),
        { status: 401 },
      ),
    );

    const response = await POST(audioRequest());
    const raw = await response.text();

    expect(response.status).toBe(502);
    expect(raw).not.toContain(SECRET);
    expect(raw).toContain("[redacted]");
  });

  it("returns a sanitized 502 on network failure", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));

    const response = await POST(audioRequest());
    const body = (await response.json()) as { error: string };

    expect(response.status).toBe(502);
    expect(body.error).toContain("Couldn't transcribe");
    expect(body.error).not.toContain(SECRET);
  });

  it("returns 502 when Groq responds with invalid JSON", async () => {
    fetchMock.mockResolvedValue(new Response("<html>bad gateway</html>"));

    const response = await POST(audioRequest());

    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string };
    expect(body.error).not.toContain(SECRET);
  });

  it("returns 502 when Groq omits the text field", async () => {
    fetchMock.mockResolvedValue(Response.json({ x_groq: { id: "req_1" } }));

    const response = await POST(audioRequest());

    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      error: "The transcription service returned an unexpected response.",
    });
  });
});
