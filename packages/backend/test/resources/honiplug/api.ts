/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { api, type UserToken } from '../../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** The API with the endpoints of plugins, which misskey-js does not know */
export const call = (path: string, params: any, me?: UserToken) =>
	api(path as never, params as never, me) as Promise<{ status: number; body: any }>;

export const listedPlugin = async (admin: UserToken, id: string): Promise<any> =>
	(await call('admin/honiplug/list', {}, admin)).body.find((plugin: any) => plugin.id === id);

export const updatePlugin = (admin: UserToken, id: string, changes: Record<string, unknown>) =>
	call('admin/honiplug/update', { id, ...changes }, admin);

/** Approves the plugin as it is listed, and turns it on */
export const approvePlugin = async (admin: UserToken, id: string, changes: Record<string, unknown> = {}) =>
	updatePlugin(admin, id, { enabled: true, approvedDigest: (await listedPlugin(admin, id)).digest, ...changes });
