<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<MkPagination v-if="list != null" :paginator="paginator" :autoLoad="false">
			<template #empty><MkResult type="empty" :text="list.empty ?? undefined"/></template>

			<template #default>
				<div ref="listEl"></div>
			</template>
		</MkPagination>

		<!-- 一覧が表示されていない間もプラグインが動き続けられるよう、コンテナは常にマウントしておく -->
		<Teleport :to="listEl" :disabled="listEl == null">
			<div v-show="list == null || listEl != null" ref="containerEl"></div>
		</Teleport>

		<!-- プラグインに貸したノート。プラグインが置いた要素の中に描画する -->
		<Teleport v-for="lent in lentNotes" :key="lent.id" :to="lent.el">
			<MkNote :note="lent.note" :class="$style.note"/>
		</Teleport>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef } from 'vue';
import * as Misskey from 'misskey-js';
import type { HostLends, HostList, HostPage } from '@/interactive-ui.js';
import type { IPaginator } from '@/utility/paginator.js';
import MkNote from '@/components/MkNote.vue';
import MkPagination from '@/components/MkPagination.vue';
import { definePage } from '@/page.js';
import { genId } from '@/utility/id.js';

const props = defineProps<{
	page: HostPage;
}>();

const containerEl = useTemplateRef('containerEl');
const listEl = useTemplateRef('listEl');

const lentNotes = shallowRef<{ id: string; note: Misskey.entities.Note; el: HTMLElement; }[]>([]);
const list = shallowRef<HostList | null>(null);

// プラグインが伝えてきた一覧の様子を MkPagination が読める形にする
const paginator: IPaginator = {
	// 中身はプラグインが描画するので、空かどうかだけを伝える
	items: computed(() => list.value?.phase === 'shown' ? [{ id: '', createdAt: '' }] : []),
	queuedAheadItemsCount: ref(0),
	fetching: computed(() => list.value?.phase === 'loading'),
	fetchingOlder: computed(() => list.value?.loadingMore === true),
	fetchingNewer: ref(false),
	canFetchOlder: computed(() => list.value?.more === true),
	canFetchNewer: ref(false),
	canSearch: false,
	error: computed(() => list.value?.phase === 'failed'),
	computedParams: null,
	initialId: null,
	initialDate: null,
	initialDirection: 'older',
	noPaging: false,
	searchQuery: ref(null),
	order: ref('newest'),
	init: async () => list.value?.reload(),
	reload: async () => list.value?.reload(),
	fetchOlder: async () => list.value?.loadMore(),
	fetchNewer: async () => {},
	trim: () => {},
	unshiftItems: () => {},
	pushItems: () => {},
	prepend: () => {},
	enqueue: () => {},
	releaseQueue: () => {},
	removeItem: () => {},
	updateItem: () => {},
};

const lends: HostLends = {
	noteElement: (note) => {
		const el = window.document.createElement('div');
		lentNotes.value = [...lentNotes.value, { id: genId(), note, el }];
		return el;
	},
	release: (el) => {
		lentNotes.value = lentNotes.value.filter(x => x.el !== el);
	},
	list: (next) => {
		list.value = next;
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
	list.value = null;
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
