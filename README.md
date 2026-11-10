<p align="center"><img src="docs/assets/banner.png" alt="tastebud: your taste, remembered" width="100%"></p>

# Tastebud

An opinionated memory layer for agents.

Execution is cheap now that agents do it, so a person's judgment is the moat. Tastebud captures the ad hoc decisions and preferences a person brings: their words, verbatim, with provenance. It turns patterns in those words into conclusions the person ratifies, never forgets a rejection, and hands agents the right conclusion in the right place.

You bring the sources and the agents. Tastebud fetches nothing and calls no model.

> Status: v2. It ships as one compiled executable; working on it needs [Bun](https://bun.sh). The contract is [`docs/v2-spec.md`](docs/v2-spec.md); build notes are in [`docs/notes.md`](docs/notes.md).

## The model

- **Sources are someone's exact words.** A source records who said what, when and where, with a frozen excerpt around it, so it still makes sense after the original is edited or deleted. Each source has a kind: the default is `memory`, and a store can add others, like `call-quote` for customer calls. An edit becomes a new source that `revises` the old one. An agent's own words are never a source.
- **Derivations are one-line conclusions a human ratified.** An agent proposes one, citing the sources it rests on, and only the owner accepts, rejects or retracts it. The default derived kind is `belief` ("how I work"); a store can add others, like `insight` ("what customers keep telling us") or `idea` ("things to try"). Each kind ships its own proposal prompt, and its recall policy says whether agents get it injected, can pull it, or never see it.
- **Places say where work happens.** A place is a repo (`github.com/acme/web::`, or a subpath like `github.com/acme/web::apps/checkout`), a directory (`~/Notes/clients/acme`) or a name (`clients/acme`). A derivation's scope is `global` or a list of places, and it applies wherever one of its places covers where you are. A proposal with no scope defaults to where you are: under the default `git` resolver, the repo you're in. Agents never widen a scope on their own; the owner can amend it when they accept.
- **Nothing changes without the owner.** An accepted derivation never edits itself. New evidence becomes a new proposal that `supersedes` the old one, and that needs ratifying too.
- **Rejections are kept and read back.** "We don't actually think this" is stored with the reason. A new proposal that nearly repeats a rejection in an overlapping scope is refused unless the agent names it with `--despite` and says what changed. Recall shows rejections next to what was accepted.

Everything else follows from that. The store is append-only markdown with YAML frontmatter, one file per source, derivation, decision and thread entry, laid out by month (`sources/2026/10/…`). The SQLite index in `.index/` is a cache you can delete. The folder can live in git, Dropbox or an Obsidian vault, and you can read it without Tastebud running.

## Install

Install is only getting an agent connected. Setup is a conversation the agent leads.

Tastebud runs on macOS (arm64, x64) and Linux (x64, arm64); there is no Windows build. Each install downloads one 28–41 MB binary on first use, with `curl` and `tar`. The lines below pin this release; to upgrade, change the version in them (or reinstall the plugin).

**Claude Code: the plugin.** One line brings judged recall (automatic), the MCP server with its one tool, `capture`, and `/tastebud:review` (opens the review UI), and puts `tastebud` on the agent's shell PATH. The plugin downloads the Tastebud binary for its own version on first start, so there is nothing else to install.

```bash
claude plugin install tastebud --marketplace GLips/tastebud --config recall=true
```

Inside Claude Code that is `/plugin install tastebud --marketplace GLips/tastebud`, or on releases before 2.1.275, `/plugin marketplace add GLips/tastebud` then `/plugin install tastebud@tastebud`; those may note that `recall` is not yet set, and unset means on. Recall is on: a judge running in the background picks which accepted derivations of the `inject` kinds the agent's next step needs, and the next tool result or prompt carries them, never delaying your prompt and doing nothing without a store; `/config` (the plugin's "Recall" row) turns it off, as does `echo '{"recall":"false"}' | claude plugin configure tastebud@tastebud --values-stdin`. To use a store other than `~/.tastebud`, add `{"env":{"TASTEBUD_STORE":"<root>"}}` to `~/.claude/settings.json`; recall and the MCP server both read it. The first session downloads the binary while the MCP server starts, inside Claude Code's 30-second MCP timeout; on a slow connection, reconnect with `/mcp` once it finishes, or raise `MCP_TIMEOUT` (milliseconds) in that `env`.

