/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Two users and an administrator with the built plugin, a real server and real WebRTC.
// The server needs the plugin with the adapter of examples/call-server-rooms (see plugins/mogomogo/README.md)

import { test, expect } from '../e2e/fixtures.js';
import { api, registerUser, resetState, signIn, waitApiResponse } from '../e2e/shared.js';
import words from '../../../../plugin-sources/plugins/mogomogo/locale.en-US.json' with { type: 'json' };
import { startCallServer } from './call-server.js';
import type { Browser, Page } from 'playwright';
import type { RegisteredUser } from '../e2e/shared.js';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:61812';

let admin: RegisteredUser;
let callServer: Awaited<ReturnType<typeof startCallServer>>;

const update = (changes: object) => api(BASE_URL, 'admin/honiplug/update', { i: admin.token, id: 'mogomogo', ...changes });

test.beforeAll(async ({ browser }) => {
	callServer = await startCallServer(await browser.newPage());

	await resetState(BASE_URL);
	admin = await register('admin', true);
	const { digest } = (await api(BASE_URL, 'admin/honiplug/list', { i: admin.token }) as { id: string; digest: string; }[]).find(plugin => plugin.id === 'mogomogo')!;
	await update({ enabled: true, approvedDigest: digest, config: { callServer: { url: callServer.url } } });
});

test.afterAll(() => callServer.close());

/** Someone who has finished the first steps */
async function register(username: string, isAdmin = false): Promise<RegisteredUser> {
	const user = await registerUser(BASE_URL, username, `${username}1234`, isAdmin);
	await api(BASE_URL, 'i/registry/set', { i: user.token, scope: ['client', 'base'], key: 'accountSetupWizard', value: -1 });
	return user;
}

/** A browser of its own, where the user has signed in */
async function visit(browser: Browser, username: string): Promise<Page> {
	const page = await (await browser.newContext({ locale: 'en-US' })).newPage();
	await page.addInitScript(() => {
		const connections: RTCPeerConnection[] = [];
		Object.assign(window, { connections, RTCPeerConnection: class extends RTCPeerConnection {
			constructor(config?: RTCConfiguration) {
				super(config);
				connections.push(this);
			}
		} });
	});

	await signIn(page, BASE_URL, username, `${username}1234`);
	await page.getByTestId('open-post-form').waitFor();
	return page;
}

/** How much sound has arrived in this page */
const heard = (page: Page) => page.evaluate(async () => {
	let energy = 0;
	for (const connection of (window as unknown as { connections: RTCPeerConnection[]; }).connections) {
		for (const report of (await connection.getStats()).values()) energy += report.type === 'inbound-rtp' ? report.totalAudioEnergy ?? 0 : 0;
	}
	return energy;
});

const player = (page: Page) => page.getByRole('region', { name: words.mogomogo, exact: true });
const button = (name: string) => ({ name, exact: true });

test('one speaks, the other listens on every page, and both are told how it ends', async ({ browser }) => {
	await register('alice');
	await register('bob');
	const [alice, bob] = await Promise.all([visit(browser, 'alice'), visit(browser, 'bob')]);

	await alice.goto(`${BASE_URL}/mogomogo`);
	await alice.getByRole('button', button(words.start)).click();
	await expect(player(alice)).toContainText(words.mogomogoing);

	await bob.goto(`${BASE_URL}/mogomogo`);
	const ears = bob.getByRole('region', { name: words.mogomogoingUsers }).getByRole('button', button(words.prickEars));
	await ears.press('Enter');
	await expect(player(bob).getByRole('group', { name: words.volumeOf.replace('{name}', 'alice') })).toBeVisible();
	await expect.poll(() => heard(bob)).toBeGreaterThan(0);
	await expect(player(alice).getByText(words.listenersCount.replace('{n}', '1'))).toBeAttached();

	// The player stays, and goes on, from page to page
	const before = await heard(bob);
	await bob.getByRole('link', { name: 'Notifications' }).first().click();
	await expect(bob).toHaveURL(/\/my\/notifications/);
	await expect(player(bob)).toBeVisible();
	await expect.poll(() => heard(bob)).toBeGreaterThan(before);

	await player(alice).getByRole('button', button(words.stop)).click();
	await expect(bob.getByText(words.endedBy.replace('{name}', 'alice')).first()).toBeVisible();
	await expect(player(bob)).toBeHidden();
	await expect(player(alice)).toBeHidden();
});

test('the marks, the buttons at a user, the settings, and the end of the plugin', async ({ browser }) => {
	await register('carol');
	const [carol, moderator] = [await visit(browser, 'carol'), await visit(browser, 'admin')];

	// The window of the button above the timeline
	await carol.locator('button:has(.ti-microphone)').first().click();
	await expect(carol.getByRole('dialog', { name: words.options })).toBeVisible();
	await carol.getByRole('button', button(words.start)).click();
	await expect(player(carol)).toBeVisible();

	await moderator.goto(`${BASE_URL}/@carol`);
	await expect(moderator.locator('[aria-hidden=true] > * > img[src*="1f3b6"]').first()).toBeAttached();
	await moderator.getByRole('button', button(words.prickEars)).first().click();
	await expect(player(moderator)).toBeVisible();

	await moderator.goto(`${BASE_URL}/settings/honiplug/mogomogo`);
	await moderator.getByRole('button', { name: words.reminder }).click();
	await moderator.getByRole('spinbutton', { name: words.reminderInterval }).fill('0');
	await moderator.getByRole('button', { name: 'Save' }).click();
	await expect(moderator.getByText(words.reminderIntervalOutOfRange.replace('{min}', '1').replace('{max}', '1440')).first()).toBeVisible();
	await moderator.getByRole('spinbutton', { name: words.reminderInterval }).fill('30');
	const saved = waitApiResponse(moderator, '/api/i/registry/set');
	await moderator.getByRole('button', { name: 'Save' }).click();
	await saved;
	await moderator.reload();
	await expect(moderator.getByRole('button', { name: words.reminder })).toContainText('30');

	// Turned off in another place, it ends here at once
	await update({ enabled: false });
	await expect(player(carol)).toBeHidden();
	await expect.poll(() => carol.evaluate(() => (window as unknown as { connections: RTCPeerConnection[]; }).connections.every(({ connectionState }) => connectionState === 'closed'))).toBe(true);
});
