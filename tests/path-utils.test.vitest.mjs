/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /tests/path-utils.test.vitest.mjs
 *	@Date: 2026-11-28T19:33:23-08:00 (1795923204)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T19:33:23-08:00 (1795923204)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview PATH segment helpers: split, join, unique, validate and normalizeCase.
 */
import { describe, it, expect } from "vitest";
import { split, join, unique, validate, normalizeCase } from "../src/path-utils.mjs";

describe("path-utils", () => {
	it("split returns [] for empty or missing input and trims segments", () => {
		expect(split("")).toEqual([]);
		expect(split(undefined)).toEqual([]);
		expect(split(" /a : /b ")).toEqual(["/a", "/b"]);
		expect(split("a;b", ";")).toEqual(["a", "b"]);
	});

	it("join drops empty segments and honours the delimiter", () => {
		expect(join(["/a", "", "/b"])).toBe("/a:/b");
		expect(join(["a", "b"], ";")).toBe("a;b");
		expect(join([])).toBe("");
	});

	it("unique keeps the first occurrence and can fold case", () => {
		expect(unique(["a", "b", "a"])).toEqual(["a", "b"]);
		expect(unique(["a", "A"])).toEqual(["a", "A"]);
		expect(unique(["a", "A", "b"], true)).toEqual(["a", "b"]);
	});

	it("validate rejects empty segments, NUL and quotes", () => {
		expect(validate(["/a", "/b"])).toBe(true);
		expect(validate([])).toBe(true);
		expect(validate([""])).toBe(false);
		expect(validate(["a\0b"])).toBe(false);
		expect(validate(["it's"])).toBe(false);
		expect(validate(['say "hi"'])).toBe(false);
	});

	it("normalizeCase upper-cases every segment", () => {
		expect(normalizeCase(["a", "Bc"])).toEqual(["A", "BC"]);
	});
});
