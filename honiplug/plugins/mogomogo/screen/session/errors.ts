/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { refusalKind, refuse } from 'msie';
import { isMediaInputError, isWebRtcError } from 'mogomogo/client';
import type { MediaInputErrorReason, WebRtcErrorReason } from 'mogomogo/client';
import type { Host } from 'honiplug-kit';

type Translate = Host['t'];
type ApiError = { code: string; message: string; id: string };

/** API のエラーコードから、画面に出す文へ */
const API_ERRORS: Record<string, string> = {
	NOT_MOGOMOGOING: '_errors.notMogomogoing',
	MOGOMOGO_UNAVAILABLE: '_errors.callServerUnavailable',
	MOGOMOGO_REPLACED: 'endedReplaced',
	MOGOMOGO_DISABLED: 'disabled',
	MOGOMOGO_NOT_ALLOWED: '_errors.notAllowed',
	MOGOMOGO_LISTEN_NOT_ALLOWED: '_errors.listenNotAllowed',
	RATE_LIMIT_EXCEEDED: 'cannotPerformTemporaryDescription',
	HONIPLUG_BUSY: 'busy',
};

const MEDIA_INPUT_ERRORS: Record<MediaInputErrorReason, string> = {
	notAllowed: '_errors.micNotAllowed',
	notFound: '_errors.micNotFound',
	notReadable: '_errors.micNotReadable',
	notSupported: '_errors.micNotSupported',
	processingFailed: '_errors.audioProcessingFailed',
	unknown: '_errors.micUnknown',
};

const WEB_RTC_ERRORS: Record<WebRtcErrorReason, string> = {
	connectionTimedOut: '_errors.callServerConnectionTimedOut',
	connectionFailed: '_errors.connectionFailed',
	connectionClosed: '_errors.connectionFailed',
	trackNotReceived: '_errors.trackNotReceived',
	tracksNotOffered: '_errors.negotiationFailed',
	negotiationFailed: '_errors.negotiationFailed',
};

/** 混んでいて断られた操作を、やり直せるようになるまでの秒数 */
const BUSY_RETRY_AFTER_SEC = 2;

/** 通話のライブラリは、元のエラーを cause に包んで投げる */
function causesOf(error: unknown): unknown[] {
	const causes: unknown[] = [];
	for (let current = error; current != null && !causes.includes(current); current = current instanceof Error ? current.cause : null) causes.push(current);
	return causes;
}

/** 通話のライブラリのエラーも code を持つが、id は API のエラーにしかない */
function isApiError(error: unknown): error is ApiError {
	return typeof error === 'object' && error != null && 'code' in error && 'id' in error;
}

export const apiErrorCode = (error: unknown): string | null => causesOf(error).find(isApiError)?.code ?? null;

export function errorText(t: Translate, error: unknown): string {
	const code = apiErrorCode(error);
	if (code != null) return t(API_ERRORS[code] ?? 'internalServerErrorDescription');

	const media = causesOf(error).find(isMediaInputError);
	if (media?.reason === 'unknown' && media.cause instanceof Error) return `${t(MEDIA_INPUT_ERRORS.unknown)}\n${media.cause.name}`;
	if (media != null) return t(MEDIA_INPUT_ERRORS[media.reason]);

	const webRtc = causesOf(error).find(isWebRtcError);
	if (webRtc != null) return t(WEB_RTC_ERRORS[webRtc.reason]);

	// 残りは、サーバーに届かなかった失敗
	return t('_errors.network');
}

/** 操作の失敗として投げる値。混んでいて何もせずに断られた時だけ、やり直せる断りにする */
export function toRefusal(t: Translate, error: unknown, title?: string): Error {
	const text = errorText(t, error);
	const message = title == null ? text : `${title}\n${text}`;
	return apiErrorCode(error) === 'HONIPLUG_BUSY'
		? refuse(refusalKind.rateLimited, { message, retryAfter: BUSY_RETRY_AFTER_SEC })
		: new Error(message);
}

//#region 開発者ツールに出す記録

/** 接続の合言葉やトークンの値。前の部分だけを残して伏せる */
const SECRETS = /(ice-(?:ufrag|pwd):|a=crypto:|Bearer\s+|[?&]i=|"i"\s*:\s*"|(?:token|credential|password|secret|api_?key)["']?\s*[:=]\s*["']?(?!Bearer))[^\s"',;&}\]]+/gi;

/** 元のエラーを、cause までたどって文にする。API の info や要求の中身は写さない */
function describe(error: unknown): string {
	return causesOf(error).map(cause => {
		if (isApiError(cause)) return `${cause.code}: ${cause.message} (${cause.id})`;
		return cause instanceof Error ? cause.stack ?? `${cause.name}: ${cause.message}` : String(cause);
	}).join('\nCaused by: ').replace(SECRETS, '$1***');
}

export function logError(action: string, error: unknown): void {
	console.error(`[mogomogo] Failed to ${action}\n${describe(error)}`);
}

/** 失敗したが、続けられるもの */
export function logWarning(message: string, error?: unknown): void {
	console.warn(error === undefined ? `[mogomogo] ${message}` : `[mogomogo] ${message}\n${describe(error)}`);
}

//#endregion
