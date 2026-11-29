/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/posix.test.vitest.mjs
 *	@Date: 2026-11-28T19:34:00-08:00 (1795923240)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:34:00-08:00 (1795923240)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview POSIX backend: user scope (~/.profile managed block) and system scope (the env file) against a
 * temp HOME and a temp system file, covering expansion, backups, verification failure with rollback, restore
 * and the PATH helpers.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { promises as fs, mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as posix from "../src/platform/posix.mjs";
import * as backup from "../src/backup.mjs";

describe("posix backend", () => {
	let root;
	let profile;
	let sysFile;
	let backupDir;
	const saved = {};
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-posix-"));
		for (const k of ["HOME", "USERPROFILE", "ENVM_SYSTEM_ENV_FILE"]) saved[k] = process.env[k];
		process.env.HOME = join(root, "home");
		process.env.USERPROFILE = process.env.HOME;
		mkdirSync(process.env.HOME);
		profile = join(process.env.HOME, ".profile");
		sysFile = join(root, "environment");
		process.env.ENVM_SYSTEM_ENV_FILE = sysFile;
		backupDir = join(root, "backups");
		backup.setBackupDir(backupDir);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of Object.keys(saved)) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
		rmSync(root, { recursive: true, force: true });
	});

	// Make the first write a no-op so the file keeps its old content and verification fails; later writes (the rollback) go through.
	const dropFirstWrite = () => {
		const real = fs.writeFile.bind(fs);
		let dropped = false;
		return vi.spyOn(fs, "writeFile").mockImplementation((...args) => {
			// Backups are written through the same fs.promises object; only the target file's first write is dropped.
			if (dropped || String(args[0]).startsWith(backupDir)) return real(...args);
			dropped = true;
			return Promise.resolve();
		});
	};

	describe("system file location", () => {
		it("defaults to /etc/environment", async () => {
			delete process.env.ENVM_SYSTEM_ENV_FILE;
			const read = vi.spyOn(fs, "readFile").mockRejectedValue(new Error("ENOENT"));
			expect(await posix.getRaw("X", { scope: "system" })).toBeUndefined();
			expect(read).toHaveBeenCalledWith("/etc/environment", "utf8");
		});
	});

	describe("getRaw", () => {
		it("reads the session environment", async () => {
			process.env.ENVM_T_SESSION = "s";
			expect(await posix.getRaw("ENVM_T_SESSION", { scope: "session" })).toBe("s");
			delete process.env.ENVM_T_SESSION;
		});

		it("rejects an unknown scope", async () => {
			await expect(posix.getRaw("X", { scope: "nope" })).rejects.toThrow(/Invalid scope "nope"\. Valid scopes: session, user, system/);
		});

		it("returns undefined when ~/.profile has no managed block", async () => {
			writeFileSync(profile, "export X=1\n");
			expect(await posix.getRaw("X", { scope: "user" })).toBeUndefined();
		});

		it("ignores non-export lines inside the block and unquoted values keep their text", async () => {
			writeFileSync(profile, "# envm-begin\n# comment\nexport A=plain\nexport B='quoted'\n# envm-end\n");
			expect(await posix.getRaw("A", { scope: "user" })).toBe("plain");
			expect(await posix.getRaw("B", { scope: "user" })).toBe("quoted");
			expect(await posix.getRaw("C", { scope: "user" })).toBeUndefined();
		});

		it("reads system values in plain, single- and double-quoted form and skips lines without a name", async () => {
			writeFileSync(sysFile, "# c\n=novalue\nA=1\r\nB='two words'\nC=\"three\"\nD='\nE=\n");
			expect(await posix.getRaw("A", { scope: "system" })).toBe("1");
			expect(await posix.getRaw("B", { scope: "system" })).toBe("two words");
			expect(await posix.getRaw("C", { scope: "system" })).toBe("three");
			expect(await posix.getRaw("D", { scope: "system" })).toBe("'");
			expect(await posix.getRaw("E", { scope: "system" })).toBe("");
			expect(await posix.getRaw("F", { scope: "system" })).toBeUndefined();
		});
	});

	describe("getExpanded", () => {
		it("expands $VAR and ${VAR} from the session environment, blank when unset", async () => {
			process.env.ENVM_T_HOME = "/h";
			writeFileSync(sysFile, "REF='$ENVM_T_HOME/bin:${ENVM_T_HOME}/sbin:$ENVM_T_MISSING/x'\n");
			expect(await posix.getExpanded("REF", { scope: "system" })).toBe("/h/bin:/h/sbin:/x");
			delete process.env.ENVM_T_HOME;
		});

		it("leaves a self-reference alone instead of looping", async () => {
			writeFileSync(sysFile, "LOOP='$LOOP/x'\n");
			expect(await posix.getExpanded("LOOP", { scope: "system" })).toBe("$LOOP/x");
		});

		it("returns the raw value when it is empty or missing", async () => {
			expect(await posix.getExpanded("NOPE", { scope: "system" })).toBeUndefined();
			writeFileSync(sysFile, "E=\n");
			expect(await posix.getExpanded("E", { scope: "system" })).toBe("");
		});
	});

	describe("set", () => {
		it("sets the session value and reports the previous one", async () => {
			process.env.ENVM_T_S = "old";
			const res = await posix.set("ENVM_T_S", "new", { scope: "session" });
			expect(res).toMatchObject({ ok: true, scope: "session", previous: "old", next: "new", rollback: null });
			expect(process.env.ENVM_T_S).toBe("new");
			delete process.env.ENVM_T_S;
		});

		it("rejects missing opts, since there is no scope", async () => {
			await expect(posix.set("ENVM_T_X", "v")).rejects.toThrow(/Invalid scope "undefined"/);
		});

		it("rejects an unknown scope", async () => {
			await expect(posix.set("X", "v", { scope: "nope" })).rejects.toThrow(/Invalid scope "nope"/);
		});

		it("creates a managed block in a missing ~/.profile and backs up the old (empty) content", async () => {
			const res = await posix.set("ENVM_A", "1", { scope: "user" });
			expect(res).toMatchObject({ ok: true, verification: true, notes: [profile] });
			expect(readFileSync(profile, "utf8")).toContain("# envm-begin\nexport ENVM_A='1'\n# envm-end");
			expect(readdirSync(backupDir).filter((f) => f.startsWith("user-ENVM_A-"))).toHaveLength(1);
		});

		it("appends the block after existing content and later edits it in place", async () => {
			writeFileSync(profile, "export KEEP=1\n");
			await posix.set("ENVM_A", "1", { scope: "user", backup: false });
			await posix.set("ENVM_B", "2", { scope: "user", backup: false });
			await posix.set("ENVM_A", "3", { scope: "user", backup: false });
			const text = readFileSync(profile, "utf8");
			expect(text).toContain("export KEEP=1");
			expect(text).toContain("export ENVM_A='3'");
			expect(text).toContain("export ENVM_B='2'");
			expect(text.match(/# envm-begin/g)).toHaveLength(1);
		});

		it("skips the backup when asked", async () => {
			await posix.set("ENVM_A", "1", { scope: "user", backup: false });
			expect(readdirSync(root)).not.toContain("backups");
		});

		it("rolls ~/.profile back when the value does not read back", async () => {
			writeFileSync(profile, "export KEEP=1\n");
			// A newline splits the export line, so what reads back differs from what was written.
			const res = await posix.set("ENVM_A", "line1\nline2", { scope: "user" });
			expect(res).toMatchObject({ ok: false, verification: false, rollback: true });
			expect(readFileSync(profile, "utf8")).toBe("export KEEP=1\n");
		});

		it("does not roll back when rollbackOnFail is off or there is no backup", async () => {
			writeFileSync(profile, "export KEEP=1\n");
			const a = await posix.set("ENVM_A", "x\ny", { scope: "user", rollbackOnFail: false });
			expect(a).toMatchObject({ ok: false, rollback: undefined });
			const b = await posix.set("ENVM_B", "x\ny", { scope: "user", backup: false });
			expect(b).toMatchObject({ ok: false, rollback: undefined });
		});

		it("sets a system value, adding then updating the line, with a backup", async () => {
			writeFileSync(sysFile, "PATH=/bin\n");
			const res = await posix.set("ENVM_SYS", "v", { scope: "system" });
			expect(res).toMatchObject({ ok: true, notes: [sysFile] });
			await posix.set("ENVM_SYS", "w", { scope: "system", backup: false });
			const text = readFileSync(sysFile, "utf8");
			expect(text).toContain("PATH=/bin");
			expect(text).toContain("ENVM_SYS='w'");
			expect(text.match(/ENVM_SYS=/g)).toHaveLength(1);
			expect(readdirSync(backupDir).filter((f) => f.startsWith("system-ENVM_SYS-"))).toHaveLength(1);
		});

		it("creates a missing system file", async () => {
			expect((await posix.set("ENVM_SYS", "v", { scope: "system", backup: false })).ok).toBe(true);
		});

		it("rolls the system file back when verification fails", async () => {
			writeFileSync(sysFile, "PATH=/bin");
			dropFirstWrite();
			const res = await posix.set("ENVM_SYS", "v", { scope: "system" });
			expect(res).toMatchObject({ ok: false, verification: false, rollback: true });
			expect(readFileSync(sysFile, "utf8")).toBe("PATH=/bin");
		});
	});

	describe("unset", () => {
		it("removes the session value", async () => {
			process.env.ENVM_T_U = "x";
			const res = await posix.unset("ENVM_T_U", { scope: "session" });
			expect(res).toMatchObject({ ok: true, previous: "x", next: undefined, rollback: null });
			expect(process.env.ENVM_T_U).toBeUndefined();
		});

		it("rejects missing opts and an unknown scope", async () => {
			await expect(posix.unset("X")).rejects.toThrow(/Invalid scope "undefined"/);
			await expect(posix.unset("X", { scope: "nope" })).rejects.toThrow(/Invalid scope "nope"/);
		});

		it("removes a user variable, backing up first, and creates the block when the profile had none", async () => {
			writeFileSync(profile, "export KEEP=1\n");
			const res = await posix.unset("ENVM_A", { scope: "user" });
			expect(res.ok).toBe(true);
			expect(readFileSync(profile, "utf8")).toContain("# envm-begin");
			expect(readdirSync(backupDir).filter((f) => f.startsWith("user-ENVM_A-"))).toHaveLength(1);
		});

		it("works on a missing profile", async () => {
			expect((await posix.unset("ENVM_A", { scope: "user", backup: false })).ok).toBe(true);
		});

		it("rolls ~/.profile back when the variable is still there afterwards", async () => {
			writeFileSync(profile, "# envm-begin\nexport ENVM_A='1'\n# envm-end\n");
			dropFirstWrite();
			const res = await posix.unset("ENVM_A", { scope: "user" });
			expect(res).toMatchObject({ ok: false, verification: false, rollback: true });
			expect(readFileSync(profile, "utf8")).toContain("export ENVM_A='1'");
		});

		it("removes a system variable and leaves the others", async () => {
			writeFileSync(sysFile, "A=1\nAB=2\n");
			const res = await posix.unset("A", { scope: "system" });
			expect(res.ok).toBe(true);
			expect(readFileSync(sysFile, "utf8")).toBe("AB=2\n");
			expect((await posix.unset("GONE", { scope: "system", backup: false })).ok).toBe(true);
		});

		it("works on a missing system file", async () => {
			expect((await posix.unset("A", { scope: "system", backup: false })).ok).toBe(true);
		});

		it("rolls the system file back when verification fails", async () => {
			writeFileSync(sysFile, "A=1\n");
			dropFirstWrite();
			const res = await posix.unset("A", { scope: "system" });
			expect(res).toMatchObject({ ok: false, rollback: true });
			expect(readFileSync(sysFile, "utf8")).toBe("A=1\n");
		});

		it("does not roll back without a backup", async () => {
			writeFileSync(sysFile, "A=1\n");
			dropFirstWrite();
			expect(await posix.unset("A", { scope: "system", backup: false })).toMatchObject({ ok: false, rollback: undefined });
		});
	});

	describe("restoreFromBackup", () => {
		it("writes data to the user profile or the system file", async () => {
			expect(await posix.restoreFromBackup("p", { scope: "user" })).toBe(true);
			expect(readFileSync(profile, "utf8")).toBe("p");
			expect(await posix.restoreFromBackup("s", { scope: "system" })).toBe(true);
			expect(readFileSync(sysFile, "utf8")).toBe("s");
		});

		it("returns false for session scope, a missing scope, or an unwritable target", async () => {
			expect(await posix.restoreFromBackup("x", { scope: "session" })).toBe(false);
			expect(await posix.restoreFromBackup("x")).toBe(false);
			process.env.ENVM_SYSTEM_ENV_FILE = join(root, "no-such-dir", "environment");
			expect(await posix.restoreFromBackup("x", { scope: "system" })).toBe(false);
		});
	});

	describe("PATH helpers (session scope)", () => {
		const N = "ENVM_T_PATH";
		beforeEach(() => {
			process.env[N] = "/b:/a:/b";
		});
		afterEach(() => {
			delete process.env[N];
		});

		it("get returns raw or expanded", async () => {
			process.env.ENVM_T_ROOT = "/r";
			process.env[N] = "$ENVM_T_ROOT/bin";
			expect(await posix.get({ name: N, scope: "session", raw: true })).toBe("$ENVM_T_ROOT/bin");
			expect(await posix.get({ name: N, scope: "session" })).toBe("/r/bin");
			delete process.env.ENVM_T_ROOT;
		});

		it("get defaults to the PATH variable", async () => {
			expect(await posix.get({ scope: "session", raw: true })).toBe(process.env.PATH);
		});

		it("prepend and append de-duplicate by default and can skip it", async () => {
			await posix.prepend({ name: N, scope: "session", values: ["/c", "/a"] });
			expect(process.env[N]).toBe("/c:/a:/b");
			await posix.append({ name: N, scope: "session", values: ["/d", "/c"] });
			expect(process.env[N]).toBe("/c:/a:/b:/d");
			await posix.prepend({ name: N, scope: "session", values: ["/c"], unique: false });
			expect(process.env[N]).toBe("/c:/c:/a:/b:/d");
			await posix.append({ name: N, scope: "session", values: ["/d"], unique: false });
			expect(process.env[N]).toBe("/c:/c:/a:/b:/d:/d");
		});

		it("prepend and append work on an unset variable", async () => {
			delete process.env[N];
			await posix.prepend({ name: N, scope: "session", values: ["/x"] });
			expect(process.env[N]).toBe("/x");
			delete process.env[N];
			await posix.append({ name: N, scope: "session", values: ["/y"] });
			expect(process.env[N]).toBe("/y");
		});

		it("validate rejects bad segments", async () => {
			await expect(posix.prepend({ name: N, scope: "session", values: ["it's"], validate: true })).rejects.toThrow("Invalid path segments");
			await expect(posix.append({ name: N, scope: "session", values: ['"x'], validate: true })).rejects.toThrow("Invalid path segments");
			await posix.append({ name: N, scope: "session", values: ["/ok"], validate: true });
			expect(process.env[N]).toContain("/ok");
		});

		it("remove, sort and unique rewrite the value", async () => {
			await posix.remove({ name: N, scope: "session", values: ["/a"] });
			expect(process.env[N]).toBe("/b:/b");
			await posix.unique({ name: N, scope: "session" });
			expect(process.env[N]).toBe("/b");
			process.env[N] = "/z:/a:/m";
			await posix.sort({ name: N, scope: "session" });
			expect(process.env[N]).toBe("/a:/m:/z");
		});

		it("honours a custom delimiter", async () => {
			process.env[N] = "a;b";
			await posix.append({ name: N, scope: "session", values: ["c"], delim: ";" });
			expect(process.env[N]).toBe("a;b;c");
		});

		it("works against the user profile", async () => {
			await posix.append({ name: "ENVM_UP", scope: "user", values: ["/one", "/two"] });
			expect(await posix.getRaw("ENVM_UP", { scope: "user" })).toBe("/one:/two");
			await posix.remove({ name: "ENVM_UP", scope: "user", values: ["/one"] });
			expect(await posix.getRaw("ENVM_UP", { scope: "user" })).toBe("/two");
		});
	});

	it("exports the POSIX delimiter", () => {
		expect(posix.DELIM).toBe(":");
	});
});
