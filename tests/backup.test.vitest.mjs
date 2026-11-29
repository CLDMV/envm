/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/backup.test.vitest.mjs
 *	@Date: 2026-11-28T19:33:24-08:00 (1795923204)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:33:24-08:00 (1795923204)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Backup directory handling, list/create/restore and purge, run against a temp backup dir.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, existsSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as backup from "../src/backup.mjs";

describe("backup", () => {
	let root;
	let dir;
	const saved = {};
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-backup-"));
		dir = join(root, "backups");
		for (const k of ["HOME", "USERPROFILE", "ENVM_SYSTEM_ENV_FILE", "INIT_CWD"]) saved[k] = process.env[k];
		process.env.HOME = join(root, "home");
		process.env.USERPROFILE = process.env.HOME;
		mkdirSync(process.env.HOME);
		process.env.ENVM_SYSTEM_ENV_FILE = join(root, "environment");
		backup.setBackupDir(dir);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		for (const k of Object.keys(saved)) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
		rmSync(root, { recursive: true, force: true });
	});

	describe("backup dir", () => {
		it("uses an absolute dir as given", () => {
			expect(backup.getBackupDir()).toBe(dir);
		});

		it("resolves a relative dir against INIT_CWD, falling back to cwd", () => {
			process.env.INIT_CWD = root;
			backup.setBackupDir("rel/dir");
			expect(backup.getBackupDir()).toBe(join(root, "rel/dir"));
			delete process.env.INIT_CWD;
			vi.spyOn(process, "cwd").mockReturnValue(root);
			backup.setBackupDir("other");
			expect(backup.getBackupDir()).toBe(join(root, "other"));
		});

		it("falls back to .backup/.envm-backups under INIT_CWD or cwd when no dir is given", () => {
			process.env.INIT_CWD = root;
			backup.setBackupDir();
			expect(backup.getBackupDir()).toBe(join(root, ".backup/.envm-backups"));
		});
	});

	describe("createBackup and list", () => {
		it("writes a scope-name-timestamp file and lists it by scope", async () => {
			const file = await backup.createBackup("user", "FOO", "old content");
			expect(file.startsWith(join(dir, "user-FOO-"))).toBe(true);
			expect(file.endsWith(".bak")).toBe(true);
			expect(readFileSync(file, "utf8")).toBe("old content");
			await backup.createBackup("system", "BAR", undefined);
			const users = await backup.list({ scope: "user" });
			expect(users).toHaveLength(1);
			expect(users[0].startsWith("user-FOO-")).toBe(true);
			const system = await backup.list({ scope: "system" });
			expect(system).toHaveLength(1);
			expect(readFileSync(join(dir, system[0]), "utf8")).toBe("");
		});

		it("lists nothing when the backup dir does not exist", async () => {
			expect(await backup.list({ scope: "user" })).toEqual([]);
		});
	});

	describe("restore", () => {
		it("returns false for a backup that does not exist", async () => {
			expect(await backup.restore("user-FOO-1.bak")).toBe(false);
		});

		it("returns false when the file name does not follow scope-name-timestamp.bak", async () => {
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, "garbage.txt"), "x");
			expect(await backup.restore("garbage.txt")).toBe(false);
			writeFileSync(join(dir, "other-FOO-1.bak"), "x");
			expect(await backup.restore("other-FOO-1.bak")).toBe(false);
		});

		it("writes a user backup back to ~/.profile", async () => {
			const file = await backup.createBackup("user", "FOO", "export OLD=1\n");
			const id = file.slice(dir.length + 1);
			expect(await backup.restore(id)).toBe(true);
			expect(readFileSync(join(process.env.HOME, ".profile"), "utf8")).toBe("export OLD=1\n");
		});

		it("writes a system backup back to the system file", async () => {
			const file = await backup.createBackup("system", "FOO", "A=1\n");
			expect(await backup.restore(file.slice(dir.length + 1))).toBe(true);
			expect(readFileSync(process.env.ENVM_SYSTEM_ENV_FILE, "utf8")).toBe("A=1\n");
		});

		it("returns false for a session backup, which has nothing to restore into", async () => {
			const file = await backup.createBackup("session", "FOO", "x");
			expect(await backup.restore(file.slice(dir.length + 1))).toBe(false);
		});

		it("returns false when the platform cannot write the target", async () => {
			const file = await backup.createBackup("user", "FOO", "x");
			process.env.HOME = join(root, "missing-home");
			expect(await backup.restore(file.slice(dir.length + 1))).toBe(false);
		});
	});

	describe("purge", () => {
		const names = (scope) =>
			readdirSync(dir)
				.filter((f) => f.startsWith(scope + "-"))
				.sort();
		const stamp = (n) => `2026-01-01T00-00-${String(n).padStart(2, "0")}-000Z`;

		it("returns 0 when the dir does not exist", async () => {
			expect(await backup.purge()).toBe(0);
		});

		it("keeps the newest maxPerScope files per scope and deletes the rest", async () => {
			mkdirSync(dir, { recursive: true });
			for (let i = 0; i < 5; i++) writeFileSync(join(dir, `user-FOO-${stamp(i)}.bak`), "u");
			for (let i = 0; i < 2; i++) writeFileSync(join(dir, `system-FOO-${stamp(i)}.bak`), "s");
			const deleted = await backup.purge({ maxPerScope: 2, maxAgeDays: 100000 });
			expect(deleted).toBe(3);
			expect(names("user")).toEqual([`user-FOO-${stamp(3)}.bak`, `user-FOO-${stamp(4)}.bak`]);
			expect(names("system")).toHaveLength(2);
		});

		it("uses the defaults of 20 per scope", async () => {
			mkdirSync(dir, { recursive: true });
			const now = new Date().toISOString().replace(/[:.]/g, "-");
			for (let i = 0; i < 22; i++) writeFileSync(join(dir, `user-FOO-${now.slice(0, 17)}${String(i).padStart(2, "0")}-000Z.bak`), "u");
			expect(await backup.purge()).toBe(2);
			expect(names("user")).toHaveLength(20);
		});

		it("leaves a file it cannot delete and keeps going", async () => {
			mkdirSync(dir, { recursive: true });
			// A directory in place of a file: readdir lists it, unlink refuses it.
			mkdirSync(join(dir, `user-FOO-${stamp(0)}.bak`));
			writeFileSync(join(dir, `user-FOO-${stamp(1)}.bak`), "u");
			const deleted = await backup.purge({ maxPerScope: 0, maxAgeDays: 100000 });
			expect(deleted).toBe(1);
			expect(existsSync(join(dir, `user-FOO-${stamp(0)}.bak`))).toBe(true);
		});
	});
});
