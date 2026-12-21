<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<div :class="[$style.root, { [$style.warn]: warn }]"><i :class="warn ? 'ti ti-alert-triangle' : 'ti ti-info-circle'"></i> <slot></slot></div>
</template>

<script lang="ts" setup>
defineProps<{ warn?: boolean; }>();
</script>

<style module>
.root {
	padding: 12px 14px;
	border-radius: var(--MI-radius);
	background: var(--MI_THEME-infoBg);
	font-size: 0.9em;
}

.warn {
	background: var(--MI_THEME-infoWarnBg);
}
</style>
