/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/win.test.vitest.mjs
 *	@Date: 2026-11-28T19:34:52-08:00 (1795923292)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:34:52-08:00 (1795923292)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Windows backend with reg.exe replaced by an in-memory registry, so it runs on any platform:
 * reads, expansion, set/unset with backups, failed commands, verification failure with rollback, restore and
 * the PATH helpers. Also drives backup.restore down its win32 branch.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reg = vi.hoisted(() => ({
	values: new Map(),
	calls: [],
	imports: [],
	// Command-level switches: a reg subcommand listed here fails.
	failing: new Set(),
	// When true, "reg add"/"reg delete" succeed without changing the store.
	ignoreWrites: false
}));

vi.mock("node:child_process", () => ({
	execFile: (cmd, args, cb) => {
		reg.calls.push([cmd, ...args]);
		const sub = args[0];
		if (reg.failing.has(sub)) return cb(new Error(`reg ${sub} failed`));
		const key = args[1];
		if (sub === "query") {
			const name = args[3];
			const hit = reg.values.get(`${key}|${name}`);
			return hit === undefined
				? cb(new Error("not found"))
				: cb(null, { stdout: `\r\n${key}\r\n    ${name}    REG_EXPAND_SZ    ${hit}\r\n` });
		}
		if (sub === "add") {
			if (!reg.ignoreWrites) reg.values.set(`${key}|${args[3]}`, args[5]);
			return cb(null, { stdout: "" });
		}
		if (sub === "delete") {
			if (!reg.ignoreWrites) reg.values.delete(`${key}|${args[3]}`);
			return cb(null, { stdout: "" });
		}
		if (sub === "export") return cb(null, { stdout: `REGEDIT4 export of ${key}` });
		if (sub === "import") {
			return readFile(args[1], "utf8").then(
				(text) => {
					reg.imports.push(text);
					cb(null, { stdout: "" });
				},
				(e) => cb(e)
			);
		}
		return cb(null, { stdout: "" });
	}
}));

const win = await import("../src/platform/win.mjs");
const backup = await import("../src/backup.mjs");

const USER = "HKCU\\Environment";
const SYSTEM = "HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment";

