import { describe, expect, it } from "vitest";

import { integrations as registeredIntegrations } from "@/lib/integrations";
import {
  COMPILER_EXAMPLES,
  filterExamples,
} from "@/lib/workflow/compiler/examples";
import { validateWorkflow } from "@/lib/workflow/compiler/validate";
import { fixtureIntegrations } from "@/lib/workflow/compiler/test-fixtures";

const integrations = fixtureIntegrations();

describe("compiler examples", () => {
  it("ships 10 to 24 examples", () => {
    expect(COMPILER_EXAMPLES.length).toBeGreaterThanOrEqual(10);
    expect(COMPILER_EXAMPLES.length).toBeLessThanOrEqual(24);
  });

  it("every positive example is a valid workflow against the fixture catalog", () => {
    for (const example of COMPILER_EXAMPLES) {
      if (example.response.status !== "ok") continue;
      expect(
        validateWorkflow(example.response.workflow, integrations),
        example.request,
      ).toEqual({ ok: true });
    }
  });

  it("covers the required outcomes", () => {
    const statuses = COMPILER_EXAMPLES.map(
      (example) => example.response.status,
    );
    expect(statuses).toContain("unsupported");
    expect(statuses).toContain("needs_info");
    expect(statuses).toContain("ok");
    const reasons = COMPILER_EXAMPLES.filter(
      (example) => example.response.status === "unsupported",
    ).map((example) =>
      example.response.status === "unsupported" ? example.response.reason : "",
    );
    expect(reasons.join(" ")).toContain("Instagram");
    expect(reasons.join(" ")).toContain("social");
  });

  it("no unsupported example claims supported actions are impossible", () => {
    const reasons = COMPILER_EXAMPLES.filter(
      (example) => example.response.status === "unsupported",
    )
      .map((example) =>
        example.response.status === "unsupported" ? example.response.reason : "",
      )
      .join(" ");
    for (const supported of [
      "forward",
      "send email",
      "send emails",
      "delete",
      "unsubscribe",
      "SMS reply",
      "stock",
      "battery",
    ]) {
      expect(reasons.toLowerCase()).not.toContain(supported.toLowerCase());
    }
  });

  it("covers send, trash, unsubscribe, reply, markets and battery examples", () => {
    const requests = COMPILER_EXAMPLES.map((example) => example.request).join(
      "\n",
    );
    for (const expected of [
      "Forward invoice emails to ca@example.com",
      "Forward invoices to my accountant",
      "Delete OTP emails after reading",
      "Unsubscribe me from promotional newsletters",
      "I'm driving",
      "Nifty falls 3%",
      "battery drops below 20%",
      "Auto-reply to emails with my free slots",
    ]) {
      expect(requests).toContain(expected);
    }
    const forwardMissing = COMPILER_EXAMPLES.find(
      (example) => example.request === "Forward invoices to my accountant",
    );
    expect(forwardMissing?.response.status).toBe("needs_info");
  });

  it("filters examples down to the available integration types", () => {
    const gmailOnly = integrations.filter((integration) =>
      ["gmail", "core", "ai"].includes(integration.id),
    );
    const filtered = filterExamples(gmailOnly);
    const requests = filtered.map((example) => example.request).join("\n");
    expect(requests).toContain("recruiters");
    expect(requests).not.toContain("my Expenses sheet");
    expect(requests).not.toContain("my YouTube channel");
  });

  it("offers the run-once and partial-support examples only when their types exist", () => {
    const available = filterExamples(integrations).map(
      (example) => example.request,
    );
    expect(available).toContain("Add my mom's birthday on 12 March every year");
    expect(available).toContain(
      "Every day at 8am push me today's date and any reminders",
    );

    const calendarMissing = integrations.filter(
      (integration) => integration.id !== "calendar",
    );
    const withoutCalendar = filterExamples(calendarMissing).map(
      (example) => example.request,
    );
    expect(withoutCalendar).not.toContain(
      "Add my mom's birthday on 12 March every year",
    );
  });

  it("validates every offered example against the real registered integrations", () => {
    // `filterExamples` drops examples whose trigger/step types are not
    // registered, so this stays green as integrations land one by one.
    const offered = filterExamples(registeredIntegrations);
    expect(offered.length).toBeGreaterThan(0);
    for (const example of offered) {
      if (example.response.status !== "ok") continue;
      expect(
        validateWorkflow(example.response.workflow, registeredIntegrations),
        example.request,
      ).toEqual({ ok: true });
    }
  });
});
