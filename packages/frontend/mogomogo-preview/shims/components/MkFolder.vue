<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkFolder の代わり（開閉と、見出し・右側の表示だけ） -->
<template>
<div :class="$style.root">
	<button class="_button" :class="$style.header" @click="toggle">
		<span :class="$style.icon"><slot name="icon"></slot></span>
		<span :class="$style.label"><slot name="label"></slot></span>
		<span :class="$style.suffix"><slot name="suffix"></slot></span>
		<i :class="opened ? 'ti ti-chevron-up' : 'ti ti-chevron-down'"></i>
	</button>
	<div v-if="opened" :class="$style.body"><slot></slot></div>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';

const emit = defineEmits<{ (ev: 'opened'): void; (ev: 'closed'): void; }>();
const opened = ref(false);

function toggle() {
	opened.value = !opened.value;
	emit(opened.value ? 'opened' : 'closed');
}
</script>

<style module>
.root {
	border-radius: 6px;
	background: var(--MI_THEME-buttonBg);
	overflow: clip;
}

.header {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	padding: 9px 12px;
	text-align: left;
}

.icon {
	flex-shrink: 0;
}

.label {
	flex-shrink: 0;
}

.suffix {
	flex: 1;
	min-width: 0;
	display: flex;
	justify-content: flex-end;
	opacity: 0.7;
}

.body {
	padding: 8px;
	background: var(--MI_THEME-panel);
}
</style>
