/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /src/platform/posix.mjs
 *	@Date: 2025-08-11T12:29:11-07:00 (1754940551)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-01T17:55:25-08:00 (1793584525)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * POSIX environment variable adapter for envManager.
 * Handles dotfile/system env read/write, expansion, backup/verify/rollback, delimiter, path helpers.
 * @module platform/posix
 */
import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import * as pathUtils from "../path-utils.mjs";
import * as backup from "../backup.mjs";
import { assertScope } from "../scope.mjs";

const DELIM = ":";

/**
 * Path of the system-scope environment file. Defaults to /etc/environment; set ENVM_SYSTEM_ENV_FILE to redirect it
 * (tests use this so they never touch the real file).
 * @returns {string}
 */
function systemFile() {
	return process.env.ENVM_SYSTEM_ENV_FILE || "/etc/environment";
}

/**
 * Parse a managed `export NAME='value'` profile line.
 * @param {string} line
 * @returns {{name: string, value: string}|null}
 */
function parseExport(line) {
	const m = line.match(/^export\s+([^=\s]+)=(.*)$/);
	if (!m) return null;
	let value = m[2];
	if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) value = value.slice(1, -1);
	return { name: m[1], value };
}

/**
 * Get raw value of an environment variable from the given scope.
 * @param {string} name
 * @param {{scope: 'session'|'user'|'system'}} opts
 * @returns {Promise<string|undefined>}
 */
