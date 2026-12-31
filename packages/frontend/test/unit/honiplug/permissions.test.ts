/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render } from '@testing-library/vue';
import { afterEach, expect, test, vi } from 'vitest';
import { components } from '@/components/index.js';
import MkTokenGenerateWindow from '@/components/MkTokenGenerateWindow.vue';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import AuthForm from '@/pages/auth.form.vue';
import { misskeyApi } from '@/utility/misskey-api.js';

vi.mock('@/i.js', () => ({ $i: null, iAmAdmin: true, iAmModerator: true }));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: vi.fn(async () => [
		{ permission: 'read:honiplug:mine', pluginId: 'mine', pluginName: 'Mine', description: 'See **everything**' },
		{ permission: 'write:admin:honiplug:mine', pluginId: 'mine', pluginName: 'Mine', description: null },
	]),
}));

afterEach(cleanup);

test('a consent screen says which plugin a permission is of, after those of core', async () => {
	const permission = ['read:honiplug:mine', 'read:account', 'read:honiplug:gone'];
	const { findByText, getAllByRole } = render(AuthForm, {
		props: { session: { app: { id: 'app', name: 'App', callbackUrl: null, permission }, token: 'token' } as never },
		global: { components, directives },
	});
	await findByText(/everything/);

	const { _honiplug: { _access }, _permissions } = i18n.ts;
	expect(getAllByRole('listitem').map(item => item.textContent)).toEqual([
		_permissions['read:account'],
		i18n.tsx._honiplug.permissionOfPlugin({ name: '\u2068Mine\u2069', id: 'mine', access: _access.read, description: '\u2068See **everything**\u2069' }),
		// It is not given to the app, so nobody says what it is
		'read:honiplug:gone',
	]);
	expect(misskeyApi).toHaveBeenCalledOnce();
});

test('a token can be made with the permissions of plugins', async () => {
	const MkModalWindow = { template: '<div><button @click="$emit(\'ok\')">OK</button><slot/></div>', methods: { close: () => {} } };
	const { findByRole, emitted, getAllByRole } = render(MkTokenGenerateWindow, { global: { components, directives, stubs: { MkModalWindow } } });

	const own = await findByRole('checkbox', { name: /everything/ });
	await fireEvent.click(own);
	expect(getAllByRole('checkbox', { name: /Mine/ })).toHaveLength(2);
	await fireEvent.click(getAllByRole('button').find(button => button.textContent === 'OK')!);

	expect(emitted<[{ permissions: string[]; }]>('done')[0][0].permissions).toEqual(['read:honiplug:mine']);
});
