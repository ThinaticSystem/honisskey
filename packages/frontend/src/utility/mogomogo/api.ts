/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';

export type MogomogoClientConfig = Misskey.entities.MogomogoConfigResponse;

/** APIエラーのコード */
export function apiErrorCode(err: unknown): string | null {
	if (typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string') return err.code;
	return null;
}
