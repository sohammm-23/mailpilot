/** Runs ai.classify on sample texts with the real provider. No user data. */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

async function main() {
  const { aiIntegration } = await import("@/lib/integrations/ai");
  const { getDefaultProvider } = await import("@/lib/llm");
  const classify = aiIntegration.actions.find((a) => a.type === "ai.classify")!;
  const question =
    "Is this email from a recruiter or hiring manager about an interview invitation or scheduling?";
  const samples = {
    recruiter:
      "Interview invitation: Software Engineer role at Razorpay\n\nHi Soham, thanks for applying. We'd like to invite you to a 45-minute technical interview. Are you free Tuesday or Wednesday afternoon? Best, Priya (Talent Acquisition)",
    newsletter: "Your weekly digest\n\nTop stories from Medium this week: 10 tips for productivity.",
  };
  const llm = getDefaultProvider();
  const ctx = {
    userId: "debug",
    automationId: null,
    eventId: "debug",
    getLlm: async () => llm,
    get: async () => {
      throw new Error("no connections in debug");
    },
    now: () => new Date(),
    dryRun: true,
  };
  for (const [name, text] of Object.entries(samples)) {
    const input = classify.inputSchema.parse({ text, question });
    const result = await classify.execute(input, ctx as never);
    console.log(name, "→", JSON.stringify(result.output), "|", result.summary);
  }
}
main().catch((e) => {
  console.error("FAILED:", e instanceof Error ? `${e.name}: ${e.message}` : e);
  process.exit(1);
});
