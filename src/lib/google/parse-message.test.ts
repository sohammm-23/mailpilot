import type { gmail_v1 } from "googleapis";
import { describe, expect, it } from "vitest";

import {
  MAX_BODY_CHARS,
  extractBodyText,
  getHeader,
  hasAttachment,
  parseAddress,
  toEmailFacts,
} from "@/lib/google/parse-message";

function b64(text: string): string {
  return Buffer.from(text, "utf8").toString("base64url");
}

const INTERNAL_DATE = String(Date.UTC(2026, 0, 15, 9, 30, 0));

function message(
  overrides: Partial<gmail_v1.Schema$Message> = {},
): gmail_v1.Schema$Message {
  return {
    id: "msg-1",
    threadId: "thread-1",
    internalDate: INTERNAL_DATE,
    snippet: "A short snippet",
    labelIds: ["INBOX", "UNREAD"],
    ...overrides,
  };
}

function withHeaders(
  headers: Array<{ name: string; value: string }>,
): gmail_v1.Schema$MessagePartHeader[] {
  return headers;
}

describe("parseAddress", () => {
  it("lower-cases a quoted display name address", () => {
    expect(parseAddress('"Jane Doe" <Jane.Doe@Acme.COM>')).toBe(
      "jane.doe@acme.com",
    );
  });

  it("parses an unquoted display name", () => {
    expect(parseAddress("Jane Doe <jane@acme.com>")).toBe("jane@acme.com");
  });

  it("parses a bare address", () => {
    expect(parseAddress("bob@example.com")).toBe("bob@example.com");
  });

  it("returns an empty string for an empty header", () => {
    expect(parseAddress("")).toBe("");
    expect(parseAddress("   ")).toBe("");
  });
});

