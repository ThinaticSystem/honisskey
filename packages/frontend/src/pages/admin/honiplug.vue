<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<MkInfo>{{ i18n.ts._honiplug.restartNote }}</MkInfo>
			<MkLoading v-if="plugins == null && !isFailed"/>
			<MkError v-else-if="plugins == null" @retry="load"/>
			<MkResult v-else-if="plugins.length === 0" type="empty"/>
			<template v-else>
				<XPlugin v-for="plugin in plugins" :key="plugin.id" :plugin="plugin" @changed="load"/>

				<MkFolder v-if="ordered.length > 1">
					<template #icon><i class="ti ti-arrows-sort"></i></template>
					<template #label>{{ i18n.ts._honiplug.order }}</template>
					<template #caption>{{ i18n.ts._honiplug.orderNote }}</template>
					<template #footer>
						<MkButton rounded primary @click="saveOrder"><i class="ti ti-check"></i> {{ i18n.ts.save }}</MkButton>
					</template>

					<MkDraggable v-model="ordered" direction="vertical">
						<template #default="{ item }">
							<div :class="$style.orderItem" data-testid="honiplug-order"><i class="ti ti-menu"></i> {{ titleOf(item) }}</div>
						</template>
					</MkDraggable>
				</MkFolder>
			</template>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { ref, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { titleOf } from './honiplug.words.js';
import XPlugin from './honiplug.plugin.vue';
import MkButton from '@/components/MkButton.vue';
import MkDraggable from '@/components/MkDraggable.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInfo from '@/components/MkInfo.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';
import { definePage } from '@/page.js';
import { misskeyApi } from '@/utility/misskey-api.js';

const plugins = shallowRef<Misskey.entities.HoniPlugForAdmin[] | null>(null);
const ordered = ref<Misskey.entities.HoniPlugForAdmin[]>([]);
const isFailed = ref(false);

async function load(): Promise<void> {
	isFailed.value = false;
	try {
		const list = await misskeyApi('admin/honiplug/list');
		plugins.value = list;
		ordered.value = list.filter(({ manifest }) => manifest != null);
	} catch (err) {
		console.error('HoniPlug: failed to get the list of plugins:', err);
		isFailed.value = true;
	}
}

async function saveOrder(): Promise<void> {
	const changed = ordered.value.flatMap(({ id, order }, i) => order === i ? [] : [{ id, order: i }]);
	await os.promiseDialog(Promise.all(changed.map(change => misskeyApi('admin/honiplug/update', change))));
	await load();
}

void load();

definePage(() => ({
	title: i18n.ts._honiplug.title,
	icon: 'ti ti-plug',
}));
</script>

<style lang="scss" module>
.orderItem {
	padding: 10px 14px;
	cursor: grab;
}
</style>
