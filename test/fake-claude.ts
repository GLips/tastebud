/**
 * Stands in for `claude -p` in the recall judge tests: `fake-claude.ts <mode> <capture file> <claude args…>`.
 * `answer` records its argv and stdin, then answers like the real CLI's JSON envelope; `hang` records
 * its pid and never answers.
 */
import { writeFileSync } from "node:fs";

const [mode, captureFile, ...claudeArgs] = process.argv.slice(2);
if (captureFile === undefined) throw new Error("fake-claude needs a capture file");

if (mode === "hang") {
  writeFileSync(captureFile, String(process.pid));
  setInterval(() => {}, 1_000);
} else {
  const prompt = await new Response(Bun.stdin.stream()).text();
  writeFileSync(captureFile, JSON.stringify({ args: claudeArgs, prompt }));
  // Belief index lines are the only prompt lines that start with a bare `id: `.
  const [first, second] = [...prompt.matchAll(/^([\w-]+): /gm)].map((match) => match[1]);
  process.stdout.write(
    JSON.stringify({
      type: "result",
      subtype: "success",
      is_error: false,
      total_cost_usd: 0.02,
      usage: { input_tokens: 5, cache_creation_input_tokens: 9000, cache_read_input_tokens: 1000, output_tokens: 120 },
      structured_output: {
        next_step: "Wrap the bulk buttons in a tinted panel.",
        picks: [
          { id: first, reason: "about to nest a bordered button in a panel", confidence: 0.9 },
          { id: second, reason: "loosely related", confidence: 0.2 },
          { id: "never-offered", reason: "made up", confidence: 0.99 },
          { id: first, reason: "said twice", confidence: 0.1 },
        ],
      },
    }),
  );
}
