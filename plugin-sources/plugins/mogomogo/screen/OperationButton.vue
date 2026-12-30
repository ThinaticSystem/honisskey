<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 操作のボタン。置く所ごとに、本体のまわりのボタンに見た目を合わせる -->
<template>
<SurfaceRun
	v-if="form != null"
	:surface="surface"
	:form="form"
	:class="[$style.root, look == null ? null : $style[look], { [$style.on]: on }]"
	:aria-label="form.name"
	:iconOnly="look === 'icon'"
	:short="look != null"
	rounded
	v-bind="look == null ? {} : { small: true, ...(look === 'row' ? {} : { primary: false, danger: false }) }"
/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { SurfaceRun } from 'honiplug-kit';
import { useScreen } from './screen.js';

const props = defineProps<{
	operation: string;
	/** 操作が指す人の id */
	user?: string;
	/** row は一覧の行、icon はプレイヤー、banner はユーザーページの写真の上、popup はユーザーのポップアップ */
	look?: 'row' | 'icon' | 'banner' | 'popup';
	/** 入っている側（聞き耳を立てている） */
	on?: boolean;
}>();

const { surface } = useScreen();

const form = computed(() => surface.form(props.operation, props.user));
</script>

<style lang="scss" module>
.root img {
	// 緑のボタンの上でも見分けられるように、絵文字に白いふちを付ける（outline.ts）
	filter: url(#mogomogo-outline);
}

.icon {
	flex-shrink: 0;
	width: 32px;
	height: 32px;
	padding: 0;
	background: none;
}

.banner {
	display: inline-block;
	vertical-align: bottom;
	min-width: auto;
	height: 31px;
	padding: 0 10px;
	color: #fff;
	text-shadow: 0 0 8px #000;
	font-size: 14px;
	font-weight: bold;
	background: rgba(255, 255, 255, 0.15);
}

.popup {
	min-width: auto;
	height: 28px;
	padding: 0 10px;
	font-weight: bold;
	background: var(--MI_THEME-panel);
	border: solid 1px var(--MI_THEME-accent);

	&.on {
		color: var(--MI_THEME-fgOnAccent);
		background: var(--MI_THEME-accent);
	}
}
</style>
