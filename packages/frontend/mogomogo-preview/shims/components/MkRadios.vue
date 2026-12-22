<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkRadios の簡易版 -->
<template>
<div>
	<div :class="$style.label"><slot name="label"></slot></div>
	<div :class="$style.body">
		<button
			v-for="option in options"
			:key="String(option.value)"
			class="_button"
			:class="[$style.option, { [$style.checked]: model === option.value }]"
			role="radio"
			:aria-checked="model === option.value"
			@click="model = option.value"
		>
			<span :class="$style.dot"></span> {{ option.label ?? option.value }}
		</button>
	</div>
	<div :class="$style.caption"><slot name="caption"></slot></div>
</div>
</template>

<script lang="ts" setup>
defineProps<{ options: { value: any; label?: string; }[]; }>();
const model = defineModel<any>({ required: true });
</script>

<style module>
.label { font-size: 0.85em; padding: 0 0 8px 0; }
.label:empty, .caption:empty { display: none; }
.body { display: flex; gap: 10px; flex-wrap: wrap; }
.option { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border: solid 1px var(--MI_THEME-divider); border-radius: 6px; }
.checked { background: var(--MI_THEME-accentedBg); color: var(--MI_THEME-accent); border-color: var(--MI_THEME-accentedBg); }
.dot { width: 16px; height: 16px; border-radius: 99px; border: solid 2px var(--MI_THEME-divider); box-sizing: border-box; }
.checked .dot { border: solid 5px var(--MI_THEME-accent); }
.caption { font-size: 0.85em; padding: 8px 0 0 0; opacity: 0.75; }
</style>