describe("toEmailFacts", () => {
  it("extracts facts from a multipart/alternative message, preferring text/plain", () => {
    const msg = message({
      payload: {
        mimeType: "multipart/alternative",
        headers: withHeaders([
          { name: "From", value: '"Jane Doe" <Jane.Doe@Acme.COM>' },
          { name: "To", value: "Bob <bob@example.com>" },
          { name: "Subject", value: "Interview invite" },
          { name: "Date", value: "Thu, 15 Jan 2026 09:30:00 +0000" },
        ]),
        parts: [
          {
            mimeType: "text/plain",
            body: { data: b64("Hi Bob,\n\n   Let's talk   soon.\n\n— Jane") },
          },
          {
            mimeType: "text/html",
            body: { data: b64("<p>Hi Bob, <b>let's talk</b> soon.</p>") },
          },
        ],
      },
    });

    const facts = toEmailFacts(msg);

    expect(facts).toMatchObject({
      gmailId: "msg-1",
      threadId: "thread-1",
      from: '"Jane Doe" <Jane.Doe@Acme.COM>',
      fromAddress: "jane.doe@acme.com",
      to: "Bob <bob@example.com>",
      subject: "Interview invite",
      snippet: "A short snippet",
      labelIds: ["INBOX", "UNREAD"],
      hasAttachment: false,
    });
    expect(facts.bodyText).toBe("Hi Bob, Let's talk soon. — Jane");
    expect(facts.receivedAt).toEqual(new Date(Number(INTERNAL_DATE)));
  });

  it("walks nested multipart/mixed and detects the attachment", () => {
    const msg = message({
      payload: {
        mimeType: "multipart/mixed",
        headers: withHeaders([
          { name: "From", value: "Recruiter <recruiter@talent.io>" },
          { name: "Subject", value: "Offer attached" },
        ]),
        parts: [
          {
            mimeType: "multipart/related",
            parts: [
              {
                mimeType: "multipart/alternative",
                parts: [
                  {
                    mimeType: "text/plain",
                    body: { data: b64("Please find the offer attached.") },
                  },
                  {
                    mimeType: "text/html",
                    body: { data: b64("<p>Please find the offer attached.</p>") },
                  },
                ],
              },
            ],
          },
          {
            mimeType: "application/pdf",
            filename: "offer.pdf",
            body: { attachmentId: "att-1", size: 12345 },
          },
        ],
      },
    });

    const facts = toEmailFacts(msg);

    expect(facts.hasAttachment).toBe(true);
    expect(facts.bodyText).toBe("Please find the offer attached.");
    expect(hasAttachment(msg)).toBe(true);
  });

  it("strips HTML when there is no text/plain part", () => {
    const msg = message({
      payload: {
        mimeType: "text/html",
        headers: withHeaders([
          { name: "from", value: "news@example.com" },
          { name: "subject", value: "Weekly digest" },
        ]),
        body: {
          data: b64(
            "<html><head><style>.x{color:red}</style></head><body>" +
              "<h1>Hello&nbsp;<b>world</b></h1>" +
              "<p>News &amp; more &#8212; today</p>" +
              "<script>alert('nope')</script>" +
              "</body></html>",
          ),
        },
      },
    });

    const facts = toEmailFacts(msg);

    expect(facts.subject).toBe("Weekly digest");
    expect(facts.fromAddress).toBe("news@example.com");
    expect(facts.bodyText).toBe("Hello world News & more — today");
  });

  it("tolerates missing headers and an empty payload", () => {
    const msg = message({ payload: undefined, labelIds: undefined });

    const facts = toEmailFacts(msg);

    expect(facts).toEqual({
      gmailId: "msg-1",
      threadId: "thread-1",
      from: "",
      fromAddress: "",
      to: "",
      subject: "",
      snippet: "A short snippet",
      bodyText: "",
      labelIds: [],
      hasAttachment: false,
      receivedAt: new Date(Number(INTERNAL_DATE)),
    });
  });

  it("falls back to the Date header when internalDate is missing", () => {
    const msg = message({
      internalDate: null,
      payload: {
        headers: withHeaders([
          { name: "Date", value: "Thu, 15 Jan 2026 09:30:00 +0000" },
        ]),
      },
    });

    expect(toEmailFacts(msg).receivedAt).toEqual(
      new Date("Thu, 15 Jan 2026 09:30:00 +0000"),
    );
  });

  it("truncates bodies to 4000 characters", () => {
    const msg = message({
      payload: {
        mimeType: "text/plain",
        body: { data: b64("x".repeat(MAX_BODY_CHARS + 500)) },
      },
    });

    expect(toEmailFacts(msg).bodyText).toHaveLength(MAX_BODY_CHARS);
  });
});

describe("extractBodyText", () => {
  it("joins multiple text/plain parts", () => {
    const msg = message({
      payload: {
        mimeType: "multipart/mixed",
        parts: [
          { mimeType: "text/plain", body: { data: b64("first") } },
          { mimeType: "text/plain", body: { data: b64("second") } },
        ],
      },
    });

    expect(extractBodyText(msg)).toBe("first second");
  });

  it("ignores attachment bodies even when they are text/plain", () => {
    const msg = message({
      payload: {
        mimeType: "multipart/mixed",
        parts: [
          { mimeType: "text/plain", body: { data: b64("real body") } },
          {
            mimeType: "text/plain",
            filename: "notes.txt",
            body: { data: b64("attachment contents") },
          },
        ],
      },
    });

    expect(extractBodyText(msg)).toBe("real body");
  });

  it("returns an empty string when there is no body", () => {
    expect(extractBodyText(message({ payload: { mimeType: "text/plain" } }))).toBe(
      "",
    );
  });
});

describe("getHeader", () => {
  it("matches headers case-insensitively and returns empty when absent", () => {
    const msg = message({
      payload: {
        headers: withHeaders([{ name: "X-Custom", value: "value" }]),
      },
    });

    expect(getHeader(msg, "x-custom")).toBe("value");
    expect(getHeader(msg, "Subject")).toBe("");
  });
});
