/**
 * Groq speech-to-text constants. Endpoint, field names, model id and accepted
 * formats verified against Groq's API reference (`/openai/v1/audio/transcriptions`,
 * models `whisper-large-v3` and `whisper-large-v3-turbo`, response `{ text }`).
 */
export const GROQ_TRANSCRIPTIONS_URL =
  "https://api.groq.com/openai/v1/audio/transcriptions";

export const GROQ_TRANSCRIPTION_MODEL = "whisper-large-v3-turbo";

/**
 * Short domain hint. Whisper's `prompt` is text that biases spelling of words
 * likely to appear in the recording — not an instruction.
 */
export const TRANSCRIPTION_PROMPT =
  "Automation request for mailpilot: Gmail, calendar, UPI, debited, push notification, Google Sheets.";
