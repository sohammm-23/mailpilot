import { describe, expect, it } from "vitest";

import { literalOnlyViolations, literalValueAllowed } from "./literal-guard";
import type { FieldSpec } from "./types";

const recipient: FieldSpec = {
  name: "to",
  type: "string",
  description: "recipient",
  literalOnly: true,
};
const replyTo: FieldSpec = {
  ...recipient,
  allowedTemplates: ["{{trigger.sender}}"],
};

describe("literal-only guard", () => {
  it("allows literals and rejects any template in a literal-only field", () => {
    expect(literalValueAllowed("me@example.com", recipient)).toBe(true);
    expect(literalValueAllowed(["a@x.com", "b@x.com"], recipient)).toBe(true);
    expect(literalValueAllowed("{{trigger.fromAddress}}", recipient)).toBe(false);
    expect(literalValueAllowed(["a@x.com", "{{s1.email}}"], recipient)).toBe(false);
    expect(literalValueAllowed("x {{s1.to}} y", recipient)).toBe(false);
  });

  it("allows only the exact whitelisted template, nothing mixed", () => {
    expect(literalValueAllowed("{{trigger.sender}}", replyTo)).toBe(true);
    expect(literalValueAllowed("{{s1.text}}", replyTo)).toBe(false);
    expect(literalValueAllowed("+91 {{trigger.sender}}", replyTo)).toBe(false);
  });

  it("ignores fields that are not literal-only", () => {
    const body: FieldSpec = { name: "body", type: "string", description: "b" };
    expect(literalValueAllowed("Hi {{trigger.fromName}}", body)).toBe(true);
  });

  it("reports violations per field for a raw step input", () => {
    const errors = literalOnlyViolations(
      "s2",
      { to: "{{trigger.fromAddress}}", text: "hello" },
      { inputFields: [recipient, { name: "text", type: "string", description: "t" }] },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("s2.input.to");
  });
});
