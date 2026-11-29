/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/index.test.vitest.mjs
 *	@Date: 2026-11-28T19:35:06-08:00 (1795923306)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:35:06-08:00 (1795923306)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview The envManager facade: platform selection, PATH helper delimiter defaults and the backup passthrough.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { envManager } from "../src/index.mjs";

describe("envManager facade", () => {
	const N = "ENVM_I_PATH";
	afterEach(() => {
		delete process.env[N];
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
		vi.resetModules();
	});

	it("exposes the posix adapter and ':' on Linux/macOS", () => {
		if (process.platform === "win32") return;
		expect(envManager.platform).toBe("posix");
		expect(envManager.delim).toBe(":");
	});

	it("picks the Windows adapter and ';' on win32", async () => {
		vi.resetModules();
		vi.stubGlobal("process", Object.create(process, { platform: { value: "win32" } }));
		const mod = await import("../src/index.mjs");
		expect(mod.envManager.platform).toBe("win");
		expect(mod.envManager.delim).toBe(";");
		expect(mod.envManager._adapter.DELIM).toBe(";");
	});

	it("path helpers default the delimiter and forward everything else", async () => {
		process.env[N] = "/b:/a";
		await envManager.path.prepend({ name: N, scope: "session", values: ["/c"] });
		await envManager.path.append({ name: N, scope: "session", values: ["/d"] });
		expect(await envManager.path.get({ name: N, scope: "session", raw: true })).toBe("/c:/b:/a:/d");
		await envManager.path.remove({ name: N, scope: "session", values: ["/b"] });
		await envManager.path.sort({ name: N, scope: "session" });
		expect(process.env[N]).toBe("/a:/c:/d");
		process.env[N] = "/x:/x";
		await envManager.path.unique({ name: N, scope: "session" });
		expect(process.env[N]).toBe("/x");
	});

	it("path helpers accept being called with no options object", async () => {
		const spy = vi.spyOn(envManager._adapter, "get").mockResolvedValue("ok");
		await envManager.path.get();
		expect(spy).toHaveBeenCalledWith({ delim: envManager.delim });
	});

	it("an explicit delimiter wins over the platform default", async () => {
		process.env[N] = "a;b";
		await envManager.path.append({ name: N, scope: "session", values: ["c"], delim: ";" });
		expect(process.env[N]).toBe("a;b;c");
		await envManager.path.prepend({ name: N, scope: "session", values: ["z"], delim: ";" });
		await envManager.path.remove({ name: N, scope: "session", values: ["a"], delim: ";" });
		await envManager.path.sort({ name: N, scope: "session", delim: ";" });
		await envManager.path.unique({ name: N, scope: "session", delim: ";" });
		expect(process.env[N]).toBe("b;c;z");
	});

	it("forwards the backup functions", async () => {
		const dir = mkdtempSync(join(tmpdir(), "envm-index-"));
		try {
			envManager.backup.setBackupDir(dir);
			expect(envManager.backup.getBackupDir()).toBe(dir);
			expect(await envManager.backup.list({ scope: "user" })).toEqual([]);
			expect(await envManager.backup.purge()).toBe(0);
			expect(await envManager.backup.restore("user-X-1.bak")).toBe(false);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
