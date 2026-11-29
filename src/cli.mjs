#!/usr/bin/env node
/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /src/cli.mjs
 *	@Date: 2025-08-11T12:29:11-07:00 (1754940551)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-01T12:11:19-08:00 (1793563879)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * CLI entry point for envManager: `envm` command.
 * Supports read/write, PATH ops, --scope, --raw/--expanded, --backup, --verify, --dry-run.
 * @module cli
 */
import { envManager } from "./index.mjs";
import { assertScope } from "./scope.mjs";

function printResult(res) {
	if (typeof res === "string" || typeof res === "undefined") {
		console.log(res ?? "");
		return;
	}
	console.log(JSON.stringify(res, null, 2));
}

import { readFile } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const USAGE = "Usage: envm get|set|unset|path|backup|version [options]";
const USAGE_DETAIL = `${USAGE}
  envm get --name NAME [--scope session|user|system] [--raw]
  envm set --name NAME --value VALUE [--scope ...] [--dry-run] [--backup false] [--verify false]
  envm unset --name NAME [--scope ...] [--dry-run]
  envm path get|prepend|append|remove|sort|unique --name NAME [--values A:B] [--unique] [--validate] [--scope ...]
  envm backup list [--scope ...] | envm backup restore ID`;

// Flags that never take a value. Every other --flag takes the next word, unless that word is itself a --flag.
const BOOLEAN_FLAGS = new Set(["raw", "dry-run", "unique", "validate", "version"]);

/**
 * Splits argv into --flags and positional words. A flag never swallows another flag as its value, so
 * `set FOO --scope user` has no value rather than the value "--scope".
 * @param {string[]} argv
 * @returns {{ flags: Record<string, string | true | null>, positionals: string[] }}
 */
function parseArgs(argv) {
	const flags = {};
	const positionals = [];
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (!a.startsWith("--") || a === "--") {
			positionals.push(a);
			continue;
		}
		const key = a.slice(2);
		if (BOOLEAN_FLAGS.has(key)) {
			flags[key] = true;
		} else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
			flags[key] = argv[++i];
		} else {
			// A value flag with nothing after it: null, so a caller can tell "given without a value" from "not given".
			flags[key] = null;
		}
	}
	return { flags, positionals };
}

function missing(what, flag) {
	return new Error(`Missing ${what} (${flag})\n${USAGE_DETAIL}`);
}

async function main(argv = process.argv.slice(2)) {
	const { flags: args, positionals } = parseArgs(argv);
	const cmd = args.version ? "version" : positionals[0] === "-v" ? "version" : positionals[0];
	// Variable name: --name, or the word after the command. `path` has an op first, so its name is the word after that.
	const nameAt = cmd === "path" ? 2 : 1;
	const name = args.name ?? positionals[nameAt];
	const valueAt = nameAt + 1;
	const value = args.value ?? positionals[valueAt];
	const scope = args.scope === undefined ? "session" : args.scope;
	const raw = !!args.raw;
	const backup = args.backup !== "false";
	const verify = args.verify !== "false";
	const dryRun = !!args["dry-run"];
	const needName = () => {
		if (name === undefined) throw missing("variable name", "--name NAME");
	};

	try {
		if (["get", "set", "unset", "path", "backup"].includes(cmd)) {
			if (scope === null) throw missing("scope", "--scope session|user|system");
			assertScope(scope);
		}
		if (cmd === "version") {
			// Read version from package.json
			const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
			console.log(pkg.version);
		} else if (cmd === "get") {
			needName();
			const fn = raw ? envManager.getRaw : envManager.getExpanded;
			printResult(await fn(name, { scope }));
		} else if (cmd === "set") {
			needName();
			if (value === undefined) throw missing("value", "--value VALUE");
			if (dryRun) {
				printResult({ ok: true, dryRun: true, name, value, scope });
			} else {
				printResult(await envManager.set(name, value, { scope, backup, verify }));
			}
		} else if (cmd === "unset") {
			needName();
			if (dryRun) {
				printResult({ ok: true, dryRun: true, name, scope });
			} else {
				printResult(await envManager.unset(name, { scope, backup, verify }));
			}
		} else if (cmd === "path") {
			const op = positionals[1];
			if (op === "get") {
				needName();
				printResult(await envManager.path.get({ name, scope, raw }));
			} else if (["prepend", "append", "remove", "sort", "unique"].includes(op)) {
				needName();
				if (["prepend", "append", "remove"].includes(op) && args.values == null) {
					throw missing("values", "--values A:B");
				}
				const values = (args.values || "").split(envManager.delim);
				printResult(await envManager.path[op]({ name, scope, values, unique: !!args.unique, validate: !!args.validate }));
			} else {
				throw new Error("Unknown path op");
			}
		} else if (cmd === "backup") {
			if (positionals[1] === "list") {
				printResult(await envManager.backup.list({ scope }));
			} else if (positionals[1] === "restore") {
				if (positionals[2] === undefined) throw missing("backup id", "envm backup restore ID");
				printResult(await envManager.backup.restore(positionals[2]));
			} else {
				throw new Error("Unknown backup op");
			}
		} else {
			console.log(USAGE);
		}
	} catch (e) {
		console.error("Error:", e.message);
		process.exit(1);
	}
}

/**
 * True when this file is the process entry point. npm runs the bin through a symlink in node_modules/.bin,
 * so the real path of argv[1] is compared with this module's own path, not the raw URL string.
 * @returns {boolean}
 */
function isMain() {
	if (!process.argv[1]) return false;
	try {
		return fileURLToPath(import.meta.url) === realpathSync(process.argv[1]);
	} catch {
		return false;
	}
}

if (isMain()) {
	// Always purge backups on process exit
	// Through envManager, so the CLI bundle uses the library's backup state instead of its own copy.
	const doPurge = () => envManager.backup.purge().catch(() => {});
	process.on("exit", doPurge);
	process.on("SIGINT", () => {
		doPurge().then(() => process.exit(130));
	});
	process.on("SIGTERM", () => {
		doPurge().then(() => process.exit(143));
	});
	main();
}

export { main };
