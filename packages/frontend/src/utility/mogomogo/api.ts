/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Misskey from 'misskey-js';
import { isMediaInputError, isTransportError, isWebRtcError } from 'mogomogo/client';
import type { MediaInputErrorReason, WebRtcErrorReason } from 'mogomogo/client';
import { i18n } from '@/i18n.js';

export type MogomogoClientConfig = Misskey.entities.MogomogoConfigResponse;

/** API のエラー（Error ではなく { code, message, id } のオブジェクトで届く）のコード */
export function apiErrorCode(err: unknown): string | null {
	const apiError = findApiError(err);
	return apiError?.code ?? null;
}

type ApiErrorLike = { code: string; message?: unknown; id?: unknown; };

function isApiError(err: unknown): err is ApiErrorLike {
	return typeof err === 'object' && err != null && !(err instanceof Error) && 'code' in err && typeof err.code === 'string';
}

/** mogomogo のエラーの cause をたどって、API のエラーを探す（通信は TransportError に包まれて届く） */
function findApiError(err: unknown): ApiErrorLike | null {
	for (let current = err, depth = 0; current != null && depth < 8; depth++) {
		if (isApiError(current)) return current;
		current = current instanceof Error ? current.cause : null;
	}
	return null;
}

/** cause をたどって、条件に合うエラーを探す（ライブラリのエラーが別のエラーに包まれていても見つける） */
function findInCauses<T>(err: unknown, test: (current: unknown) => current is T): T | null {
	for (let current = err, depth = 0; current != null && depth < 8; depth++) {
		if (test(current)) return current;
		current = current instanceof Error ? current.cause : null;
	}
	return null;
}

type ErrorTextKey = keyof typeof i18n.ts._mogomogo._errors;

const MEDIA_INPUT_ERRORS: Record<MediaInputErrorReason, ErrorTextKey | null> = {
	notAllowed: 'micNotAllowed',
	notFound: 'micNotFound',
	notReadable: 'micNotReadable',
	notSupported: 'micNotSupported',
	processingFailed: 'audioProcessingFailed',
	unknown: null,
};

const WEB_RTC_ERRORS: Record<WebRtcErrorReason, ErrorTextKey> = {
	connectionTimedOut: 'callServerConnectionTimedOut',
	connectionFailed: 'connectionFailed',
	connectionClosed: 'connectionFailed',
	trackNotReceived: 'trackNotReceived',
	tracksNotOffered: 'negotiationFailed',
	negotiationFailed: 'negotiationFailed',
};

/** API のエラーコードと、画面に出す文 */
const API_ERRORS: Record<string, () => string> = {
	NOT_MOGOMOGOING: () => i18n.ts._mogomogo._errors.notMogomogoing,
	MOGOMOGO_UNAVAILABLE: () => i18n.ts._mogomogo._errors.callServerUnavailable,
	MOGOMOGO_REPLACED: () => i18n.ts._mogomogo.endedReplaced,
	MOGOMOGO_DISABLED: () => i18n.ts._mogomogo.disabled,
	MOGOMOGO_NOT_ALLOWED: () => i18n.ts._mogomogo._errors.notAllowed,
	MOGOMOGO_LISTEN_NOT_ALLOWED: () => i18n.ts._mogomogo._errors.listenNotAllowed,
	RATE_LIMIT_EXCEEDED: () => i18n.ts.cannotPerformTemporaryDescription,
	INTERNAL_ERROR: () => i18n.ts.internalServerErrorDescription,
};

/**
 * エラーを、画面に出す簡単な説明にする（エラーの種類ごとに翻訳文字列を引く）。
 * 調べるための詳しいことは logMogomogoError で開発者ツールに出す
 */
export function errorText(err: unknown): string {
	const apiError = findApiError(err);
	if (apiError) {
		const text = API_ERRORS[apiError.code];
		if (text) return text();
		// Misskey のほかの API エラーの出し方に合わせる
		return typeof apiError.id === 'string' ? `${i18n.ts.somethingHappened}\n${apiError.code}\n${apiError.id}` : `${i18n.ts.somethingHappened}\n${apiError.code}`;
	}

	const mediaInput = findInCauses(err, isMediaInputError);
	if (mediaInput) {
		const key = MEDIA_INPUT_ERRORS[mediaInput.reason];
		return key ? i18n.ts._mogomogo._errors[key] : `${i18n.ts._mogomogo._errors.micUnknown}\n${mediaInput.cause instanceof Error ? mediaInput.cause.name : ''}`.trim();
	}

	const webRtc = findInCauses(err, isWebRtcError);
	if (webRtc) return i18n.ts._mogomogo._errors[WEB_RTC_ERRORS[webRtc.reason]];

	// API に届かなかった（fetch が失敗した）
	if (findInCauses(err, isTransportError) || (err instanceof TypeError && /fetch|network/i.test(err.message))) {
		return i18n.ts._mogomogo._errors.network;
	}

	return i18n.ts.somethingHappened;
}
