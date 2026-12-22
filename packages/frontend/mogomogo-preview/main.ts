/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createApp } from 'vue';
import './style.css';
import App from './App.vue';
import MkAvatar from './shims/components/MkAvatar.vue';
import MkEmoji from './shims/components/MkEmoji.vue';
import MkUserName from './shims/components/MkUserName.vue';
import MkAcct from './shims/components/MkAcct.vue';
import MkA from './shims/components/MkA.vue';
import MkLoading from './shims/components/MkLoading.vue';
import MkTip from './shims/components/MkTip.vue';
import PageWithHeader from './shims/components/PageWithHeader.vue';
import './fake/webrtc.js';
import { fakeStream, seedDemo } from './fake/backend.js';
import { initMogomogo } from '@/utility/mogomogo/index.js';

// 安全なコンテキストでない枠の中でも動くように
if (typeof globalThis.crypto?.randomUUID !== 'function') {
	try {
		Object.defineProperty(globalThis.crypto, 'randomUUID', {
			value: () => '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16)),
		});
	} catch {
		// 置き換えられなければ、そのまま進める
	}
}

// 画面を先に出し、デモの準備はあとから進める（準備で失敗しても画面は出す）
createApp(App)
	// v-tooltip の代わり（title で全文を出す）
	.directive('tooltip', (el: HTMLElement, binding) => {
		el.title = String(binding.value ?? '');
	})
	.component('MkAvatar', MkAvatar)
	.component('MkEmoji', MkEmoji)
	.component('MkUserName', MkUserName)
	.component('MkAcct', MkAcct)
	.component('MkA', MkA)
	.component('MkLoading', MkLoading)
	.component('MkTip', MkTip)
	.component('PageWithHeader', PageWithHeader)
	.mount('#app');

// 本物の起動処理 (boot/main-boot.ts) と同じく、ストリームを渡して初期化する
seedDemo()
	.then(() => initMogomogo({ stream: fakeStream as never }))
	.catch(err => {
		window.dispatchEvent(new CustomEvent('preview-error', { detail: err }));
	});
