<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div ref="containerEl"></div>
		<HoniPlugParts :scope="scope"/>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, useTemplateRef } from 'vue';
import type { HostPage } from '@/honiplug.js';
import { definePage } from '@/page.js';
import { HoniPlugParts, useHoniPlugScope } from '@/honiplug-scope.js';

const props = defineProps<{
	page: HostPage;
}>();

const containerEl = useTemplateRef('containerEl');
const scope = useHoniPlugScope();

let unmount: (() => void) | null = null;

// KeepAliveされている間もマウントしたままにする（戻ったときに読み込み直さない）
onMounted(() => {
	if (containerEl.value == null) return;
	scope.own(containerEl.value);
	unmount = props.page.mount(containerEl.value);
});

onUnmounted(() => {
	unmount?.();
});

definePage(() => ({
	title: props.page.title,
	icon: props.page.icon,
}));
</script>
