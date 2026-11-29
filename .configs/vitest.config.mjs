/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: /.configs/vitest.config.mjs
 *	@Date: 2026-08-02T20:57:49-07:00 (1785729469)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-07T22:13:15-08:00 (1794118395)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

import { defineConfig, mergeConfig } from "vitest/config";
import { devCondition } from "@cldmv/configs/vitest.config.mjs";
import { fileURLToPath } from "node:url";
import path from "node:path";

// Anchor the project root to the package directory so include/exclude work no
// matter what cwd vitest is invoked from.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// `--mode=dist` (npm run test:dist) leaves the -dev condition off, so tests that import "@cldmv/envm" by name run
// against the build in dist/ instead of src/.
export default defineConfig(({ mode }) =>
	mergeConfig(
		mode === "dist" ? {} : devCondition({ root }),
		defineConfig({
			root,
			test: {
				include: ["tests/**/*.test.vitest.mjs"],
				exclude: ["node_modules"],
				environment: "node",
				testTimeout: 30000,
				// "dot" keeps CI logs to one character per test file instead of a full
				// "RUN vX.Y.Z" + per-file pass/fail block for every file — vitest's
				// non-interactive fallback (no TTY to redraw) otherwise reprints that
				// whole block per file on top of the final aggregate summary. The final
				// "Test Files X passed" / "Tests Y passed" summary is unaffected.
				reporters: ["dot"],
				coverage: {
					provider: "v8",
					include: ["src/**"],
					exclude: ["**/*.json", "tests/**"],
					reporter: ["text", "html", "json-summary", "json"],
					// The CLDMV bar (the suite reaches ~98% lines and ~95% branches). The runner executes every test file in its
					// own vitest process (--reporter=blob) and merges the blobs afterwards; a single file never covers all of
					// src/, so the threshold applies to the merged report and to plain `vitest --coverage` runs only.
					thresholds: process.argv.includes("--reporter=blob") ? undefined : { lines: 90, statements: 90, functions: 90, branches: 90 }
				}
			}
		})
	)
);
