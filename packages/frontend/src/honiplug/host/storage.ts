/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { store } from '@/store.js';
import { useStream } from '@/stream.js';
import { misskeyApi } from '@/utility/misskey-api.js';

// host.storage: 利用者ごと・プラグインごとの保存。中身の意味はプラグインが決める

/** 1人のユーザーの、1つのプラグインの保存（中身はホストは読まない） */
export type HostStorage = {
	/** 保存していなければ undefined */
	read: () => Promise<unknown>;
	write: (value: unknown) => Promise<void>;
	/** ほかの端末やタブを含め、値が書かれるたびに呼ぶ。戻り値の関数でやめる */
	watch: (changed: (value: unknown) => void) => () => void;
};

// scope には `.` や `-` が使えないので、プラグインの id はキーにする
const REGISTRY_SCOPE = ['client', 'honiplug'];

export function createStorage(id: string): HostStorage {
	return {
		read: async () => {
			// i/registry/get はキーがないとエラーになるので、まとめて読む
			const stored = await misskeyApi('i/registry/get-all', { scope: REGISTRY_SCOPE }) as Record<string, unknown>;
			return Object.hasOwn(stored, id) ? stored[id] : undefined;
		},
		write: async (value) => {
			await misskeyApi('i/registry/set', { scope: REGISTRY_SCOPE, key: id, value });
		},
		watch: (changed) => {
			// リアルタイムモードを切っている利用者では、本体と同じく、WebSocket を開かない
			if (!store.s.realtimeMode) return () => {};

			const connection = useStream().useChannel('main');
			connection.on('registryUpdated', ({ scope, key, value }) => {
				if (key === id && scope?.join('/') === REGISTRY_SCOPE.join('/')) changed(value);
			});

			return () => connection.dispose();
		},
	};
}
