/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/cli.test.vitest.mjs
 *	@Date: 2026-11-28T19:35:30-08:00 (1795923330)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:35:30-08:00 (1795923330)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The envm CLI: every command through main(), plus the entry-point block (exit-time purge and
 * signal handlers) by loading the file as the process entry.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../src/cli.mjs";
import { envManager } from "../src/index.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = resolve(here, "../src/cli.mjs");
const pkg = JSON.parse(readFileSync(resolve(here, "../package.json"), "utf8"));

describe("cli", () => {
	let root;
	let out;
	let err;
	let exit;
	const saved = {};
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-cli-"));
		for (const k of ["HOME", "USERPROFILE", "ENVM_SYSTEM_ENV_FILE", "INIT_CWD"]) saved[k] = process.env[k];
		process.env.HOME = join(root, "home");
		process.env.USERPROFILE = process.env.HOME;
		mkdirSync(process.env.HOME);
		process.env.ENVM_SYSTEM_ENV_FILE = join(root, "environment");
		envManager.backup.setBackupDir(join(root, "backups"));
		out = vi.spyOn(console, "log").mockImplementation(() => {});
		err = vi.spyOn(console, "error").mockImplementation(() => {});
		exit = vi.spyOn(process, "exit").mockImplementation(() => undefined);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of Object.keys(saved)) {
			if (saved[k] === undefined) delete process.env[k];
			else process.env[k] = saved[k];
		}
		delete process.env.ENVM_C_A;
		delete process.env.ENVM_C_P;
		rmSync(root, { recursive: true, force: true });
	});
	const printed = () => out.mock.calls.map((c) => c[0]);

	it("prints the package version for version, --version and -v", async () => {
		for (const flag of ["version", "--version", "-v"]) await main([flag]);
		expect(printed()).toEqual([pkg.version, pkg.version, pkg.version]);
	});

	it("prints usage for no command or an unknown one", async () => {
		await main([]);
		await main(["bogus"]);
		expect(printed()).toEqual([
			"Usage: envm get|set|unset|path|backup|version [options]",
			"Usage: envm get|set|unset|path|backup|version [options]"
		]);
	});

	it("get prints a string value, expanded by default and raw with --raw", async () => {
		process.env.ENVM_C_A = "$HOME/x";
		await main(["get", "ENVM_C_A"]);
		await main(["get", "ENVM_C_A", "--raw"]);
		expect(printed()).toEqual([`${process.env.HOME}/x`, "$HOME/x"]);
	});

	it("get prints an empty line for a missing variable and takes --name and --scope", async () => {
		await main(["get", "ENVM_C_NOPE"]);
		await main(["get", "--name", "ENVM_C_NOPE", "--scope", "user"]);
		expect(printed()).toEqual(["", ""]);
	});

	it("set and unset change the session environment and print the result as JSON", async () => {
		await main(["set", "ENVM_C_A", "v1"]);
		expect(process.env.ENVM_C_A).toBe("v1");
		expect(JSON.parse(printed()[0])).toMatchObject({ ok: true, scope: "session", name: "ENVM_C_A", next: "v1" });
		await main(["unset", "ENVM_C_A"]);
		expect(process.env.ENVM_C_A).toBeUndefined();
		expect(JSON.parse(printed()[1])).toMatchObject({ ok: true, previous: "v1" });
	});

	it("set --name/--value reads the flags", async () => {
		await main(["set", "--name", "ENVM_C_A", "--value", "flagged"]);
		expect(process.env.ENVM_C_A).toBe("flagged");
	});

	it("--dry-run reports what would happen without touching anything", async () => {
		await main(["set", "ENVM_C_A", "v", "--dry-run"]);
		await main(["unset", "ENVM_C_A", "--dry-run"]);
		expect(process.env.ENVM_C_A).toBeUndefined();
		expect(JSON.parse(printed()[0])).toEqual({ ok: true, dryRun: true, name: "ENVM_C_A", value: "v", scope: "session" });
		expect(JSON.parse(printed()[1])).toEqual({ ok: true, dryRun: true, name: "ENVM_C_A", scope: "session" });
	});

	it("set and unset in user scope write ~/.profile, with backups unless --backup false", async () => {
		await main(["set", "ENVM_C_A", "v", "--scope", "user"]);
		expect(readFileSync(join(process.env.HOME, ".profile"), "utf8")).toContain("export ENVM_C_A='v'");
		expect(readdirSync(join(root, "backups"))).toHaveLength(1);
		await main(["unset", "ENVM_C_A", "--scope", "user", "--backup", "false", "--verify", "false"]);
		expect(readFileSync(join(process.env.HOME, ".profile"), "utf8")).not.toContain("ENVM_C_A");
		expect(readdirSync(join(root, "backups"))).toHaveLength(1);
	});

	it("path get prints the value, raw or expanded", async () => {
		process.env.ENVM_C_P = "$HOME/bin";
		await main(["path", "get", "--name", "ENVM_C_P"]);
		await main(["path", "get", "--name", "ENVM_C_P", "--raw"]);
		expect(printed()).toEqual([`${process.env.HOME}/bin`, "$HOME/bin"]);
	});

	it("path prepend/append/remove/sort/unique use --values split on the platform delimiter", async () => {
		const d = envManager.delim;
		process.env.ENVM_C_P = ["/m", "/a"].join(d);
		await main(["path", "prepend", "--name", "ENVM_C_P", "--values", ["/z", "/m"].join(d)]);
		// The CLI only de-duplicates with --unique.
		expect(process.env.ENVM_C_P).toBe(["/z", "/m", "/m", "/a"].join(d));
		await main(["path", "append", "--name", "ENVM_C_P", "--values", "/q", "--unique", "--validate"]);
		expect(process.env.ENVM_C_P).toBe(["/z", "/m", "/a", "/q"].join(d));
		await main(["path", "remove", "--name", "ENVM_C_P", "--values", "/m"]);
		expect(process.env.ENVM_C_P).toBe(["/z", "/a", "/q"].join(d));
		await main(["path", "sort", "--name", "ENVM_C_P"]);
		expect(process.env.ENVM_C_P).toBe(["/a", "/q", "/z"].join(d));
		await main(["path", "unique", "--name", "ENVM_C_P"]);
		expect(JSON.parse(printed().at(-1))).toMatchObject({ ok: true });
	});

	it("path with an unknown op reports the error and exits 1", async () => {
		await main(["path", "frobnicate"]);
		expect(err).toHaveBeenCalledWith("Error:", "Unknown path op");
		expect(exit).toHaveBeenCalledWith(1);
	});

	it("backup list prints the backups for a scope, as JSON", async () => {
		await envManager.backup.list({ scope: "user" });
		await main(["set", "ENVM_C_A", "v", "--scope", "user"]);
		out.mockClear();
		await main(["backup", "list", "--scope", "user"]);
		const listed = JSON.parse(printed()[0]);
		expect(listed).toHaveLength(1);
		expect(listed[0]).toMatch(/^user-ENVM_C_A-.*\.bak$/);
	});

	it("backup restore puts a backup back and prints the outcome", async () => {
		writeFileSync(join(process.env.HOME, ".profile"), "export ORIGINAL=1\n");
		await main(["set", "ENVM_C_A", "v", "--scope", "user"]);
		const [id] = await envManager.backup.list({ scope: "user" });
		await main(["backup", "restore", id]);
		expect(readFileSync(join(process.env.HOME, ".profile"), "utf8")).toBe("export ORIGINAL=1\n");
		expect(printed().at(-1)).toBe(JSON.stringify(true, null, 2));
	});

	it("backup with an unknown op reports the error and exits 1", async () => {
		await main(["backup", "frobnicate"]);
		expect(err).toHaveBeenCalledWith("Error:", "Unknown backup op");
		expect(exit).toHaveBeenCalledWith(1);
	});

	it("reports an error thrown by a command and exits 1", async () => {
		vi.spyOn(envManager, "getExpanded").mockRejectedValue(new Error("boom"));
		await main(["get", "X"]);
		expect(err).toHaveBeenCalledWith("Error:", "boom");
		expect(exit).toHaveBeenCalledWith(1);
	});

	it("main defaults to process.argv", async () => {
		const argv = process.argv;
		process.argv = ["node", "envm", "version"];
		try {
			await main();
		} finally {
			process.argv = argv;
		}
		expect(printed()).toEqual([pkg.version]);
	});

	describe("as the process entry", () => {
		const load = async (argv1) => {
			const argv = process.argv;
			const handlers = {};
			vi.spyOn(process, "on").mockImplementation((ev, fn) => {
				handlers[ev] = fn;
				return process;
			});
			vi.spyOn(process, "cwd").mockReturnValue(root);
			process.argv = ["node", argv1, "version"];
			vi.resetModules();
			try {
				await import("../src/cli.mjs");
			} finally {
				process.argv = argv;
			}
			return handlers;
		};

		it("runs main and registers the exit-time purge and signal handlers", async () => {
			const handlers = await load(cliPath);
			await vi.waitFor(() => expect(printed()).toEqual([pkg.version]));
			expect(Object.keys(handlers).sort()).toEqual(["SIGINT", "SIGTERM", "exit"]);
			handlers.exit();
			handlers.SIGINT();
			await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(130));
			handlers.SIGTERM();
			await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(143));
		});

		it("does nothing when the file is not the entry point", async () => {
			const handlers = await load(resolve(here, "other.mjs"));
			expect(handlers).toEqual({});
			expect(printed()).toEqual([]);
		});

		it("does nothing when there is no entry script", async () => {
			const handlers = await load("");
			expect(handlers).toEqual({});
		});
	});
});