**Other hosts** get capture only: Tastebud currently installs automatic recall only for Claude Code, and the MCP-only setup for Codex and other hosts provides capture, so their agents save your words but nothing you accepted reaches them on its own. They run the npm package through `npx`, so they need Node. Like the plugin, its first run downloads the release binary into `~/.cache/tastebud`, and later runs download nothing more. Run this once before registering, so the download happens here, where a failure shows, not during the host's first connection:

```bash
npx -y tastebud@0.2.0 --version
```

Add `--store <root>` after `mcp` for a store other than `~/.tastebud`.

- Codex: `codex mcp add tastebud -- npx -y tastebud@0.2.0 mcp`. The first start fetches the package and the binary; if Codex gives up on it, raise `startup_timeout_sec` under `[mcp_servers.tastebud]` in `~/.codex/config.toml`.
- Cursor: [![Add to Cursor](https://cursor.com/deeplink/mcp-install-dark.svg)](https://cursor.com/en/install-mcp?name=tastebud&config=eyJjb21tYW5kIjoibnB4IiwiYXJncyI6WyIteSIsInRhc3RlYnVkQDAuMi4wIiwibWNwIl19), or `{"mcpServers":{"tastebud":{"command":"npx","args":["-y","tastebud@0.2.0","mcp"]}}}` in `~/.cursor/mcp.json`. Any other MCP client (Claude Desktop, Windsurf, …) takes the same JSON.
- VS Code: `code --add-mcp '{"name":"tastebud","type":"stdio","command":"npx","args":["-y","tastebud@0.2.0","mcp"]}'`

**The CLI alone.** One executable with the review UI inside; no Bun, no Node:

```bash
curl -fsSL https://github.com/GLips/tastebud/releases/latest/download/install.sh | sh   # into ~/.local/bin
npm install -g tastebud                                                                  # or through npm
```

Or download `tastebud-<os>-<arch>.tar.gz` from the release page. Binaries run on macOS (arm64, x64) and Linux (x64, arm64). With the CLI on your PATH, any host can run `tastebud mcp` instead of the `npx` line. A config may import its own relative files and `node:` builtins, never packages.

Then **ask your agent to set Tastebud up**. Setup runs from a shell, so ask an agent that has one (Claude Code with the plugin does). It runs `tastebud config-show --guide` and asks who you are, whose words you want kept and from where, what conclusions you want drawn from them, and where your work lives. It tests the place resolver on your real directories, shows you the whole `tastebud.config.ts` and its diff, and writes it once you say yes. Then it checks capture and automatic recall separately: it captures something you said, proposes a belief from it for you to accept, and shows recall bringing it back. If nothing you said in the chat is worth keeping, it offers to look through what you typed in recent Claude Code sessions, with your OK on which projects and days, and shows you up to three things to pick from rather than asking you to invent a preference.

The store is `--store`, else `$TASTEBUD_STORE`, else `~/.tastebud`. Without an agent, `tastebud init` writes a commented starter config.

## Everyday use

In Claude Code with the plugin, three things happen, and only the last needs you:

- **Recall is automatic.** After each message you send, and every tenth tool call while the agent works, a judge (Sonnet, in the background) reads the latest exchange and every accepted belief that applies where you're working, works out what the agent is about to do, and picks the beliefs that step needs. The next tool result or prompt hands them to the agent, so your messages never wait on it. The agent never has to decide to look anything up, and a belief is sent at most once until the conversation is compacted.
- **The agent captures your words.** When you correct it or state a preference, it saves your exact words with `capture`. A saved source is evidence, not a belief: what agents are shown doesn't change yet.
- **You review.** Now and then, ask your agent to review your saved words. It runs `tastebud catalog --guide`, checks what you already accepted and rejected, and proposes beliefs that cite your words. `/tastebud:review` opens the review UI, where you accept or reject each one, narrowing its scope if you like. Once you accept one, recall brings it back wherever it applies.
- **Or catch up on what you already said.** `/tastebud:review` in a fresh Claude Code session reads what you typed since the last catch-up, in every project, and proposes what's worth keeping (at most 5, skill ideas too if you keep that kind) before opening the review UI. It saves only the words a proposal cites, quoting the transcript exactly, and you accept or reject each proposal. Each kind of source keeps its own place: meeting notes it can't reach from where you run it stay unread until a catch-up runs where it can. Nothing runs on a schedule.

Tastebud currently installs automatic recall only for Claude Code. The MCP-only setup for Codex, Cursor, VS Code and other MCP clients provides capture only. Their agents save your words into the same store, and you review them from Claude Code or the CLI, but nothing you accept reaches those agents automatically.

## Try the demo

```bash
tastebud seed --store /tmp/tastebud-demo   # a fictional store: Dana, Acme's web and billing repos, three customer calls
export TASTEBUD_STORE=/tmp/tastebud-demo
tastebud recall "tailwind styling" --at github.com/acme/billing-api::
tastebud review                            # review UI on http://127.0.0.1:4747
```

[`docs/demo.md`](docs/demo.md) is a five-minute tour of that store.

## The CLI at a glance

| Command | What it does |
|---|---|
| `tastebud catalog` | The kinds in this store, each kind's proposal prompt, where you are. Agents read it first; `--guide` adds how to turn saved words into proposals. |
| `tastebud capture` | Append a source: someone's exact words. With `--transcript-session` and `--transcript-message`, words from a Claude Code session, whose speaker, time and place come from the transcript. |
| `tastebud transcript-candidates` | What you typed in recent Claude Code sessions (`--days`, `--project`), each message with the reference `capture` takes, and counts of what was left out and why. |
| `tastebud propose` | Propose a derivation that cites sources, with a scope and the near-repeat check. |
| `tastebud recall "<query>"` | What applies here: accepted, then rejected, then raw sources, each with why it matched. |
| `tastebud list` / `tastebud show <ref>` | Browse by kind, status, place, subject or text; one record with its evidence, decisions and thread. |
| `tastebud thread-reply <ref> "<text>"` | Answer the owner's note on a review thread. |
| `tastebud review` / `tastebud review listen` | The review UI (`--open` opens it in a browser, reusing one already up for the store); a long-lived listener that wakes an agent when the owner writes a note. |
| `tastebud places` / `tastebud repoint` | Places in use and an audit of scopes that match none of your directories; propose moving a scope from one place to another. |
| `tastebud hook judge` / `hook delivery` / `hook preview` / `hook log` | Judged recall for a live session and what became of its picks; the recall judge run once on a transcript; what it picked lately and why. |
| `tastebud mcp` | The MCP server: `capture`, over stdio. |
| `tastebud config-show` / `config-check` / `config-write` | Setup's operations: the config and its hash, validate a candidate and diff it, write it (creating the store). `config-show --guide` adds the setup interview. |
| `tastebud init` / `tastebud seed` / `tastebud reindex` | The starter config; the demo store; rebuild the index. |

Every command has `--help`, and most take `--json`. Commands that read where you are take `--in <dir>` (resolve that directory) or `--at <place>` (take that place as given). Exit codes: 0 ok, 1 broken, 2 bad input (including a proposal with no scope from an unknown place), 3 refused (a near repeat), 4 conflict.

Only the owner decides, and only in the review UI. `tastebud open [ref]` prints the review link (the inbox, or one record), opens it in a browser at a terminal, and writes nothing.

## Agents

**MCP.** `tastebud mcp` serves one tool, `capture`, and instructions saying when to call it: only when the owner asks the agent to remember something or plainly states a lasting rule, since a catch-up over past sessions finds the rest. The instructions and the tool's description list the store's source kinds, each with its config `description` as the line on when to save it, so a kind the owner adds changes what agents listen for; the server reads them as it starts. `said_by: "owner"` is the configured owner and the words land in the config's `conversationSourceKind`, so capture needs no lookup first. Everything else runs through the CLI: recall reaches Claude Code through the plugin's judged recall, and an agent with a shell proposes, recalls and sets up with `tastebud`. The server never uses its own working directory: when the client offers exactly one `file://` root, that is where the agent is; otherwise `capture` takes `in` (a directory) or `at` (places).

**Curating.** `tastebud catalog --guide` is the procedure an agent follows when you ask it to review your saved words: read the sources, check related derivations (rejected ones too), propose with citations and a conservative scope, and hand you the review link. Its "Catch up" section is what `/tastebud:review` runs: `tastebud catch-up` says, per source kind, how far earlier catch-ups read and what waits (your Claude Code messages, up to about 300k tokens a catch-up, in batches of up to ~150k tokens so a normal week is one), one Sonnet subagent per batch reads every session in it together and returns references and repeated points rather than summaries, `transcript-candidates --similar-to` finds a request you repeat, quotes are captured by reference only when a proposal cites them, and `tastebud catch-up-done` records each source kind read in full.

Registered by hand against an installed CLI (the [install section](#install) has the plugin and the `npx` lines):

```bash
claude mcp add tastebud -- tastebud mcp   # Claude Code without the plugin
codex mcp add tastebud -- tastebud mcp    # Codex
```

Cursor reads `~/.cursor/mcp.json` (or `.cursor/mcp.json` in a project):

```json
{ "mcpServers": { "tastebud": { "command": "tastebud", "args": ["mcp"] } } }
```

Add `--store <dir>` after `mcp`, or set `TASTEBUD_STORE` in the server's environment, to use a store other than `~/.tastebud`.

**The Claude Code plugin** lives in [`plugins/tastebud`](plugins/tastebud), served from this repo's marketplace. Its `bin/tastebud` runs the release binary of the plugin's version, downloaded once into `~/.cache/tastebud/<version>/` (or `$XDG_CACHE_HOME`), and is on the Bash tool's PATH, so Claude can run the CLI too. `/tastebud:review`, its only command, runs `tastebud review --open`, starting the review server for the session if it isn't up. Its server shows as `plugin:tastebud:tastebud`, and its one tool as `mcp__plugin_tastebud_tastebud__capture`.

**Judged recall.** The plugin's hooks module, [`hooks/judged-recall.ts`](plugins/tastebud/hooks/judged-recall.ts), on by default, decides when; the CLI does the rest. Recall happens in two halves:

- **Judging, in the background.** After each message you send, and on every tenth tool call since it, the module starts `tastebud hook judge` and lets your prompt or the tool call go on. The judge is Sonnet through `claude -p` with no tools, settings or MCP servers, so it can't reach Tastebud. It reads your latest message, the agent's latest text and its last 12 tool calls (one line each, never their output), plus every accepted `inject` belief in scope with its trigger, and states the agent's next step before it picks. Picks below 0.35 confidence are held back. One judge runs per session at a time, at most three on the machine, each for at most 30 s.
- **Delivery, with the next tool result or prompt.** The picks ride on whichever comes first, as one block asking the agent to say in one line when one changed what it did, and the module reports them with `tastebud hook delivery`. Each belief goes out at most once per context: the module passes what it sent to the next judge as `--exclude`, until the conversation is compacted or cleared. Picks from before a compaction are dropped.

It never adds raw sources or rejected derivations, attaches nothing inside subagents, and ignores notifications and slash commands. The pick log lives in `<store>/.index/recall/<session>/`; what was sent lives in the module's memory, so reloading the plugin can send a belief once more. Another harness can do the same with two commands: `tastebud hook judge --session <id> --in <dir> [--prompt <text>|-] [--exclude <id>]… --json` prints `{ requestId, picks, injection? }`, and `tastebud hook delivery --session <id> --request <requestId> --outcome delivered|stale` records what became of them.

`tastebud hook preview --transcript <session.jsonl>` runs the judge once on that session's latest moment (or on a prompt you give it) and shows its read of the next step, each pick, its confidence and reason, touching no session's state. `tastebud hook log` shows what the judge picked in recent sessions and what became of each pick: waiting, sent, held back (and why) or stale. The review UI's recall page shows the same log and never runs the judge.

## `tastebud.config.ts` (reference)

Each store has one editable file. Setup writes it; you can also edit it by hand. It default-exports a plain object, so it needs no imports, and the review server picks up edits without a restart.

```ts
export default {
  owner: "human:dana",
  ownerName: "Dana", // the label on the owner's captured words (default: the id after human:)
  conversationSourceKind: "memory", // where capture puts words heard in conversation, when given no kind; needed only with several source kinds

  // "git" (the default): a repo place from the origin remote, else the directory.
  // "directories": always the directory. Or a function, which replaces both:
  place: ({ cwd, source }) => {
    if (source?.address?.startsWith("granola://")) return ["clients/acme"];
    const client = cwd?.match(/\/Notes\/clients\/([^/]+)/)?.[1];
    return client === undefined ? [] : [`clients/${client}`]; // [] means "unknown": only global applies
  },

  // Giving sourceKinds or derivedKinds replaces the defaults (memory, belief) whole.
  sourceKinds: {
    memory: { singular: "memory", plural: "memories" },
    "call-quote": { singular: "call quote", plural: "call quotes" },
  },
  derivedKinds: {
    belief: {
      singular: "belief", plural: "beliefs",
      sources: ["memory"], recall: "inject", acceptLabel: "Believe",
      proposalPrompt: "Propose a belief when the owner's own words show a durable preference…",
    },
    insight: {
      singular: "insight", plural: "insights",
      description: "What customers keep telling us.",
      sources: ["call-quote"], recall: "pull", acceptLabel: "Accept",
      proposalPrompt: "Propose an insight when two or more customers, on different calls, say the same thing…",
    },
  },

  review: { port: 4747 }, // where `tastebud review` serves and agents' links point
};
```

- A resolver function gets `{ cwd, source, env }` and returns place keys. It must be deterministic. `source` is set only when capturing.
- `recall` is `inject` (judged recall brings it automatically, and `tastebud recall` finds it), `pull` (only `tastebud recall`, which agents run when asked) or `never` (only list, show and the review UI).
- `sources` lists the source kinds a derivation of that kind must cite. A kind you remove later is retired: its records stay readable but can't be proposed, accepted or recalled.
- The demo's [`demo/.tastebud/tastebud.config.ts`](demo/.tastebud/tastebud.config.ts) has three full proposal prompts to copy from.

## Developing

Run Tastebud from a checkout to change it and see the result at once: no build, no release.

```bash
git clone https://github.com/GLips/tastebud && cd tastebud
bun install
bun run build:review   # the review UI `tastebud review` serves; rerun after UI changes
bun run dev:link       # `tastebud` on your PATH (~/.bun/bin) runs this checkout's source
```

Then point your agent at it:

- **Claude Code, keeping the plugin:** add `{"env":{"TASTEBUD_BIN":"~/.bun/bin/tastebud"}}` to `~/.claude/settings.json`. The plugin's MCP server and recall then run your checkout instead of downloading its release, in every session, so a broken checkout breaks Tastebud everywhere until you fix it or remove the variable. For the plugin's own files (the hooks module and `/tastebud:review`), install it from the checkout: `claude plugin marketplace add "$PWD"`, then `claude plugin install tastebud@tastebud --config recall=true`. A local marketplace loads the plugin in place, so edits arrive with the next session or `/reload-plugins`.
- **Any host, without the plugin:** register the linked command, e.g. `claude mcp add tastebud -- tastebud mcp` or `codex mcp add tastebud -- tastebud mcp`.

The MCP server is a long-running process: after changing code, reconnect it (`/mcp` in Claude Code) or start a new session. `bun run dev:unlink` removes the link.

`bun run dev:review` runs the UI with hot reload on :4747. `bun run build:binary` compiles `dist/bin/<os>-<arch>/tastebud`
for this machine (`--all` for every platform), and `bun run check` is the gate.

## Out of scope

Fetching or ingesting sources, agent-authored sources, summarised sources, derivations that change themselves, topics and oracles, decay ranking, and writing derivations into other files such as CLAUDE.md.

## Prior art

Karpathy's LLM wiki, Matt Pocock's personal wiki, Yak's memory and builder packages, basic-memory (files as truth), Graphiti (two timelines), Letta (a commit per edit), the [Open Knowledge Format](https://github.com/GoogleCloudPlatform/open-knowledge-format) (records are OKF-conformant through `type` and actor ids), and the Agent Memory Atlas's "rejected-value tombstone".

## License

MIT. See [LICENSE](LICENSE).
