/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: scripts/build.mjs
 *	@Date: 2026-11-28T11:00:00-08:00 (1795892400)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T11:00:00-08:00 (1795892400)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * @fileoverview Builds dist/ from src/: one minified file per source module, nothing bundled.
 *
 * esbuild minifies each `src/**\/*.mjs` file on its own (`bundle: false`) into dist/ at the same relative path, keeping
 * names for stack traces. The hand-written CommonJS entry (src/index.cjs) is copied verbatim. The `envm` bin is
 * dist/cli.mjs itself; it imports the library from ./index.mjs in the same folder, so it carries no copy of it, and it
 * keeps its shebang. envm has no runtime dependencies.
 */
import { copyFileSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("..", import.meta.url));
const src = path.join(root, "src");
const dist = path.join(root, "dist");

rmSync(dist, { recursive: true, force: true });

const entryPoints = readdirSync(src, { recursive: true })
	.map(String)
	.filter((file) => file.endsWith(".mjs"))
	.map((file) => path.join(src, file));

await build({
	entryPoints,
	outdir: dist,
	outbase: src,
	outExtension: { ".js": ".mjs" },
	bundle: false,
	format: "esm",
	platform: "node",
	// engines.node is >=14.14.0; the build must not emit syntax newer than that.
	target: "node14",
	minify: true,
	// Keep function and class names through minification (stack traces, `fn.name`).
	keepNames: true,
	sourcemap: true,
	logLevel: "warning"
});

copyFileSync(path.join(src, "index.cjs"), path.join(dist, "index.cjs"));
