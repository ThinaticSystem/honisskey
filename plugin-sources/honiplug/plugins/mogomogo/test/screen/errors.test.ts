/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { MediaInputError, TransportError, WebRtcError } from 'mogomogo/client';
import { errorText, logError } from '../../screen/session/errors.js';
import { apiError, t } from './fake-host.js';

const inTransport = (cause: unknown) => new TransportError('failed', { operation: 'start', cause });

test.each([
	['API のエラー', inTransport(apiError('NOT_MOGOMOGOING')), t('_errors.notMogomogoing')],
	['回数の制限', apiError('RATE_LIMIT_EXCEEDED'), t('cannotPerformTemporaryDescription')],
	['知らないコード', apiError('SOMETHING'), t('internalServerErrorDescription')],
	['サーバーに届かない', inTransport(new TypeError('Failed to fetch')), t('_errors.network')],
	['マイクの許可', new MediaInputError('x', { reason: 'notAllowed' }), t('_errors.micNotAllowed')],
	['原因の分からないマイクの失敗は、ブラウザーのエラー名も', new MediaInputError('x', { reason: 'unknown', cause: new DOMException('x', 'OddError') }), `${t('_errors.micUnknown')}\nOddError`],
	['通話の接続', new WebRtcError('x', { reason: 'connectionTimedOut' }), t('_errors.callServerConnectionTimedOut')],
])('画面に出す文: %s', (_, error, text) => {
	expect(errorText(t, error)).toBe(text);
});

test('開発者ツールには、元のエラーまで出し、秘密の値は伏せる', () => {
	const log = vi.spyOn(console, 'error').mockImplementation(() => {});
	logError('start', new WebRtcError('a=ice-pwd:hidden1 Bearer hidden2', {
		reason: 'negotiationFailed',
		cause: inTransport({ ...apiError('INTERNAL_ERROR'), info: 'hidden3', message: 'https://example.com/?i=hidden4&x=1 "credential": "hidden5"' }),
	}));

	const [[text]] = log.mock.calls;
	expect(text).toContain('WebRtcError');
	expect(text).toContain('INTERNAL_ERROR');
	expect(text).not.toContain('hidden');
	log.mockRestore();
});
