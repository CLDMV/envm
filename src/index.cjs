/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: src/index.cjs
 *	@Date: 2026-11-01T12:07:52-08:00 (1793563672)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T22:41:49-08:00 (1795934509)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview CommonJS entry point: a thin, synchronous wrapper around the ESM build. The ESM entry
 * has one export, `envManager`, so `require("@cldmv/envm")` returns the `envManager` object itself, with `.envManager` and `.default` pointing back at it.
 * Node.js versions without require(esm) fail early with a message that says to use `import()` instead.
 * scripts/build.mjs copies this file verbatim to dist/index.cjs, so it never passes through esbuild.
 */
"use strict";

if (!process.features?.require_module) {
	const error = new Error(
		`@cldmv/envm: require() needs Node.js ^20.19.0 or >=22.13.0 (this is ${process.version}). On older Node.js, load the package with import() instead.`
	);
	error.code = "ERR_REQUIRE_ESM";
	throw error;
}

// Same exports as `import`, in the usual CommonJS shape. When every export is one function or object
// (a default plus a named alias, or a single named export), require(x) is that value, so require(x)(...)
// works, and it carries .default and every exported name. Anything else is the module object
// ({ default, ...named }).
const esm = require("./index.mjs");
const keys = Object.keys(esm).filter((key) => key !== "__esModule");
const values = new Set(keys.map((key) => esm[key]));
let entry = esm;
if (values.size === 1) {
	const value = esm[keys[0]];
	if (value !== null && (typeof value === "function" || typeof value === "object")) {
		for (const key of new Set(["default", ...keys])) {
			if (!(key in value)) value[key] = value;
		}
		entry = value;
	}
}
module.exports = entry;
