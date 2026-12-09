/**
 *
 *	@Project: @cldmv/envm
 *	@Filename: types/src/scope.d.mts
 *	@Date: 2026-11-28T19:44:03-08:00 (1795923843)
 *	@Author: Nate Corcoran <CLDMV>
 *	@Email: <Shinrai@users.noreply.github.com>
 *	-----
 *	@Last modified by: Nate Corcoran <CLDMV> (Shinrai@users.noreply.github.com)
 *	@Last modified time: 2026-11-28T22:41:50-08:00 (1795934510)
 *	-----
 *	@Copyright: Copyright (c) 2013-2026 Catalyzed Motivation Inc. All rights reserved.
 *
 */

/**
 * The scopes a variable can live in.
 * @module scope
 */
export const SCOPES: string[];
/**
 * Throws unless `scope` is one of the valid scopes, so nothing is read or written for a typo.
 * @param {unknown} scope
 * @returns {void}
 */
export function assertScope(scope: unknown): void;
