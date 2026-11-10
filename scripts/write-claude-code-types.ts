/**
 * Writes the `claude-code` module the mod in plugins/tastebud types itself against, from the Claude Code
 * installed here, to node_modules/.cache/claude-code-types/claude-code.d.ts. Nothing publishes it: the
 * engine writes it only beside a mod it hot-reloads, or into its temp folder when the plugin-authoring
 * skill loads. It is Anthropic's generated file, so it stays out of the repo.
 *
 *   bun scripts/write-claude-code-types.ts   rewrites it unless it already names the installed version
 *
 * The skill loads under `claude -p` in a throwaway home, config and temp folder, with a dummy key and an
 * API address that refuses: the file is written before the request, which fails in a second, so the run
 * costs nothing and touches no ~/.claude.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

/** Where plugins/tastebud/tsconfig.json reads the declaration from. */
const CLAUDE_CODE_TYPES_PATH = join(root, "node_modules/.cache/claude-code-types/claude-code.d.ts");

const installedClaudeCodeVersion = (claude: string): string => {
  const output = Bun.spawnSync([claude, "--version"]).stdout.toString();
  const version = /^(\d+\.\d+\.\d+)/.exec(output)?.[1];
  if (version === undefined) throw new Error(`\`claude --version\` printed no version: ${output}`);
  return version;
};

/** The engine's first line, `// Written by Claude Code <version>.`, says which build wrote it. */
const writtenClaudeCodeVersion = (): string | undefined => {
  const firstLine = readFileSync(CLAUDE_CODE_TYPES_PATH, "utf8").split("\n", 1)[0];
  return /^\/\/ Written by Claude Code (\S+)\.$/.exec(firstLine ?? "")?.[1];
};

const generateClaudeCodeTypes = (claude: string, version: string): void => {
  const scratch = mkdtempSync(join(tmpdir(), "tastebud-claude-code-types-"));
  try {
    const run = Bun.spawnSync([claude, "-p", "--no-session-persistence", "/plugin-authoring"], {
      cwd: scratch,
      env: {
        PATH: process.env["PATH"] ?? "",
        HOME: scratch,
        CLAUDE_CONFIG_DIR: join(scratch, "config"),
        CLAUDE_CODE_TMPDIR: join(scratch, "tmp"),
        ANTHROPIC_API_KEY: "unused",
        ANTHROPIC_BASE_URL: "http://127.0.0.1:9",
        CLAUDE_CODE_MAX_RETRIES: "0",
      },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 60_000,
    });
    const written = [
      ...new Bun.Glob(`*/bundled-skills/${version}/*/plugin-authoring/types/claude-code.d.ts`).scanSync({
        cwd: join(scratch, "tmp"),
        absolute: true,
      }),
    ];
    const declaration = written[0];
    if (written.length !== 1 || declaration === undefined)
      throw new Error(
        `Claude Code ${version} wrote ${String(written.length)} plugin-authoring declarations, not 1, when the skill loaded headless. Its output:\n${run.stdout.toString()}${run.stderr.toString()}`,
      );
    mkdirSync(dirname(CLAUDE_CODE_TYPES_PATH), { recursive: true });
    copyFileSync(declaration, CLAUDE_CODE_TYPES_PATH);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
};

/** Makes sure the declaration on disk is the installed Claude Code's, writing it when it isn't. */
export const ensureClaudeCodeTypes = (): void => {
  const claude = Bun.which("claude");
  if (claude === null)
    throw new Error(
      "Claude Code isn't installed (no `claude` on PATH): the mod in plugins/tastebud type-checks against the declaration it writes. Install it from https://docs.claude.com/en/docs/claude-code and run this again.",
    );
  const version = installedClaudeCodeVersion(claude);
  if (existsSync(CLAUDE_CODE_TYPES_PATH) && writtenClaudeCodeVersion() === version) return;
  generateClaudeCodeTypes(claude, version);
};

if (import.meta.main) ensureClaudeCodeTypes();
