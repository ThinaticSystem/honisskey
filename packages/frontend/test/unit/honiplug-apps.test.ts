/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/vue';
import { defineComponent, h, ref } from 'vue';
import XApps from '@/pages/settings/apps.vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { prefer } from '@/preferences.js';

const api = vi.hoisted(() => vi.fn());
vi.mock('@/utility/misskey-api.js', () => ({ misskeyApi: api }));

const READ = 'read:plugin:mogomogo';
const WRITE = 'write:admin:plugin:gone';
const token = { id: 't1', name: 'an app', createdAt: '2026-01-01T00:00:00.000Z', permission: ['read:account', READ, WRITE] };

afterEach(() => {
	cleanup();
	api.mockReset();
});

/** Draws what a folder holds at once, as the list is what is looked at here */
const MkFolder = defineComponent({ setup: (_props, { slots }) => () => h('div', [slots.label?.(), slots.default?.()]) });

/** The list of the tokens, once the only one is shown with its permissions */
async function opened(offered: () => Promise<unknown>) {
	api.mockImplementation(async (endpoint: string) => endpoint === 'i/apps' ? [token] : await offered());
	// Read by the pagination of the list, and not set by the common setup of the tests
	prefer.r.enableInfiniteScroll = ref(false) as typeof prefer.r.enableInfiniteScroll;
	const screen = render(XApps, { global: { components, directives, stubs: { MkFolder } } });
	await waitFor(() => expect(screen.container.textContent).toContain(i18n.ts._permissions['read:account']));
	return screen;
}

describe('設定のトークンの一覧', () => {
	test('プラグインの権限は、プラグインの名前と説明で出す。いまは無いプラグインの権限は、id と操作の種類で出す', async () => {
		const screen = await opened(async () => [{ permission: READ, pluginId: 'mogomogo', pluginName: 'モゴモゴ', description: 'モゴモゴの様子を見る' }]);

		await waitFor(() => expect(screen.container.textContent).toContain('モゴモゴの様子を見る'));
		const text = screen.container.textContent ?? '';
		expect(text).toContain('モゴモゴ');
		expect(text).toContain('(mogomogo)');
		expect(text).toContain(i18n.ts._honiplug.accessView);
		// A permission of a plugin that is turned off or deleted
		expect(text).toContain('(gone)');
		expect(text).toContain(i18n.ts._honiplug.accessOperateAsAdmin);
		expect(text).not.toContain(READ);
		expect(text).not.toContain(WRITE);
	});

	test('プラグインの権限の説明が読めなくても、一覧は出る', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const screen = await opened(async () => { throw new Error('unavailable'); });

		await waitFor(() => expect(screen.container.textContent).toContain('(mogomogo)'));
		expect(screen.container.textContent).toContain('(gone)');
		expect(screen.container.textContent).toContain('an app');
	});
});
