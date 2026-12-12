import { describe, expect, it } from "vitest";

import type { FieldSpec, Integration } from "@/lib/workflow/types";
import {
  CATALOG_TOKEN_BUDGET,
  FIELD_DESCRIPTION_LIMIT,
  INDEX_TOKEN_BUDGET,
  estimateTokens,
  matchIntegrationIds,
  renderCatalog,
  renderIndex,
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
    expect(catalog).toContain("limits: sends only to addresses the user typed");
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

describe("renderIndex", () => {
  const index = renderIndex(fixtureIntegrations());

  it("lists ids, titles and type names only — no field details", () => {
    expect(index).toContain("- gmail — Gmail:");
    expect(index).toContain("triggers: gmail.new_email");
    expect(index).toContain(
      "actions: gmail.star, gmail.add_label, gmail.archive",
    );
    expect(index).toContain("gmail.forward");
    expect(index).toContain("gmail.reply");
    expect(index).not.toContain("outputs:");
    expect(index).not.toContain("sideEffect:");
    expect(index).not.toContain("gmailId");
  });

  it("keeps 10 integrations under the routing index budget", () => {
    const text = renderIndex(syntheticIntegrations(10, 8));
    expect(estimateTokens(text)).toBeLessThanOrEqual(INDEX_TOKEN_BUDGET);
    expect(INDEX_TOKEN_BUDGET).toBeLessThanOrEqual(800);
  });

  it("handles an empty registry", () => {
    expect(renderIndex([])).toContain("no integrations are available");
  });
});

describe("matchIntegrationIds", () => {
  const ints = fixtureIntegrations();

  it("maps the obvious day-to-day keywords", () => {
    expect(matchIntegrationIds("star recruiter emails", ints)).toContain("gmail");
    expect(matchIntegrationIds("my meeting tomorrow", ints)).toContain("calendar");
    expect(matchIntegrationIds("notify me", ints)).toContain("push");
    expect(matchIntegrationIds("every Monday at 9am", ints)).toContain(
      "schedule",
    );
    expect(matchIntegrationIds("bank SMS debited", ints)).toContain("ios");
    expect(matchIntegrationIds("add a row to my spreadsheet", ints)).toContain(
      "sheets",
    );
  });

  it("also matches integration ids and title words", () => {
    expect(matchIntegrationIds("gmail", ints)).toContain("gmail");
    expect(matchIntegrationIds("my YouTube channel", ints)).toContain("youtube");
    expect(matchIntegrationIds("an iPhone shortcut", ints)).toContain("ios");
  });

  it("routes the send, markets and battery families", () => {
    expect(matchIntegrationIds("forward this email", ints)).toContain("gmail");
    expect(matchIntegrationIds("reply to this email", ints)).toContain("gmail");
    expect(matchIntegrationIds("unsubscribe me", ints)).toContain("gmail");
    expect(matchIntegrationIds("delete email", ints)).toContain("gmail");
    expect(matchIntegrationIds("alert me if Nifty falls 3%", ints)).toContain(
      "markets",
    );
    expect(matchIntegrationIds("bitcoin price", ints)).toContain("markets");
    expect(matchIntegrationIds("battery below 20", ints)).toContain("ios");
    expect(matchIntegrationIds("when I plug in my charger", ints)).toContain(
      "ios",
    );
  });

  it("does not match inside longer words", () => {
    expect(matchIntegrationIds("emailing", ints)).not.toContain("gmail");
  });
});

function demoIntegration(inputFields: FieldSpec[]): Integration {
  const source = fixtureIntegrations().find(
    (integration) => integration.id === "ai",
  )!;
  return {
    id: "demo",
    title: "Demo",
    description: "Demo integration.",
    connection: "none",
    triggers: [],
    actions: [
      {
        ...source.actions[0],
        type: "demo.do",
        title: "Do",
        description: "Do something.",
        inputFields,
        outputFields: [],
      },
    ],
  };
}

describe("renderer trimming", () => {
  it("caps long field descriptions at a word boundary", () => {
    const longDescription = Array.from(
      { length: 40 },
      (_, index) => `word${index}`,
    ).join(" ");
    const text = renderCatalog([
      demoIntegration([
        { name: "x", type: "string", description: longDescription },
      ]),
    ]);
    expect(text).toContain("…");
    expect(text).not.toContain(longDescription);
    const inputLine = text
      .split("\n")
      .find((line) => line.trimStart().startsWith("input:"));
    expect(inputLine).toBeDefined();
    expect(inputLine!.length).toBeLessThanOrEqual(FIELD_DESCRIPTION_LIMIT + 40);
  });

  it("renders enums compactly", () => {
    const text = renderCatalog([
      demoIntegration([
        {
          name: "category",
          type: "string",
          description: "category",
          enum: ["Food", "Travel", "Bills"],
        },
      ]),
    ]);
    expect(text).toContain("category:string (category; one of Food|Travel|Bills)");
  });

  it("shows the allowed template for literal-only reply targets", () => {
    const text = renderCatalog([
      demoIntegration([
        {
          name: "to",
          type: "string",
          description: "reply target",
          literalOnly: true,
          allowedTemplates: ["{{trigger.sender}}"],
        },
      ]),
    ]);
    expect(text).toContain("literal only — only {{trigger.sender}} allowed");
  });
});
