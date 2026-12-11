/**
 * Debug one compile with provider errors visible (keys never printed).
 * Usage: npx tsx --tsconfig tsconfig.json scripts/debug-compile.ts "request text"
 */
import { config } from "dotenv";
config({ path: ".env.local", quiet: true });

async function main() {
  const text = process.argv[2] ?? "When I get a bank SMS saying debited, notify me with the amount";
  const { getDefaultProvider } = await import("@/lib/llm");
  const { compileWorkflow } = await import("@/lib/workflow/compiler/compile");
  const { integrations } = await import("@/lib/integrations");

  const llmMod = await import("@/lib/llm");
  const only = process.env.DEBUG_PROVIDER;
  const base =
    only === "gemini"
      ? new llmMod.GeminiProvider({ apiKey: process.env.GEMINI_API_KEY ?? "" })
      : getDefaultProvider();
  let call = 0;
  const llm = {
    id: base.id,
    async generateJSON<T>(opts: Parameters<typeof base.generateJSON<T>>[0]): Promise<T> {
      const n = ++call;
      const started = Date.now();
      try {
        const out = await base.generateJSON(opts);
        console.log(`  call ${n}: ok (${Date.now() - started}ms)`);
        return out;
      } catch (e) {
        const msg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        console.log(`  call ${n}: FAILED (${Date.now() - started}ms) ${msg.replace(/(AIza|AQ\.|gsk_)[A-Za-z0-9_.-]+/g, "$1****")}`);
        throw e;
      }
    },
  };

  console.log(`provider: ${base.id}\nrequest: ${text}`);
  const result = await compileWorkflow(text, llm, integrations);
  console.log(JSON.stringify(result, null, 2).slice(0, 2500));
}

main().catch((e) => {
  console.error("FATAL", e instanceof Error ? e.message : e);
  process.exit(1);
});
