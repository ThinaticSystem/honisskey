/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import type * as Misskey from 'misskey-js';
import XForm from '@/pages/auth.form.vue';
import { i18n } from '@/i18n.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));

const READ = 'read:plugin:mogomogo';
const session = (permission: string[]) => ({ token: 't', app: { id: 'app1', name: 'an app', permission } }) as unknown as Misskey.entities.AuthSessionShowResponse;

afterEach(() => {
	cleanup();
	api.mockReset();
});

describe('旧式の許可の画面', () => {
	test('プラグインの権限は、本体の権限と分けて、プラグインの名前と説明で出す', async () => {
		api.mockImplementation(async () => [{ permission: READ, pluginId: 'mogomogo', pluginName: 'モゴモゴ', description: 'モゴモゴの様子を見る' }]);
		const screen = render(XForm, { props: { session: session(['read:account', READ]) } });

		await waitFor(() => expect(screen.container.textContent).toContain('モゴモゴの様子を見る'));
		const text = screen.container.textContent ?? '';
		expect(text).toContain('モゴモゴ');
		expect(text).toContain('(mogomogo)');
		expect(text).toContain(i18n.ts._honiplug.accessView);
		expect(text).toContain(i18n.ts._permissions['read:account']);
		expect(text).not.toContain(READ);
		expect(api.mock.calls.map(([endpoint]) => endpoint)).toStrictEqual(['plugins/permissions']);
	});

	test('プラグインの権限が無ければ、プラグインの見出しも問い合わせも無い', () => {
		const screen = render(XForm, { props: { session: session(['read:account']) } });

		expect(screen.container.textContent).not.toContain(i18n.ts._honiplug.title);
		expect(api).not.toHaveBeenCalled();
	});
});