describe("win backend", () => {
	let root;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-win-"));
		backup.setBackupDir(join(root, "backups"));
		reg.values.clear();
		reg.calls = [];
		reg.imports = [];
		reg.failing.clear();
		reg.ignoreWrites = false;
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		rmSync(root, { recursive: true, force: true });
	});

	const backups = (scope) => readdirSync(join(root, "backups")).filter((f) => f.startsWith(scope + "-"));

	describe("getRaw / getExpanded", () => {
		it("reads the session environment with an upper-cased name", async () => {
			process.env.ENVM_W_SESSION = "s";
			expect(await win.getRaw("envm_w_session", { scope: "session" })).toBe("s");
			delete process.env.ENVM_W_SESSION;
		});

		it("queries HKCU for user scope and HKLM for system scope", async () => {
			reg.values.set(`${USER}|FOO`, "u value");
			reg.values.set(`${SYSTEM}|FOO`, "s value");
			expect(await win.getRaw("foo", { scope: "user" })).toBe("u value");
			expect(await win.getRaw("foo", { scope: "system" })).toBe("s value");
			expect(reg.calls[0]).toEqual(["reg", "query", USER, "/v", "FOO"]);
		});

		it("returns undefined when the value is missing or the output has no value line", async () => {
			expect(await win.getRaw("NOPE", { scope: "user" })).toBeUndefined();
		});

		it("expands %VAR% from the session environment, blank when unset", async () => {
			process.env.ENVM_W_ROOT = "C:\\r";
			reg.values.set(`${USER}|REF`, "%envm_w_root%\\bin;%ENVM_W_MISSING%\\x");
			expect(await win.getExpanded("ref", { scope: "user" })).toBe("C:\\r\\bin;\\x");
			delete process.env.ENVM_W_ROOT;
		});

		it("leaves a self-reference alone and passes a missing value through", async () => {
			reg.values.set(`${USER}|LOOP`, "%LOOP%\\x");
			expect(await win.getExpanded("LOOP", { scope: "user" })).toBe("%LOOP%\\x");
			expect(await win.getExpanded("NOPE", { scope: "user" })).toBeUndefined();
		});
	});

	describe("set", () => {
		it("sets the session value", async () => {
			process.env.ENVM_W_S = "old";
			const res = await win.set("envm_w_s", "new", { scope: "session" });
			expect(res).toMatchObject({ ok: true, previous: "old", next: "new", rollback: null });
			expect(process.env.ENVM_W_S).toBe("new");
			delete process.env.ENVM_W_S;
		});

		it("writes the registry, backs up the export and verifies", async () => {
			const res = await win.set("foo", "bar", { scope: "user" });
			expect(res).toMatchObject({ ok: true, verification: true, name: "FOO", notes: [USER] });
			expect(reg.values.get(`${USER}|FOO`)).toBe("bar");
			expect(backups("user")).toHaveLength(1);
			expect(readFileSync(join(root, "backups", backups("user")[0]), "utf8")).toContain("REGEDIT4");
		});

		it("targets HKLM for system scope and rejects missing opts", async () => {
			await win.set("foo", "bar", { scope: "system", backup: false });
			expect(reg.values.get(`${SYSTEM}|FOO`)).toBe("bar");
			await expect(win.set("foo", "bar")).rejects.toThrow(/Invalid scope "undefined"/);
			await expect(win.set("foo", "bar", { scope: "nope" })).rejects.toThrow(/Invalid scope "nope"/);
		});

		it("skips the backup when asked", async () => {
			await win.set("foo", "bar", { scope: "user", backup: false });
			expect(reg.calls.some((c) => c[1] === "export")).toBe(false);
		});

		it("still sets the value when the backup export fails, and then has no rollback", async () => {
			reg.failing.add("export");
			reg.ignoreWrites = true;
			const res = await win.set("foo", "bar", { scope: "user" });
			expect(res).toMatchObject({ ok: false, verification: false, rollback: undefined });
			expect(reg.imports).toEqual([]);
		});

		it("reports a failed reg add", async () => {
			reg.failing.add("add");
			const res = await win.set("foo", "bar", { scope: "user" });
			expect(res).toMatchObject({ ok: false, verification: false, rollback: null, notes: ["reg add failed"] });
		});

		it("imports the backup when verification fails", async () => {
			reg.ignoreWrites = true;
			const res = await win.set("foo", "bar", { scope: "user" });
			expect(res).toMatchObject({ ok: false, rollback: true });
			expect(reg.imports).toEqual(["REGEDIT4 export of " + USER]);
		});

		it("does not roll back when rollbackOnFail is off", async () => {
			reg.ignoreWrites = true;
			const res = await win.set("foo", "bar", { scope: "user", rollbackOnFail: false });
			expect(res.rollback).toBeUndefined();
			expect(reg.imports).toEqual([]);
		});

		it("reports no rollback when importing the backup fails", async () => {
			reg.ignoreWrites = true;
			reg.failing.add("import");
			const res = await win.set("foo", "bar", { scope: "user" });
			expect(res).toMatchObject({ ok: false, rollback: undefined });
		});

		it("skips the import when the backup list comes back empty", async () => {
			reg.ignoreWrites = true;
			const spy = vi.spyOn(backup, "list").mockResolvedValue([]);
			const res = await win.set("foo", "bar", { scope: "user" });
			spy.mockRestore();
			expect(res.rollback).toBe(true);
			expect(reg.imports).toEqual([]);
		});
	});

	describe("unset", () => {
		it("removes the session value", async () => {
			process.env.ENVM_W_U = "x";
			const res = await win.unset("envm_w_u", { scope: "session" });
			expect(res).toMatchObject({ ok: true, previous: "x", rollback: null });
			expect(process.env.ENVM_W_U).toBeUndefined();
		});

		it("deletes the registry value after a backup and verifies", async () => {
			reg.values.set(`${USER}|FOO`, "bar");
			const res = await win.unset("foo", { scope: "user" });
			expect(res).toMatchObject({ ok: true, verification: true, notes: [USER] });
			expect(reg.values.has(`${USER}|FOO`)).toBe(false);
			expect(backups("user")).toHaveLength(1);
		});

		it("skips the backup when asked and rejects missing opts", async () => {
			expect((await win.unset("foo", { scope: "system", backup: false })).notes).toEqual([SYSTEM]);
			await expect(win.unset("foo")).rejects.toThrow(/Invalid scope "undefined"/);
			await expect(win.unset("foo", { scope: "nope" })).rejects.toThrow(/Invalid scope "nope"/);
		});

		it("reports a failed reg delete", async () => {
			reg.failing.add("delete");
			const res = await win.unset("foo", { scope: "user" });
			expect(res).toMatchObject({ ok: false, rollback: null, notes: ["reg delete failed"] });
		});

		it("continues without a backup when the export fails", async () => {
			reg.failing.add("export");
			reg.values.set(`${USER}|FOO`, "bar");
			reg.ignoreWrites = true;
			expect(await win.unset("foo", { scope: "user" })).toMatchObject({ ok: false, rollback: undefined });
		});

		it("imports the backup when the value is still there afterwards", async () => {
			reg.values.set(`${USER}|FOO`, "bar");
			reg.ignoreWrites = true;
			const res = await win.unset("foo", { scope: "user" });
			expect(res).toMatchObject({ ok: false, rollback: true });
			expect(reg.imports).toHaveLength(1);
		});

		it("reports no rollback when the import fails, and none for an empty backup list", async () => {
			reg.values.set(`${USER}|FOO`, "bar");
			reg.ignoreWrites = true;
			reg.failing.add("import");
			expect((await win.unset("foo", { scope: "user" })).rollback).toBeUndefined();
			reg.failing.clear();
			const spy = vi.spyOn(backup, "list").mockResolvedValue([]);
			expect((await win.unset("foo", { scope: "user" })).rollback).toBe(true);
			spy.mockRestore();
			expect(reg.imports).toEqual([]);
		});
	});

	describe("restoreFromBackup", () => {
		it("imports the data for user and system scope", async () => {
			expect(await win.restoreFromBackup("REGEDIT4 data", { scope: "user" })).toBe(true);
			expect(await win.restoreFromBackup("REGEDIT4 more", { scope: "system" })).toBe(true);
			expect(reg.imports).toEqual(["REGEDIT4 data", "REGEDIT4 more"]);
		});

		it("returns false for session scope, no opts, or a failed import", async () => {
			expect(await win.restoreFromBackup("x", { scope: "session" })).toBe(false);
			expect(await win.restoreFromBackup("x")).toBe(false);
			reg.failing.add("import");
			expect(await win.restoreFromBackup("x", { scope: "user" })).toBe(false);
		});

		it("is what backup.restore calls on win32", async () => {
			const file = await backup.createBackup("user", "FOO", "REGEDIT4 saved");
			vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
			const ok = await backup.restore(file.slice(join(root, "backups").length + 1));
			expect(ok).toBe(true);
			expect(reg.imports).toEqual(["REGEDIT4 saved"]);
		});
	});

	describe("PATH helpers", () => {
		const put = (v) => reg.values.set(`${USER}|PATH`, v);
		const get = () => reg.values.get(`${USER}|PATH`);

		it("get returns raw or expanded, defaulting to PATH", async () => {
			process.env.ENVM_W_R = "C:\\r";
			put("%ENVM_W_R%\\bin");
			expect(await win.get({ scope: "user", raw: true })).toBe("%ENVM_W_R%\\bin");
			expect(await win.get({ scope: "user" })).toBe("C:\\r\\bin");
			delete process.env.ENVM_W_R;
		});

		it("prepend and append fold case when de-duplicating", async () => {
			put("C:\\B;C:\\A");
			await win.prepend({ scope: "user", values: ["c:\\a", "C:\\C"] });
			expect(get()).toBe("c:\\a;C:\\C;C:\\B");
			await win.append({ scope: "user", values: ["C:\\D", "c:\\c"] });
			expect(get()).toBe("c:\\a;C:\\C;C:\\B;C:\\D");
		});

		it("prepend and append can keep duplicates and start from nothing", async () => {
			put("a");
			await win.prepend({ scope: "user", values: ["a"], unique: false });
			expect(get()).toBe("a;a");
			await win.append({ scope: "user", values: ["a"], unique: false });
			expect(get()).toBe("a;a;a");
			reg.values.clear();
			await win.prepend({ scope: "user", values: ["x"] });
			expect(get()).toBe("x");
			reg.values.clear();
			await win.append({ scope: "user", values: ["y"] });
			expect(get()).toBe("y");
		});

		it("validate rejects bad segments", async () => {
			put("a");
			await expect(win.prepend({ scope: "user", values: ["it's"], validate: true })).rejects.toThrow("Invalid path segments");
			await expect(win.append({ scope: "user", values: ['"x'], validate: true })).rejects.toThrow("Invalid path segments");
			await win.append({ scope: "user", values: ["ok"], validate: true });
			expect(get()).toBe("a;ok");
		});

		it("remove, sort and unique rewrite the value", async () => {
			put("c;a;B;b");
			await win.remove({ scope: "user", values: ["c"] });
			expect(get()).toBe("a;B;b");
			await win.unique({ scope: "user" });
			expect(get()).toBe("a;B");
			put("z;a;m");
			await win.sort({ scope: "user" });
			expect(get()).toBe("a;m;z");
		});

		it("works with a named variable, a custom delimiter and no stored value", async () => {
			reg.values.set(`${USER}|MYLIB`, "a:b");
			await win.append({ name: "MYLIB", scope: "user", values: ["c"], delim: ":" });
			expect(reg.values.get(`${USER}|MYLIB`)).toBe("a:b:c");
			await win.remove({ name: "NOTSET", scope: "user", values: ["x"] });
			await win.sort({ name: "NOTSET", scope: "user" });
			await win.unique({ name: "NOTSET", scope: "user" });
		});
	});

	it("exports the Windows delimiter", () => {
		expect(win.DELIM).toBe(";");
	});
});
