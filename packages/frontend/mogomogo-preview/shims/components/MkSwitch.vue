<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkSwitch の簡易版 -->
<template>
<label :class="$style.root">
	<input v-model="model" type="checkbox" :class="$style.input">
	<span :class="[$style.toggle, { [$style.on]: model }]"><span :class="$style.knob"></span></span>
	<span>
		<span><slot name="label"></slot></span>
		<span :class="$style.caption"><slot name="caption"></slot></span>
	</span>
</label>
</template>

<script lang="ts" setup>
const model = defineModel<boolean>({ required: true });
</script>

<style module>
.root { display: flex; gap: 10px; align-items: flex-start; cursor: pointer; }
.input { position: absolute; opacity: 0; width: 0; height: 0; }
.toggle { flex-shrink: 0; width: 34px; height: 20px; border-radius: 99px; background: var(--MI_THEME-switchBg, #ccc); position: relative; transition: background 0.2s; }
.on { background: var(--MI_THEME-accent); }
.knob { position: absolute; top: 3px; left: 3px; width: 14px; height: 14px; border-radius: 99px; background: #fff; transition: left 0.2s; }
.on .knob { left: 17px; }
.caption { display: block; font-size: 0.85em; opacity: 0.75; margin-top: 4px; }
.caption:empty { display: none; }
</style>
