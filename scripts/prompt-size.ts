/** Prints compiler prompt sizes (no network). Run: npx tsx --tsconfig tsconfig.json scripts/prompt-size.ts */
const SAMPLE_REQUESTS = [
  "star recruiter emails",
  "bank SMS debited → log + notify",
  "every morning at 8 send me today's meetings",
  "when my Amazon order email says delivered, notify me",
  "add IRCTC tickets to my calendar",
];

async function main() {
  const { integrations } = await import("@/lib/integrations");
  const { estimateTokens, renderCatalog, renderIndex } = await import(
    "@/lib/workflow/compiler/catalog"
  );
  const { buildBudgetedCompilerPrompt, buildCompilerSystemPrompt, selectIntegrations } =
    await import("@/lib/workflow/compiler/compile");
  const { matchIntegrationIds } = await import("@/lib/workflow/compiler/catalog");

  console.log("integrations:", integrations.map((i) => i.id).join(", "));
  for (const integration of integrations) {
    const text = renderCatalog([integration]);
    console.log(
      `  ${integration.id.padEnd(10)} ${String(estimateTokens(text)).padStart(5)} tokens`,
    );
  }
  console.log("catalog total:", estimateTokens(renderCatalog(integrations)), "tokens");
  console.log("index:", estimateTokens(renderIndex(integrations)), "tokens");
  console.log(
    "all integrations profile (unrouted) prompt:",
    estimateTokens(
      buildCompilerSystemPrompt(integrations, {
        now: new Date(),
        timeZone: "Asia/Kolkata",
      }),
    ),
    "tokens",
  );
  const allBudgeted = buildBudgetedCompilerPrompt(integrations, {
    now: new Date(),
    timeZone: "Asia/Kolkata",
  });
  console.log(
    "all integrations stage-2 prompt (budget guard):",
    estimateTokens(allBudgeted.prompt),
    `tokens; examples:${allBudgeted.examples.length}${allBudgeted.trimmed ? " (trimmed)" : ""}`,
  );

  console.log("");
  console.log("stage-2 prompt per request (keyword hints only; stage 1 may add more):");
  for (const request of SAMPLE_REQUESTS) {
    const hinted = matchIntegrationIds(request, integrations);
    const selected = selectIntegrations(integrations, hinted);
    const { prompt, examples, trimmed } = buildBudgetedCompilerPrompt(selected, {
      now: new Date(),
      timeZone: "Asia/Kolkata",
    });
    console.log(
      `  ${String(estimateTokens(prompt)).padStart(5)} tokens  [${selected
        .map((integration) => integration.id)
        .join(", ")}]  examples:${examples.length}${trimmed ? " (trimmed)" : ""}  — ${request}`,
    );
  }
}

main();
