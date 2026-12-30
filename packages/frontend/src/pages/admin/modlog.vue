<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader :actions="headerActions" :tabs="headerTabs">
	<div class="_spacer" style="--MI_SPACER-w: 900px;">
		<div class="_gaps">
			<MkPaginationControl :paginator="paginator" canFilter>
				<MkSelect v-model="type" :items="typeDef" style="margin: 0; flex: 1;">
					<template #label>{{ i18n.ts.type }}</template>
				</MkSelect>

				<MkInput v-model="moderatorId" style="margin: 0; flex: 1;">
					<template #label>{{ i18n.ts.moderator }}(ID)</template>
				</MkInput>
			</MkPaginationControl>

			<component :is="prefer.s.enablePullToRefresh ? MkPullToRefresh : 'div'" :refresher="() => paginator.reload()">
				<MkLoading v-if="paginator.fetching.value"/>

				<MkError v-else-if="paginator.error.value" @retry="paginator.init()"/>

				<MkTl v-else :events="timeline" groupBy="d">
					<template #left="{ event }">
						<div>
							<MkAvatar :user="event.user" style="width: 26px; height: 26px;"/>
						</div>
					</template>
					<template #right="{ event, timestamp, delta }">
						<div style="margin: 4px 0;">
							<XModLog :key="event.id" :log="event" :pluginWords="pluginWords"/>
						</div>
					</template>
				</MkTl>
			</component>

			<MkButton primary rounded style="margin: 0 auto;" @click="fetchMore">{{ i18n.ts.loadMore }}</MkButton>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, ref, markRaw, onMounted, shallowRef } from 'vue';
import * as Misskey from 'misskey-js';
import XModLog from './modlog.ModLog.vue';
import { loadPluginWords } from './honiplug-words.js';
import type { PluginWords } from './honiplug-words.js';
import MkSelect from '@/components/MkSelect.vue';
import MkInput from '@/components/MkInput.vue';
import MkTl from '@/components/MkTl.vue';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { prefer } from '@/preferences.js';
import { useMkSelect } from '@/composables/use-mkselect.js';
import MkPullToRefresh from '@/components/MkPullToRefresh.vue';
import MkButton from '@/components/MkButton.vue';
import MkPaginationControl from '@/components/MkPaginationControl.vue';
import { Paginator } from '@/utility/paginator.js';
import { pluginText } from '@/honiplug/texts.js';

// プラグインの記録の種類は、言葉が届いてから絞り込みに足す
const pluginWords = shallowRef<ReadonlyMap<string, PluginWords>>(new Map());
const pluginLogTypes = computed(() => [...pluginWords.value].flatMap(([id, words]) => words.logTypes.map(kind => ({
	label: pluginText(words.texts, ['moderationLogTypes', kind]) ?? `${id}:${kind}`,
	value: `${id}:${kind}`,
}))));
loadPluginWords().then(words => { pluginWords.value = words; });

const {
	model: type,
	def: typeDef,
} = useMkSelect({
	items: computed(() => [
		{ label: i18n.ts.all, value: null },
		...Misskey.moderationLogTypes.map(t => ({ label: i18n.ts._moderationLogTypes[t] ?? t, value: t as string })),
		...pluginLogTypes.value,
	]),
	initialValue: null,
});
const moderatorId = ref('');

const paginator = markRaw(new Paginator('admin/show-moderation-logs', {
	limit: 20,
	canFetchDetection: 'limit',
	canSearch: true,
	computedParams: computed(() => ({
		type: type.value as Misskey.entities.ModerationLog['type'] | null,
		userId: moderatorId.value === '' ? null : moderatorId.value,
	})),
}));

paginator.init();

const timeline = computed(() => {
	return paginator.items.value.map(x => ({
		id: x.id,
		timestamp: new Date(x.createdAt).getTime(),
		data: x as Misskey.entities.ModerationLog,
	}));
});

function fetchMore() {
	if (paginator.order.value === 'oldest') {
		paginator.fetchNewer();
	} else {
		paginator.fetchOlder();
	}
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.moderationLogs,
	icon: 'ti ti-list-search',
}));
</script>

