<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<div ref="containerEl"></div>

		<!-- プラグインに貸したノート。プラグインが置いた要素の中に描画する -->
		<Teleport v-for="lent in lentNotes" :key="lent.id" :to="lent.el">
			<MkNote :note="lent.note" :class="$style.note"/>
		</Teleport>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { onMounted, onUnmounted, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { HostLends, HostPage } from '@/interactive-ui.js';
import MkNote from '@/components/MkNote.vue';
import { definePage } from '@/page.js';
import { genId } from '@/utility/id.js';

const props = defineProps<{
	page: HostPage;
}>();

const containerEl = useTemplateRef('containerEl');

const lentNotes = shallowRef<{ id: string; note: Misskey.entities.Note; el: HTMLElement; }[]>([]);

const lends: HostLends = {
	noteElement: (note) => {
		const el = window.document.createElement('div');
		lentNotes.value = [...lentNotes.value, { id: genId(), note, el }];
		return el;
	},
	release: (el) => {
		lentNotes.value = lentNotes.value.filter(x => x.el !== el);
	},
};

let unmount: (() => void) | null = null;

// KeepAliveされている間もマウントしたままにする（戻ったときに読み込み直さない）
onMounted(() => {
	if (containerEl.value == null) return;
	unmount = props.page.mount(containerEl.value, lends);
});

onUnmounted(() => {
	unmount?.();
	lentNotes.value = [];
});

definePage(() => ({
	title: props.page.title,
	icon: props.page.icon,
}));
</script>

<style lang="scss" module>
.note {
	background: var(--MI_THEME-panel);
	border-radius: var(--MI-radius);
}
</style>
