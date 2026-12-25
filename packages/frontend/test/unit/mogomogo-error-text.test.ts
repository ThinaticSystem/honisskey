/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, test, expect } from 'vitest';
import { MediaInputError, TransportError, WebRtcError } from 'mogomogo/client';
import { apiErrorCode, errorText } from '@/utility/mogomogo/api.js';
import { i18n } from '@/i18n.js';

// API のエラーは、通信の失敗として TransportError に包まれて届く
function apiFailure(code: string, id?: string) {
	return new TransportError('The transport failed', { operation: 'start', cause: { code, message: 'An English message from the server', id } });
}

describe('モゴモゴのエラーの文', () => {
	test('API のエラーは、エラーコードごとの文になる', () => {
		expect(errorText(apiFailure('MOGOMOGO_UNAVAILABLE'))).toBe(i18n.ts._mogomogo._errors.callServerUnavailable);
		expect(errorText(apiFailure('MOGOMOGO_NOT_ALLOWED'))).toBe(i18n.ts._mogomogo._errors.notAllowed);
		expect(errorText(apiFailure('MOGOMOGO_LISTEN_NOT_ALLOWED'))).toBe(i18n.ts._mogomogo._errors.listenNotAllowed);
	});

	test('知らないエラーコードは、サーバーの英語の文を出さず、コードとIDだけを添える', () => {
		const text = errorText(apiFailure('SOMETHING_NEW', 'some-error-id'));

		expect(text).toBe(`${i18n.ts.somethingHappened}\nSOMETHING_NEW\nsome-error-id`);
		expect(text).not.toContain('An English message from the server');
	});

	test('マイクのエラーは、理由ごとの文になる', () => {
		expect(errorText(new MediaInputError('Denied', { reason: 'notAllowed' }))).toBe(i18n.ts._mogomogo._errors.micNotAllowed);
		expect(errorText(new MediaInputError('No device', { reason: 'notFound' }))).toBe(i18n.ts._mogomogo._errors.micNotFound);
	});

	test('WebRTC のエラーは、理由ごとの文になる', () => {
		expect(errorText(new WebRtcError('Timed out', { reason: 'connectionTimedOut' }))).toBe(i18n.ts._mogomogo._errors.callServerConnectionTimedOut);
		expect(errorText(new WebRtcError('No track', { reason: 'trackNotReceived' }))).toBe(i18n.ts._mogomogo._errors.trackNotReceived);
	});

	test('サーバーに届かなかったときは、通信の文になる', () => {
		const offline = new TransportError('The transport failed', { operation: 'keepAlive', cause: new TypeError('Failed to fetch') });

		expect(errorText(offline)).toBe(i18n.ts._mogomogo._errors.network);
	});

	test('包まれたエラーからも、API のエラーコードを取り出せる', () => {
		expect(apiErrorCode(apiFailure('MOGOMOGO_REPLACED'))).toBe('MOGOMOGO_REPLACED');
		expect(apiErrorCode(new Error('Not from the API'))).toBe(null);
	});
});
