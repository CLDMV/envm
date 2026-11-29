/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/scope.test.vitest.mjs
 *	@Date: 2026-11-28T19:43:52-08:00 (1795923832)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:43:52-08:00 (1795923832)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview An unknown or missing scope is refused, in the library and in the CLI, before anything is read or
 * written. Valid scopes are session, user and system.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const reg = vi.hoisted(() => ({ calls: [] }));
vi.mock("node:child_process", () => ({
	execFile: (cmd, args, cb) => {
		reg.calls.push([cmd, ...args]);
		cb(null, { stdout: "" });
	}
}));

const { envManager } = await import("../src/index.mjs");
const posix = await import("../src/platform/posix.mjs");
const win = await import("../src/platform/win.mjs");
const backup = await import("../src/backup.mjs");
const { main } = await import("../src/cli.mjs");

const INVALID = /Invalid scope "bogus"\. Valid scopes: session, user, system/;

describe("scope validation", () => {
	let root;
	const saved = {};
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-scope-"));
		for (const k of ["HOME", "USERPROFILE", "ENVM_SYSTEM_ENV_FILE"]) saved[k] = process.env[k];
		process.env.HOME = root;
		process.env.USERPROFILE = root;
		process.env.ENVM_SYSTEM_ENV_FILE = join(root, "environment");
		backup.setBackupDir(join(root, "backups"));
		reg.calls = [];
	});
	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of Object.keys(saved)) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
		delete process.env.ENVM_S_FOO;
		rmSync(root, { recursive: true, force: true });
	});

	describe.each([
		["posix", posix],
		["win", win]
	])("%s backend", (_label, adapter) => {
		it("getRaw, getExpanded, set and unset reject an unknown scope", async () => {
			await expect(adapter.getRaw("ENVM_S_FOO", { scope: "bogus" })).rejects.toThrow(INVALID);
			await expect(adapter.getExpanded("ENVM_S_FOO", { scope: "bogus" })).rejects.toThrow(INVALID);
			await expect(adapter.set("ENVM_S_FOO", "v", { scope: "bogus" })).rejects.toThrow(INVALID);
			await expect(adapter.unset("ENVM_S_FOO", { scope: "bogus" })).rejects.toThrow(INVALID);
		});

		it("a missing scope is refused too", async () => {
			await expect(adapter.set("ENVM_S_FOO", "v")).rejects.toThrow(/Invalid scope "undefined"/);
			await expect(adapter.unset("ENVM_S_FOO", {})).rejects.toThrow(/Invalid scope "undefined"/);
			await expect(adapter.getRaw("ENVM_S_FOO", {})).rejects.toThrow(/Invalid scope "undefined"/);
		});

		it("the PATH helpers reject an unknown scope", async () => {
			const o = { name: "ENVM_S_FOO", scope: "bogus", values: ["/a"] };
			await expect(adapter.get(o)).rejects.toThrow(INVALID);
			for (const op of ["prepend", "append", "remove", "sort", "unique"]) await expect(adapter[op](o)).rejects.toThrow(INVALID);
		});

		it("nothing is read or written for an unknown scope", async () => {
			await adapter.set("ENVM_S_FOO", "v", { scope: "bogus" }).catch(() => {});
			expect(process.env.ENVM_S_FOO).toBeUndefined();
			expect(existsSync(join(root, ".profile"))).toBe(false);
			expect(existsSync(join(root, "environment"))).toBe(false);
			expect(existsSync(join(root, "backups"))).toBe(false);
			expect(reg.calls).toEqual([]);
		});
	});

	it("envManager refuses an unknown scope", async () => {
		await expect(envManager.getRaw("X", { scope: "usre" })).rejects.toThrow(/Invalid scope "usre"/);
		await expect(envManager.set("X", "v", { scope: "usre" })).rejects.toThrow(/Valid scopes: session, user, system/);
		await expect(envManager.path.append({ name: "X", scope: "usre", values: ["/a"] })).rejects.toThrow(/Invalid scope "usre"/);
	});

	it("backup.list refuses an unknown scope", async () => {
		await expect(backup.list({ scope: "bogus" })).rejects.toThrow(INVALID);
	});

	it("valid scopes still work", async () => {
		for (const scope of ["session", "user", "system"]) {
			await expect(posix.getRaw("ENVM_S_FOO", { scope })).resolves.toBeUndefined();
		}
		await expect(backup.list({ scope: "user" })).resolves.toEqual([]);
	});

	describe("cli", () => {
		let err;
		let exit;
		beforeEach(() => {
			vi.spyOn(console, "log").mockImplementation(() => {});
			err = vi.spyOn(console, "error").mockImplementation(() => {});
			exit = vi.spyOn(process, "exit").mockImplementation(() => undefined);
		});
		const errorText = () => err.mock.calls.flat().join("\n");

		it.each([
			["get", ["get", "--name", "ENVM_S_FOO", "--scope", "bogus"]],
			["set", ["set", "ENVM_S_FOO", "v", "--scope", "bogus"]],
			["unset", ["unset", "ENVM_S_FOO", "--scope", "bogus"]],
			["path", ["path", "append", "--name", "ENVM_S_FOO", "--values", "/a", "--scope", "bogus"]],
			["backup list", ["backup", "list", "--scope", "bogus"]]
		])("%s with an unknown scope exits 1 and lists the valid scopes", async (_cmd, argv) => {
			await main(argv);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(INVALID);
			expect(process.env.ENVM_S_FOO).toBeUndefined();
		});

		it("--scope without a value is an error, not a silent session", async () => {
			await main(["set", "ENVM_S_FOO", "v", "--scope"]);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/--scope/);
			expect(process.env.ENVM_S_FOO).toBeUndefined();
		});

		it("the default and the three valid scopes are accepted", async () => {
			await main(["set", "ENVM_S_FOO", "v"]);
			expect(process.env.ENVM_S_FOO).toBe("v");
			for (const scope of ["session", "user", "system"]) await main(["get", "--name", "ENVM_S_FOO", "--scope", scope]);
			expect(exit).not.toHaveBeenCalled();
		});
	});
});
