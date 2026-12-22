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
緑のボタンの上でも見分けられるよう、白い丸を敷く（🐰🐶🤐 でそろえる）。
操作の名前はボタン側の aria-label が持つので、アイコンは読み上げない
-->
<template>
<span :class="$style.root" aria-hidden="true"><img :class="$style.emoji" :src="char2twemojiFilePath(EMOJI[type])" alt="" decoding="async" draggable="false"/></span>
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
	display: inline-flex;
	align-items: center;
	justify-content: center;
	box-sizing: border-box;
	width: 1.5em;
	height: 1.5em;
	vertical-align: -0.35em;
	border-radius: 999px;
	background: #fff;
	pointer-events: none;
}

.emoji {
	width: 1.1em;
	height: 1.1em;
}
</style>
