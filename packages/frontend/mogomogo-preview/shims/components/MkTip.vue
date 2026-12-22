<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkTip（ヒントとコツ）の簡易版 -->
<template>
<div v-if="!closed" :class="$style.root" class="_gaps_s">
	<div style="font-weight: bold;"><i class="ti ti-bulb"></i> {{ i18n.ts.tip }}:</div>
	<div><slot></slot></div>
	<div><button class="_button" :class="$style.ok" @click="closed = true"><i class="ti ti-check"></i> {{ i18n.ts.gotIt }}</button></div>
</div>
</template>

<script lang="ts" setup>
import { ref } from 'vue';
import { i18n } from '../i18n.js';
defineProps<{ k: string; }>();
const closed = ref(false);
</script>

<style module>
.root { padding: 16px; font-size: 90%; background: var(--MI_THEME-infoBg); color: var(--MI_THEME-infoFg); border-radius: var(--MI-radius); }
.ok { padding: 6px 14px; border-radius: 99px; font-size: 0.9em; font-weight: bold; color: var(--MI_THEME-fgOnAccent); background: var(--MI_THEME-accent); }
</style>
