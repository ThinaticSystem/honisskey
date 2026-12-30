/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { misskeyApi } from '@/utility/misskey-api.js';

// プラグインの要求を、本体の misskeyApi で送る（host.api に渡すのは、host/account.ts の createApi）

/** プラグインの実体がふさがっていて、code が動く前に断られた（どの要求も送り直してよい） */
const BUSY_CODE = 'PLUGIN_BUSY';
const BUSY_FIRST_WAIT_MS = 100;
const BUSY_MAX_WAIT_MS = 1_000;
const BUSY_GIVE_UP_MS = 8_000;

function readRefusal(err: unknown): { code: string; id: string | null; message: string; } | null {
	if (typeof err !== 'object' || err === null) return null;
	const { code, id, message } = err as { code?: unknown; id?: unknown; message?: unknown; };
	if (typeof code !== 'string') return null;
	return { code, id: typeof id === 'string' ? id : null, message: typeof message === 'string' ? message : '' };
}

export async function api(endpoint: string, params: Record<string, unknown> = {}): Promise<unknown> {
	const send = misskeyApi as unknown as (endpoint: string, data: Record<string, unknown>) => Promise<unknown>;
	const started = performance.now();

	for (let wait = BUSY_FIRST_WAIT_MS; ; wait = Math.min(wait * 2, BUSY_MAX_WAIT_MS)) {
		try {
			// misskeyApi は、渡した object にトークンを書き足すので、写しを渡す
			return await send(endpoint, { ...params }) ?? null;
		} catch (err) {
			const refusal = readRefusal(err);
			// 届かなかったときなど、サーバーの断りの形でないものは、そのまま
			if (refusal == null) throw err;

			// 少し揺らして、同時に断られた人の送り直しを、ばらけさせる
			const delay = wait * (0.75 + (Math.random() * 0.25));
			if (refusal.code !== BUSY_CODE || performance.now() - started + delay > BUSY_GIVE_UP_MS) throw refusal;
			await new Promise(resolve => window.setTimeout(resolve, delay));
		}
	}
}
