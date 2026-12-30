/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// サーバーが承認して有効にしたプラグインの一覧（meta の pluginClients）の型と、読む所
// 一覧は同じサーバーが manifest を検査して作るので、形は misskey-js の型のとおりに読む

import type * as Misskey from 'misskey-js';
import { $i } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';

export type PluginClient = NonNullable<Misskey.entities.MetaDetailed['pluginClients']>[number];

export type LoadTime = 'start' | 'shown' | 'opened' | 'never';

const API_VERSION = 1;

/** プラグインの一覧が取れない時の、次に取るまでの間。失敗のたびに倍にする */
export const LIST_FIRST_WAIT_MS = 2_000;
export const LIST_MAX_WAIT_MS = 60_000;

/** この人（ログイン中か、未ログイン）の、読む時 */
export function loadTimeOf(client: PluginClient): LoadTime {
	return ($i == null ? client.load?.signedOut : client.load?.signedIn) ?? 'start';
}

/** 有効で、この画面が起こせる版か */
export const isUsable = (client: PluginClient): boolean => client.state === 'on' && client.apiVersion === API_VERSION;

/** 欄がないのは、空の一覧と同じ */
export function embeddedList(): PluginClient[] {
	try {
		const meta = JSON.parse(window.document.getElementById('misskey_meta')?.textContent ?? 'null') as Misskey.entities.MetaDetailed | null;
		return meta?.pluginClients ?? [];
	} catch (err) {
		console.error('Failed to read the embedded meta:', err);
		return [];
	}
}

/** いまのサーバーの一覧。取れなければ null */
export async function fetchList(signal: AbortSignal): Promise<PluginClient[] | null> {
	try {
		// detail: false の応答には、プラグインがあっても pluginClients がない
		const meta = await misskeyApi('meta', { detail: true }, undefined, signal);
		return ('pluginClients' in meta ? meta.pluginClients : null) ?? [];
	} catch (err) {
		console.error('Failed to fetch the list of honiplug plugins:', err);
		return null;
	}
}

/** 起こしてよい一覧が取れるまで、間を空けて取り直す。画面は待っていないので、1 回の返事は長く待つ */
export async function fetchListUntilAnswered(): Promise<PluginClient[]> {
	for (let wait = LIST_FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LIST_MAX_WAIT_MS)) {
		await new Promise(resolve => window.setTimeout(resolve, wait));
		const list = await fetchList(AbortSignal.timeout(LIST_MAX_WAIT_MS));
		if (list != null) return list;
	}
}

// digest が変われば URL が変わる。query を付けると、サーバーは 404 にする
export const assetUrl = (client: Pick<PluginClient, 'id' | 'digest'>, path: string): string => `/plugin-assets/${client.id}/${client.digest}/${path}`;
