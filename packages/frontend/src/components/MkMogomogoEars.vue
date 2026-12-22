<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 聞き耳のアイコン。立てている（KT）のが🐰、畳んでいる（kt）のが🐶 -->
<template>
<MkEmoji :class="$style.root" :emoji="folded ? '🐶' : '🐰'" aria-hidden="true"/>
</template>

<script lang="ts" setup>
defineProps<{
	/** 耳を畳んだ姿（kt）にする */
	folded?: boolean;
}>();
</script>

<style lang="scss" module>
.root {
	height: 1.25em;
	vertical-align: -0.25em;
	pointer-events: none;
}
</style>
