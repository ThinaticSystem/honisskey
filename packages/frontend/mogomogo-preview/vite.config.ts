/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴの操作感プレビュー
 *
 * 本物のフロントエンドのコード（utility/mogomogo, MkMogomogoNotes, MkMogomogoPlayer, pages/mogomogo.vue）と
 * 本物の mogomogo サーバーコア (Mogomogo + MemoryStorageProvider) を、ブラウザの中だけで動かす。
 * mogomogo/client も本物を使い、ブラウザの RTCPeerConnection・マイクと API サーバーだけをダミーに差し替える。
 * 音は WebAudio で合成した曲を流す。
 *
 *   pnpm --filter frontend preview:mogomogo        # 開発サーバー
 *   pnpm --filter frontend build:mogomogo-preview  # mogomogo-preview/dist に静的ファイルを出力
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { load as loadYaml } from 'js-yaml';

const here = import.meta.dirname;
const src = resolve(here, '../src');
const shims = resolve(here, 'shims');
const fake = resolve(here, 'fake');

const locale = loadYaml(readFileSync(resolve(here, '../../../locales/ja-JP.yml'), 'utf-8')) as Record<string, unknown>;

export default defineConfig({
	root: here,
	base: './',
	plugins: [vue()],
	define: {
		// 枠の中では window.RTCPeerConnection を書き換えられないので、mogomogo/client が使う名前ごとプレビュー用に差し替える
		RTCPeerConnection: 'globalThis.__mogomogoPreviewPeerConnection',
		_MOGOMOGO_PREVIEW_LOCALE_: JSON.stringify({
			_mogomogo: locale._mogomogo,
			ok: locale.ok,
			tip: locale.tip,
			gotIt: locale.gotIt,
			cancel: locale.cancel,
		}),
	},
	resolve: {
		alias: [
			// 本物のコード
			{ find: /^@\/utility\/mogomogo\/(.*)\.js$/, replacement: `${src}/utility/mogomogo/$1.ts` },
			{ find: /^@\/components\/(MkMogomogoNotes|MkMogomogoPlayer|MkMogomogoIcon|MkMogomogoUserRow)\.vue$/, replacement: `${src}/components/$1.vue` },
			{ find: /^@\/pages\/mogomogo\.vue$/, replacement: `${src}/pages/mogomogo.vue` },

			// Misskey 本体の代わり
			{ find: /^@\/utility\/misskey-api\.js$/, replacement: `${fake}/backend.ts` },
			{ find: /^@\/(accounts|i|i18n|os|page|preferences|store|stream|tab-id)\.js$/, replacement: `${shims}/$1.ts` },
			{ find: /^@\/components\/(MkButton|MkInfo|MkFolder|MkRadios|MkSwitch|MkInput)\.vue$/, replacement: `${shims}/components/$1.vue` },
			{ find: /^@@\/js\/config\.js$/, replacement: `${shims}/config.ts` },
			{ find: /^@@\/js\/emoji-base\.js$/, replacement: `${shims}/emoji-base.ts` },
			{ find: /^misskey-js$/, replacement: `${shims}/misskey-js.ts` },

		],
	},
	build: {
		outDir: resolve(here, 'dist'),
		emptyOutDir: true,
		minify: false,
		target: 'es2022',
	},
});
