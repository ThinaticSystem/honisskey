/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// `honiplug-test/browser`: what the tests of a plugin in `test/browser` can use. They are outside this package

import { api } from '../e2e/shared.js';
import type { RegisteredUser } from '../e2e/shared.js';

export { expect, test } from '../e2e/fixtures.js';
export { api, registerUser, resetState, signIn, waitApiResponse } from '../e2e/shared.js';
export type { RegisteredUser } from '../e2e/shared.js';
export type { Browser, Page } from 'playwright';

export const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:61812';

export const updatePlugin = (admin: RegisteredUser, id: string, changes: object) =>
	api(BASE_URL, 'admin/honiplug/update', { i: admin.token, id, ...changes });

/** Approves the plugin as it is listed, and turns it on */
export async function approvePlugin(admin: RegisteredUser, id: string, changes: object = {}) {
	const listed = await api(BASE_URL, 'admin/honiplug/list', { i: admin.token }) as { id: string; digest: string; }[];
	return await updatePlugin(admin, id, { enabled: true, approvedDigest: listed.find(plugin => plugin.id === id)!.digest, ...changes });
}
