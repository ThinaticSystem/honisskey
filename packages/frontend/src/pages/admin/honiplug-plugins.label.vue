<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
{{ title }}<span v-if="required" :class="$style.required">{{ i18n.ts._honiplug.required }}</span>
<span v-if="modified" class="_modified">{{ i18n.ts.modified }}</span>
</template>

<script lang="ts" setup>
import { i18n } from '@/i18n.js';

// 設定の欄の題（honiplug-plugins.field.vue）

defineProps<{
	title: string;
	required: boolean;
	modified?: boolean;
}>();
</script>

<style lang="scss" module>
.required {
	margin-left: 0.5em;
	color: var(--MI_THEME-warn);
}
</style>
