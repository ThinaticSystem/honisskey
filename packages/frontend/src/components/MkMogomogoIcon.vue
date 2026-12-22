<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!--
モゴモゴの操作のアイコン。絵文字の表示設定にかかわらず Twemoji で描く
- listen: KT（聞き耳を立てる）🐰
- stopListening: kt（聞き耳を畳む）🐶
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
export const EMOJI = {
	listen: '🐰',
	stopListening: '🐶',
	stop: '🤐',
} as const;
</script>

<script lang="ts" setup>
import { char2twemojiFilePath } from '@@/js/emoji-base.js';

defineProps<{
	type: keyof typeof EMOJI;
}>();
</script>

<style lang="scss" module>
.root {
	// ふち取りの太さとぼかし。ここで変える（--MI-mogomogoIconOutline* でページ側から上書きもできる）
	--outline-width: var(--MI-mogomogoIconOutlineWidth, 1px);
	--outline-blur: var(--MI-mogomogoIconOutlineBlur, 0px);
	--outline-color: #fff;
	--d: calc(var(--outline-width) * 0.7071);

	height: 1.25em;
	vertical-align: -0.25em;
	pointer-events: none;
	// 8方向に影を重ねて、形に沿ったふちにする
	filter:
		drop-shadow(var(--outline-width) 0 var(--outline-blur) var(--outline-color))
		drop-shadow(calc(var(--outline-width) * -1) 0 var(--outline-blur) var(--outline-color))
		drop-shadow(0 var(--outline-width) var(--outline-blur) var(--outline-color))
		drop-shadow(0 calc(var(--outline-width) * -1) var(--outline-blur) var(--outline-color))
		drop-shadow(var(--d) var(--d) var(--outline-blur) var(--outline-color))
		drop-shadow(calc(var(--d) * -1) var(--d) var(--outline-blur) var(--outline-color))
		drop-shadow(var(--d) calc(var(--d) * -1) var(--outline-blur) var(--outline-color))
		drop-shadow(calc(var(--d) * -1) calc(var(--d) * -1) var(--outline-blur) var(--outline-color));
}
</style>
