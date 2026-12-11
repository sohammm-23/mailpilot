/**
 * Smoke test: compile one English rule through the real free LLM pool.
 * Sends no email data. Never prints keys.  Run: npx tsx scripts/smoke-llm.ts
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

async function main() {
  const { compileAutomation } = await import("@/lib/engine");
  const { getDefaultProvider } = await import("@/lib/llm");

  console.log("keys present:", {
    gemini: Boolean(process.env.GEMINI_API_KEY),
    groq: Boolean(process.env.GROQ_API_KEY),
  });

  const llm = getDefaultProvider();
  const samples = [
    "Star emails from recruiters about interviews",
    "Label emails from acme.com as Clients and mark them read",
    "Add meeting invites from my professor to my calendar",
    "Forward invoices to my accountant",
  ];
  for (const text of samples) {
    const started = Date.now();
    const result = await compileAutomation(text, llm);
    console.log(`\n> ${text}  (${Date.now() - started}ms)`);
    console.log(JSON.stringify(result, null, 2));
  }
}

main().catch((error: unknown) => {
  console.error("FAILED:", error instanceof Error ? `${error.name}: ${error.message}` : error);
  process.exit(1);
});
