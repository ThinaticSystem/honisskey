/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴの状態の変化をスクリーンリーダーに伝える。
 * ページに1つだけの polite なライブリージョンに文を書き込む（表示した要素をそのまま読ませるより確実に読まれる）
 */

import * as os from '@/os.js';

let region: HTMLElement | null = null;
let timer: number | null = null;

function getRegion(): HTMLElement {
	if (region != null && region.isConnected) return region;
	region = window.document.createElement('div');
	region.setAttribute('aria-live', 'polite');
	region.setAttribute('aria-atomic', 'true');
	// 見た目は隠し、読み上げには残す
	Object.assign(region.style, {
		position: 'absolute',
		clipPath: 'inset(50%)',
		overflow: 'hidden',
		width: '1px',
		height: '1px',
		margin: '-1px',
		padding: '0',
		border: '0',
		whiteSpace: 'nowrap',
	});
	window.document.body.append(region);
	return region;
}

export function announce(text: string): void {
	const el = getRegion();
	if (timer != null) window.clearTimeout(timer);
	el.textContent = '';
	// 押したボタンの読み上げと重ならないように少し待つ
	timer = window.setTimeout(() => {
		el.textContent = text;
	}, 500);
}

/** 画面のどこにいても気づけるように知らせる（トーストは読み上げられないので、ライブリージョンでも伝える） */
export function notice(text: string): void {
	os.toast(text);
	announce(text);
}
