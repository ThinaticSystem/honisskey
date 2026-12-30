<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/honiplug" label="HoniPlug" :keywords="['honiplug', 'plugin', 'addon', 'extension']" icon="ti ti-plug">
	<div class="_gaps_m">
		<MkFeatureBanner icon="/fluent-emoji/1f50c.png" color="#ffbb00">
			<SearchText>{{ i18n.ts._honiplug.settingsBanner }}</SearchText>
		</MkFeatureBanner>

		<MkInfo v-if="isSafeMode" warn>{{ i18n.ts.pluginsAreDisabledBecauseSafeMode }}</MkInfo>
		<div v-else-if="ids.length > 0" class="_gaps_s">
			<FormLink v-for="id in ids" :key="id" :to="`/settings/honiplug/${id}`">
				<template #icon><i :class="iconOf(pluginOf(id)!)"></i></template>
				{{ titleOf(id) }}
			</FormLink>
		</div>
		<MkLoading v-else-if="plugins.some(plugin => plugin.state === 'loading')"/>
		<MkResult v-else type="empty"/>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { isSafeMode } from '@@/js/config.js';
import FormLink from '@/components/form/link.vue';
import MkFeatureBanner from '@/components/MkFeatureBanner.vue';
import MkInfo from '@/components/MkInfo.vue';
import { plugins } from '@/honiplug/plugins.js';
import { filled, iconOf, pluginOf } from '@/honiplug/slots.js';
import { titleOf } from '@/honiplug/words.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';

const ids = computed(() => filled('settings').map(({ id }) => id));

definePage(() => ({
	title: 'HoniPlug',
	icon: 'ti ti-plug',
}));
</script>
