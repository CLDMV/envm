/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/cli-args.test.vitest.mjs
 *	@Date: 2026-11-28T19:41:04-08:00 (1795923664)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:41:04-08:00 (1795923664)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview CLI argument parsing: flags are never taken as values, and a missing variable name is an error
 * with usage instead of a guess (`path append` used to edit a variable called "append").
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { main } from "../src/cli.mjs";

describe("cli argument parsing", () => {
	let out;
	let err;
	let exit;
	beforeEach(() => {
		out = vi.spyOn(console, "log").mockImplementation(() => {});
		err = vi.spyOn(console, "error").mockImplementation(() => {});
		exit = vi.spyOn(process, "exit").mockImplementation(() => undefined);
	});
	afterEach(() => {
		vi.restoreAllMocks();
		for (const k of ["ENVM_A_FOO", "ENVM_A_PATH", "append", "get", "prepend"]) delete process.env[k];
	});
	const errorText = () => err.mock.calls.flat().join("\n");

	describe("a flag is never a value", () => {
		it("set NAME --scope session does not store '--scope'", async () => {
			await main(["set", "ENVM_A_FOO", "--scope", "session"]);
			expect(process.env.ENVM_A_FOO).not.toBe("--scope");
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/value/i);
			expect(errorText()).toMatch(/usage/i);
		});

		it("set NAME VALUE --scope session still works", async () => {
			await main(["set", "ENVM_A_FOO", "bar", "--scope", "session"]);
			expect(process.env.ENVM_A_FOO).toBe("bar");
			expect(exit).not.toHaveBeenCalled();
		});

		it("a value flag followed by another flag does not swallow it", async () => {
			await main(["set", "--name", "ENVM_A_FOO", "--value", "--scope", "session"]);
			expect(process.env.ENVM_A_FOO).not.toBe("--scope");
			expect(exit).toHaveBeenCalledWith(1);
		});

		it("boolean flags do not take the next word as their value", async () => {
			process.env.ENVM_A_FOO = "$HOME";
			await main(["get", "--raw", "ENVM_A_FOO"]);
			expect(out).toHaveBeenCalledWith("$HOME");
		});

		it("--dry-run before the value leaves the value alone", async () => {
			await main(["set", "ENVM_A_FOO", "--dry-run", "bar"]);
			expect(process.env.ENVM_A_FOO).toBeUndefined();
			expect(JSON.parse(out.mock.calls[0][0])).toMatchObject({ dryRun: true, name: "ENVM_A_FOO", value: "bar" });
		});
	});

	describe("a missing name is an error with usage", () => {
		it("path <op> without a name does not touch any variable", async () => {
			const path = process.env.PATH;
			await main(["path", "append", "--values", "/q"]);
			expect(process.env.append).toBeUndefined();
			expect(process.env.PATH).toBe(path);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/--name/);
			expect(errorText()).toMatch(/usage/i);
		});

		it.each(["get", "prepend", "append", "remove", "sort", "unique"])("path %s without a name exits 1", async (op) => {
			await main(["path", op, "--values", "/q"]);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/--name/);
		});

		it.each(["get", "set", "unset"])("%s without a name exits 1", async (cmd) => {
			await main([cmd]);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/--name/);
		});

		it("a name given as a flag or positionally is accepted", async () => {
			process.env.ENVM_A_PATH = "/a";
			await main(["path", "append", "--name", "ENVM_A_PATH", "--values", "/b"]);
			expect(process.env.ENVM_A_PATH).toBe("/a:/b");
			await main(["path", "prepend", "ENVM_A_PATH", "--values", "/c"]);
			expect(process.env.ENVM_A_PATH).toBe("/c:/a:/b");
			expect(exit).not.toHaveBeenCalled();
		});

		it("path <op> with --name and no --values reports the missing values", async () => {
			await main(["path", "append", "--name", "ENVM_A_PATH"]);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/--values/);
		});

		it("backup restore without an id exits 1", async () => {
			await main(["backup", "restore"]);
			expect(exit).toHaveBeenCalledWith(1);
			expect(errorText()).toMatch(/usage/i);
		});
	});
});
