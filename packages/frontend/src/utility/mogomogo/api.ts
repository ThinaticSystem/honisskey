/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { i18n } from '@/i18n.js';

export type MogomogoClientConfig = Misskey.entities.MogomogoConfigResponse;

/** APIエラーのコード */
export function apiErrorCode(err: unknown): string | null {
	if (typeof err === 'object' && err != null && 'code' in err && typeof err.code === 'string') return err.code;
	return null;
}

/**
 * エラーを画面に出す文にする。
 * API のエラーは Error ではなく { code, message, id } のオブジェクトで届くので、そのまま文字列にすると [object Object] になる
 */
export function errorText(err: unknown): string {
	if (typeof err === 'object' && err != null && 'name' in err && typeof err.name === 'string') {
		// マイクを使えないとき（getUserMedia のエラー）
		switch (err.name) {
			case 'NotAllowedError': case 'SecurityError': return i18n.ts._mogomogo.errorMicNotAllowed;
			case 'NotFoundError': case 'OverconstrainedError': return i18n.ts._mogomogo.errorMicNotFound;
			case 'NotReadableError': case 'AbortError': return i18n.ts._mogomogo.errorMicNotReadable;
		}
	}
	switch (apiErrorCode(err)) {
		case 'NOT_MOGOMOGOING': return i18n.ts._mogomogo.errorNotMogomogoing;
		case 'MOGOMOGO_DISABLED': return i18n.ts._mogomogo.disabled;
		case 'RATE_LIMIT_EXCEEDED': return i18n.ts.cannotPerformTemporaryDescription;
		case 'INTERNAL_ERROR': return i18n.ts.internalServerErrorDescription;
	}
	if (err instanceof Error) return err.message;
	if (typeof err === 'object' && err != null && 'message' in err && typeof err.message === 'string') {
		// Misskey のほかの API エラーの出し方に合わせる
		return 'id' in err && typeof err.id === 'string' ? `${err.message}\n${err.id}` : err.message;
	}
	return String(err);
}