async function getRaw(name, { scope }) {
	assertScope(scope);
	if (scope === "session") {
		return process.env[name];
	}
	if (scope === "user") {
		// Read the value back from the managed block in ~/.profile
		let content;
		try {
			content = await fs.readFile(join(homedir(), ".profile"), "utf8");
		} catch {
			return undefined;
		}
		const block = content.match(/# envm-begin\n([\s\S]*?)# envm-end/m);
		if (!block) return undefined;
		for (const line of block[1].split(/\n/)) {
			const parsed = parseExport(line);
			if (parsed && parsed.name === name) return parsed.value;
		}
		return undefined;
	}
	if (scope === "system") {
		// Read the value back from the system file, using the NAME='value' lines set() writes
		let content;
		try {
			content = await fs.readFile(systemFile(), "utf8");
		} catch {
			return undefined;
		}
		for (const line of content.split(/\r?\n/)) {
			const eq = line.indexOf("=");
			if (eq < 1 || line.slice(0, eq) !== name) continue;
			let value = line.slice(eq + 1);
			if (value.length >= 2 && (value[0] === "'" || value[0] === '"') && value.endsWith(value[0])) value = value.slice(1, -1);
			return value;
		}
		return undefined;
	}
}

/**
 * Expand environment variable references in a value (e.g., $VAR, ${VAR}).
 * @param {string} name
 * @param {{scope: string, expandAcrossScopes?: boolean}} opts
 * @returns {Promise<string|undefined>}
 */
async function getExpanded(name, { scope }) {
	let raw = await getRaw(name, { scope });
	if (!raw) return raw;
	// Expand $VAR and ${VAR} recursively
	const expand = async (val) =>
		val.replace(/\$(\w+)|\${(\w+)}/g, (m, v1, v2) => {
			const v = v1 || v2;
			if (v === name) return m; // prevent infinite loop
			const sub = process.env[v] || "";
			return sub;
		});
	return expand(raw);
}

/**
 * Set an environment variable in the given scope.
 * @param {string} name
 * @param {string} value
 * @param {{scope: string, backup?: boolean, verify?: boolean, rollbackOnFail?: boolean}} opts
 * @returns {Promise<Result>}
 */
async function set(name, value, opts = {}) {
	const { scope, backup: doBackup = true, rollbackOnFail = true } = opts || {};
	assertScope(scope);
	let file, oldContent, newContent, verification, rollback;
	if (scope === "session") {
		const previous = process.env[name];
		process.env[name] = value;
		return { ok: true, scope, name, previous, next: value, verification: true, rollback: null, notes: ["session only"] };
	}
	if (scope === "user") {
		file = join(homedir(), ".profile");
		try {
			oldContent = await fs.readFile(file, "utf8");
		} catch {
			oldContent = "";
		}
		if (doBackup) await backup.createBackup(scope, name, oldContent);
		let block = oldContent.match(/# envm-begin\n([\s\S]*?)# envm-end/m);
		let lines = block ? block[1].split(/\n/) : [];
		let found = false;
		lines = lines.map((l) => {
			const parsed = parseExport(l);
			if (parsed && parsed.name === name) {
				found = true;
				return `export ${name}='${value}'`;
			}
			return l;
		});
		if (!found) lines.push(`export ${name}='${value}'`);
		const newBlock = `# envm-begin\n${lines.filter(Boolean).join("\n")}\n# envm-end`;
		newContent = oldContent.replace(/# envm-begin[\s\S]*?# envm-end/m, newBlock);
		if (!/# envm-begin/.test(newContent)) newContent += `\n${newBlock}\n`;
		await fs.writeFile(file, newContent, "utf8");
		verification = (await getRaw(name, { scope })) === value;
		if (!verification && rollbackOnFail && doBackup) {
			await fs.writeFile(file, oldContent, "utf8");
			rollback = true;
		}
		return { ok: verification, scope, name, previous: undefined, next: value, verification, rollback, notes: [file] };
	}
	if (scope === "system") {
		file = systemFile();
		try {
			oldContent = await fs.readFile(file, "utf8");
		} catch {
			oldContent = "";
		}
		if (doBackup) await backup.createBackup(scope, name, oldContent);
		let lines = oldContent.split(/\n/);
		let found = false;
		lines = lines.map((l) => {
			if (l.startsWith(name + "=")) {
				found = true;
				return `${name}='${value}'`;
			}
			return l;
		});
		if (!found) lines.push(`${name}='${value}'`);
		newContent = lines.join("\n");
		await fs.writeFile(file, newContent, "utf8");
		verification = (await getRaw(name, { scope })) === value;
		if (!verification && rollbackOnFail && doBackup) {
			await fs.writeFile(file, oldContent, "utf8");
			rollback = true;
		}
		return { ok: verification, scope, name, previous: undefined, next: value, verification, rollback, notes: [file] };
	}
}

/**
 * Unset an environment variable in the given scope.
 * @param {string} name
 * @param {{scope: string, backup?: boolean, verify?: boolean, rollbackOnFail?: boolean}} opts
 * @returns {Promise<Result>}
 */
async function unset(name, opts = {}) {
	const { scope, backup: doBackup = true, rollbackOnFail = true } = opts || {};
	assertScope(scope);
	let file, oldContent, newContent, verification, rollback;
	if (scope === "session") {
		const previous = process.env[name];
		delete process.env[name];
		return { ok: true, scope, name, previous, next: undefined, verification: true, rollback: null, notes: ["session only"] };
	}
	if (scope === "user") {
		file = join(homedir(), ".profile");
		try {
			oldContent = await fs.readFile(file, "utf8");
		} catch {
			oldContent = "";
		}
		if (doBackup) await backup.createBackup(scope, name, oldContent);
		let block = oldContent.match(/# envm-begin\n([\s\S]*?)# envm-end/m);
		let lines = block ? block[1].split(/\n/) : [];
		// Compare the parsed name instead of building a RegExp from it, so metacharacters in the name stay literal.
		lines = lines.filter((l) => {
			const m = l.match(/^export\s+([^=\s]+)=/);
			return !(m && m[1] === name);
		});
		const newBlock = `# envm-begin\n${lines.filter(Boolean).join("\n")}\n# envm-end`;
		newContent = oldContent.replace(/# envm-begin[\s\S]*?# envm-end/m, newBlock);
		if (!/# envm-begin/.test(newContent)) newContent += `\n${newBlock}\n`;
		await fs.writeFile(file, newContent, "utf8");
		verification = (await getRaw(name, { scope })) === undefined;
		if (!verification && rollbackOnFail && doBackup) {
			await fs.writeFile(file, oldContent, "utf8");
			rollback = true;
		}
		return { ok: verification, scope, name, previous: undefined, next: undefined, verification, rollback, notes: [file] };
	}
	if (scope === "system") {
		file = systemFile();
		try {
			oldContent = await fs.readFile(file, "utf8");
		} catch {
			oldContent = "";
		}
		if (doBackup) await backup.createBackup(scope, name, oldContent);
		let lines = oldContent.split(/\n/);
		lines = lines.filter((l) => !l.startsWith(name + "="));
		newContent = lines.join("\n");
		await fs.writeFile(file, newContent, "utf8");
		verification = (await getRaw(name, { scope })) === undefined;
		if (!verification && rollbackOnFail && doBackup) {
			await fs.writeFile(file, oldContent, "utf8");
			rollback = true;
		}
		return { ok: verification, scope, name, previous: undefined, next: undefined, verification, rollback, notes: [file] };
	}
}

/**
 * Get PATH-like variable (raw or expanded).
 * @param {{name?: string, scope: string, raw?: boolean}} opts
 * @returns {Promise<string>}
 */
async function get({ name = "PATH", scope, raw = false }) {
	return raw ? getRaw(name, { scope }) : getExpanded(name, { scope });
}

/**
 * Prepend values to a PATH-like environment variable.
 * @param {{ name?: string, scope: string, values: string[], unique?: boolean, validate?: boolean, delim?: string }} opts
 * @returns {Promise<Result>}
 * @example
 * await prepend({ name: "PATH", scope: "user", values: ["/usr/local/bin"] });
 */
async function prepend({ name = "PATH", scope, values, unique = true, validate = false, delim = DELIM }) {
	const current = (await getRaw(name, { scope })) || "";
	let segments = pathUtils.split(current, delim);
	segments = [...values, ...segments];
	if (unique) segments = pathUtils.unique(segments, false);
	if (validate && !pathUtils.validate(segments)) throw new Error("Invalid path segments");
	return set(name, pathUtils.join(segments, delim), { scope });
}

/**
 * Append values to a PATH-like environment variable.
 * @param {{ name?: string, scope: string, values: string[], unique?: boolean, validate?: boolean, delim?: string }} opts
 * @returns {Promise<Result>}
 * @example
 * await append({ name: "PATH", scope: "user", values: ["/usr/local/bin"] });
 */
async function append({ name = "PATH", scope, values, unique = true, validate = false, delim = DELIM }) {
	const current = (await getRaw(name, { scope })) || "";
	let segments = pathUtils.split(current, delim);
	segments = [...segments, ...values];
	if (unique) segments = pathUtils.unique(segments, false);
	if (validate && !pathUtils.validate(segments)) throw new Error("Invalid path segments");
	return set(name, pathUtils.join(segments, delim), { scope });
}

/**
 * Remove values from a PATH-like environment variable.
 * @param {{ name?: string, scope: string, values: string[], delim?: string }} opts
 * @returns {Promise<Result>}
 * @example
 * await remove({ name: "PATH", scope: "user", values: ["/usr/local/bin"] });
 */
async function remove({ name = "PATH", scope, values, delim = DELIM }) {
	const current = (await getRaw(name, { scope })) || "";
	let segments = pathUtils.split(current, delim);
	segments = segments.filter((s) => !values.includes(s));
	return set(name, pathUtils.join(segments, delim), { scope });
}

/**
 * Sort the segments of a PATH-like environment variable alphabetically.
 * @param {{ name?: string, scope: string, delim?: string }} opts
 * @returns {Promise<Result>}
 * @example
 * await sort({ name: "PATH", scope: "user" });
 */
async function sort({ name = "PATH", scope, delim = DELIM }) {
	const current = (await getRaw(name, { scope })) || "";
	let segments = pathUtils.split(current, delim);
	segments = segments.sort();
	return set(name, pathUtils.join(segments, delim), { scope });
}

/**
 * Remove duplicate segments from a PATH-like environment variable (case-sensitive).
 * @param {{ name?: string, scope: string, delim?: string }} opts
 * @returns {Promise<Result>}
 * @example
 * await unique({ name: "PATH", scope: "user" });
 */
async function unique({ name = "PATH", scope, delim = DELIM }) {
	const current = (await getRaw(name, { scope })) || "";
	let segments = pathUtils.split(current, delim);
	segments = pathUtils.unique(segments, false);
	return set(name, pathUtils.join(segments, delim), { scope });
}

/**
 * Restore environment from backup data.
 * @param {string} data - File content to restore
 * @param {{scope: string, name: string, id: string, file: string}} opts
 * @returns {Promise<boolean>}
 */
async function restoreFromBackup(data, opts = {}) {
	let target;
	if (opts.scope === "user") {
		const { homedir } = await import("os");
		target = join(homedir(), ".profile");
	} else if (opts.scope === "system") {
		target = systemFile();
	} else {
		return false;
	}
	try {
		await fs.writeFile(target, data, "utf8");
		return true;
	} catch {
		return false;
	}
}

export { getRaw, getExpanded, set, unset, get, prepend, append, remove, sort, unique, DELIM, restoreFromBackup };
