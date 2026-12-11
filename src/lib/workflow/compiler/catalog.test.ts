import { describe, expect, it } from "vitest";

import {
  CATALOG_TOKEN_BUDGET,
  estimateTokens,
  renderCatalog,
} from "@/lib/workflow/compiler/catalog";
import {
  fixtureIntegrations,
  syntheticIntegrations,
} from "@/lib/workflow/compiler/test-fixtures";

describe("estimateTokens", () => {
  it("estimates chars / 4, rounded up", () => {
    expect(estimateTokens("")).toBe(0);
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("abcde")).toBe(2);
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });
});

describe("renderCatalog", () => {
  const catalog = renderCatalog(fixtureIntegrations());

  it("renders every integration with its title and limitations", () => {
    expect(catalog).toContain("### gmail — Gmail (connection: google)");
    expect(catalog).toContain("limits: cannot send email (drafts only)");
    expect(catalog).toContain("### schedule — Schedule (connection: none)");
  });

  it("renders trigger config and output fields", () => {
    expect(catalog).toContain("- schedule.cron — Fires on a recurring cron schedule.");
    expect(catalog).toContain(
      "config: cron:string (5-field cron expression), timeZone?:string (IANA time zone)",
    );
    expect(catalog).toContain("outputs: firedAt:datetime (scheduled time)");
  });

  it("renders action inputs, outputs, side effects and field markers", () => {
    expect(catalog).toContain(
      "- sheets.append_row — Append one row to a sheet. sideEffect: yes",
    );
    expect(catalog).toContain(
      "sheet:string (sheet tab name; literal only — no {{templates}})",
    );
    expect(catalog).toContain("values:string[] (cell values)");
    expect(catalog).toContain("sideEffect: no");
    expect(catalog).toContain("subject:string (subject; untrusted)");
  });

  it("says so when no integrations are available", () => {
    expect(renderCatalog([])).toContain("(no integrations are available)");
  });

  it("is deterministic for the same integrations", () => {
    expect(renderCatalog(fixtureIntegrations())).toBe(catalog);
  });
});

describe("catalog token budget", () => {
  it("keeps 6 integrations × 8 actions under the documented budget", () => {
    const catalog = renderCatalog(syntheticIntegrations(6, 8));
    const tokens = estimateTokens(catalog);
    expect(tokens).toBeLessThanOrEqual(CATALOG_TOKEN_BUDGET);
    // Keep the documented budget honest: it must be a realistic free-tier size.
    expect(CATALOG_TOKEN_BUDGET).toBeLessThanOrEqual(4000);
  });

  it("keeps the realistic fixture catalog well under the same budget", () => {
    const catalog = renderCatalog(fixtureIntegrations());
    expect(estimateTokens(catalog)).toBeLessThanOrEqual(CATALOG_TOKEN_BUDGET);
  });
});
