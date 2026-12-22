<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkInput の簡易版（数値の入力だけ） -->
<template>
<div>
	<div :class="$style.label"><slot name="label"></slot></div>
	<div :class="$style.box">
		<input v-model.number="model" :class="$style.input" :type="type" :min="min" :step="step" :inputmode="inputmode">
		<span :class="$style.suffix"><slot name="suffix"></slot></span>
	</div>
</div>
</template>

<script lang="ts" setup>
defineProps<{ type?: string; min?: number; step?: string | number; inputmode?: 'numeric' | 'decimal' | 'text'; }>();
const model = defineModel<number>({ required: true });
</script>

<style module>
.label { font-size: 0.85em; padding: 0 0 8px 0; }
.box { display: flex; align-items: center; border: solid 1px var(--MI_THEME-divider); border-radius: 6px; padding: 0 12px; height: 38px; }
.input { flex: 1; min-width: 0; border: none; background: none; font: inherit; color: inherit; outline: none; }
.suffix { opacity: 0.75; font-size: 0.9em; }
</style>
