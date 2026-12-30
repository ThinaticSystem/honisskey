/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the e2e tests of HoniPlug share: the API with endpoints of plugins, which misskey-js does not know, and what
// the screen of an administrator does with it

import { api, sendEnvResetRequest, type initTestDb, type UserToken } from '../../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
export const call = (path: string, params: any, me?: UserToken) =>
	api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

export const listedPlugin = async (admin: UserToken, name: string): Promise<any> =>
	(await call('admin/plugins/list', {}, admin)).body.find((plugin: any) => plugin.name === name);

export const updatePlugin = (admin: UserToken, name: string, changes: Record<string, unknown>) =>
	call('admin/plugins/update', { name, ...changes }, admin);

/** Turns a plugin on the way the screen does: with the digest of the declaration that it showed */
export const approvePlugin = async (admin: UserToken, name: string, changes: Record<string, unknown> = {}) =>
	updatePlugin(admin, name, { enabled: true, declarationDigest: (await listedPlugin(admin, name)).declarationDigest, ...changes });

/** Starts the test server again. It drops its database then (NODE_ENV=test): puts back what a real one keeps of plugins */
export async function restartWithPluginStates(db: Awaited<ReturnType<typeof initTestDb>>): Promise<void> {
	const kept: Record<string, unknown>[] = await db.query('SELECT * FROM "plugin_state"');
	await sendEnvResetRequest();
	for (const row of kept) {
		const columns = Object.keys(row);
		const values = Object.values(row).map(value => typeof value === 'object' && value !== null && !(value instanceof Date) ? JSON.stringify(value) : value);
		await db.query(`INSERT INTO "plugin_state" (${columns.map(column => `"${column}"`).join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`, values);
	}
}
