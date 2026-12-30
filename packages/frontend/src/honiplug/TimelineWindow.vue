<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModal ref="modal" v-slot="{ type, maxHeight }" :anchorElement="anchorElement" :returnFocusTo="anchorElement" transparentBg @click="modal?.close()" @esc="modal?.close()" @closed="emit('closed')">
	<div ref="frame" class="_popup _shadow" :class="[$style.root, { [$style.drawer]: type === 'drawer' }]" :style="{ maxHeight: maxHeight ? `${maxHeight}px` : undefined }" role="dialog" :aria-label="timelineButtonTitle(id)" tabindex="-1">
		<h2 :class="$style.title">{{ timelineButtonTitle(id) }}</h2>
		<XContent :id="id" :pick="slots => slots.timelineButton"/>
	</div>
</MkModal>
</template>

<script lang="ts" setup>
import { nextTick, onMounted, useTemplateRef, watch } from 'vue';
import XContent from './Content.vue';
import { pluginOf, timelineButtonTitle } from './slots.js';
import MkModal from '@/components/MkModal.vue';
import { useRouter } from '@/router.js';

const props = defineProps<{
	id: string;
	anchorElement: HTMLElement;
}>();

const emit = defineEmits<{
	(ev: 'closed'): void;
}>();

const modal = useTemplateRef('modal');
const frame = useTemplateRef('frame');

onMounted(() => nextTick(() => frame.value?.focus({ preventScroll: true })));

useRouter().useListener('change', () => modal.value?.close());
watch(() => pluginOf(props.id), plugin => { if (plugin == null) modal.value?.close(); });
</script>

<style lang="scss" module>
.root {
	box-sizing: border-box;
	width: min(360px, calc(100vw - 32px));
	padding: 16px;
	overflow: auto;
	overscroll-behavior: contain;
	text-align: left;
	outline: none;
}

.drawer {
	width: 100%;
	padding-bottom: max(16px, env(safe-area-inset-bottom));
	border-radius: 24px 24px 0 0;
}

.title {
	margin: 0 0 16px;
	font-size: 1em;
}
</style>
