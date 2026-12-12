import { describe, expect, it } from "vitest";

import { exfiltrationViolations } from "./exfil-guard";
import type { Workflow } from "./types";

const wf = (types: string[]): Workflow => ({
  version: 2,
  trigger: { type: "gmail.new_email", config: {} },
  steps: types.map((type, i) => ({ id: `s${i + 1}`, type, input: {} })),
});

describe("exfiltration guard", () => {
  it("blocks replying to the sender together with reading other private data", () => {
    expect(exfiltrationViolations(wf(["gmail.search", "ai.summarize", "gmail.reply"]))).toHaveLength(1);
    expect(exfiltrationViolations(wf(["calendar.list_events", "ios.reply_to_sender"]))).toHaveLength(1);
    expect(exfiltrationViolations(wf(["sheets.read_summary", "gmail.unsubscribe"]))).toHaveLength(1);
  });

  it("allows replies built only from the incoming message", () => {
    expect(exfiltrationViolations(wf(["ai.classify", "filter", "gmail.reply"]))).toEqual([]);
  });

  it("allows reading private data when the recipient is one the user typed", () => {
    expect(exfiltrationViolations(wf(["gmail.search", "ai.summarize", "gmail.send_email"]))).toEqual([]);
    expect(exfiltrationViolations(wf(["calendar.list_events", "push.notify"]))).toEqual([]);
  });
});
