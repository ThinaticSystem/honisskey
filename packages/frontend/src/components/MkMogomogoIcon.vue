<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
モゴモゴの操作のアイコン。絵文字の表示設定にかかわらず Twemoji で描く
- listen: KT（聞き耳を立てる）🐰
- foldEars: kt（聞き耳を畳む）🐶
- stop: モゴモゴをやめる 🤐
-->
<!--
緑のボタンの上でも見分けられるよう、白いふち取りを付ける（🐰🐶🤐 でそろえる）。
操作の名前はボタン側の aria-label が持つので、アイコンは読み上げない
-->
<template>
<img :class="$style.root" :src="char2twemojiFilePath(EMOJI[type])" alt="" decoding="async" draggable="false" aria-hidden="true"/>
</template>

<script lang="ts">
/** 白いふち取りの太さ（px）の既定値 */
export const DEFAULT_OUTLINE_WIDTH = 0.25;

const FILTER_ID = 'mogomogoIconOutline';
let morphology: SVGFEMorphologyElement | null = null;

/**
 * ふち取りの SVG フィルターを1つだけ置く。
 * drop-shadow を8方向に重ねるやり方は、1px 未満だと影のずれが整数に丸められて左上に偏るので、
 * 形を太らせる feMorphology で全方向に同じ太さのふちを付ける
 */
function ensureOutlineFilter(): void {
	if (morphology != null || typeof window === 'undefined') return;
	const ns = 'http://www.w3.org/2000/svg';
	const svg = window.document.createElementNS(ns, 'svg');
	svg.setAttribute('aria-hidden', 'true');
	svg.setAttribute('width', '0');
	svg.setAttribute('height', '0');
	svg.style.position = 'absolute';
	svg.innerHTML = `<filter id="${FILTER_ID}" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB"><feMorphology in="SourceAlpha" operator="dilate" radius="${DEFAULT_OUTLINE_WIDTH}" result="outline"/><feFlood flood-color="#fff"/><feComposite in2="outline" operator="in"/><feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge></filter>`;
	window.document.body.appendChild(svg);
	morphology = svg.querySelector('feMorphology');
}

/** ふち取りの太さ（px）を変える（プレビューで見比べるため） */
export function setOutlineWidth(width: number): void {
	ensureOutlineFilter();
	morphology?.setAttribute('radius', String(width));
}

export const EMOJI = {
	prickEars: '🐰',
	foldEars: '🐶',
	stop: '🤐',
} as const;
</script>

<script lang="ts" setup>
import { char2twemojiFilePath } from '@@/js/emoji-base.js';

ensureOutlineFilter();

defineProps<{
	type: keyof typeof EMOJI;
}>();
</script>

<style lang="scss" module>
.root {
	height: 1.25em;
	vertical-align: -0.25em;
	pointer-events: none;
	user-select: none;
	-webkit-user-select: none;
	filter: url(#mogomogoIconOutline);
}
</style>
