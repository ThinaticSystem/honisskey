<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div ref="containerEl"></div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onActivated, onDeactivated, onMounted, onUnmounted, useTemplateRef } from 'vue';
import type { HostPage } from '@/interactive-ui.js';
import { definePage } from '@/page.js';

const props = defineProps<{
	page: HostPage;
}>();

const containerEl = useTemplateRef('containerEl');

let unmount: (() => void) | null = null;

function enter() {
	if (containerEl.value == null || unmount != null) return;
	unmount = props.page.mount(containerEl.value);
}

function leave() {
	unmount?.();
	unmount = null;
}

// KeepAliveされるので、表示されている間だけマウントする
onMounted(enter);
onActivated(enter);
onDeactivated(leave);
onUnmounted(leave);

definePage(() => ({
	title: props.page.title,
	icon: props.page.icon,
}));
</script>
