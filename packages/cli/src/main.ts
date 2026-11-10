#!/usr/bin/env bun
/**
 * `tastebud`: the CLI. Exit codes: 0 ok, 1 broken (a bug or a corrupt store), 2 invalid input,
 * 3 refused (a near repeat to name with --despite, or a retired kind), 4 conflict (already decided).
 */
import { runTastebudCli } from "#cli/routes/tastebud-command.ts";

await runTastebudCli();
