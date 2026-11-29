/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/backup-purge-age.test.vitest.mjs
 *	@Date: 2026-11-28T19:40:34-08:00 (1795923634)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:40:34-08:00 (1795923634)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview backup.purge removes backups older than maxAgeDays. The timestamp in the file name was parsed
 * into an invalid date, so nothing was ever removed by age.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as backup from "../src/backup.mjs";

describe("backup.purge by age", () => {
	let root;
	let dir;
	beforeEach(() => {
		root = mkdtempSync(join(tmpdir(), "envm-purge-age-"));
		dir = join(root, "backups");
		mkdirSync(dir);
		backup.setBackupDir(dir);
	});
	afterEach(() => rmSync(root, { recursive: true, force: true }));

	const stamp = (date) => date.toISOString().replace(/[:.]/g, "-");
	const daysAgo = (n) => new Date(Date.now() - n * 24 * 60 * 60 * 1000);
	const touch = (scope, date) => {
		const name = `${scope}-FOO-${stamp(date)}.bak`;
		writeFileSync(join(dir, name), "x");
		return name;
	};

	it("deletes backups older than maxAgeDays and keeps newer ones", async () => {
		const old = touch("user", daysAgo(45));
		const recent = touch("user", daysAgo(2));
		const deleted = await backup.purge({ maxPerScope: 20, maxAgeDays: 30 });
		expect(deleted).toBe(1);
		expect(readdirSync(dir)).toEqual([recent]);
		expect(readdirSync(dir)).not.toContain(old);
	});

	it("defaults to 30 days", async () => {
		touch("system", daysAgo(31));
		const keep = touch("system", daysAgo(29));
		expect(await backup.purge()).toBe(1);
		expect(readdirSync(dir)).toEqual([keep]);
	});

	it("applies the age limit per file across scopes", async () => {
		touch("user", daysAgo(100));
		touch("system", daysAgo(100));
		const keep = touch("session", daysAgo(1));
		expect(await backup.purge({ maxAgeDays: 7 })).toBe(2);
		expect(readdirSync(dir)).toEqual([keep]);
	});

	it("still trims by count when everything is recent", async () => {
		for (let i = 1; i <= 4; i++) touch("user", daysAgo(i / 10));
		expect(await backup.purge({ maxPerScope: 2, maxAgeDays: 30 })).toBe(2);
	});
});
