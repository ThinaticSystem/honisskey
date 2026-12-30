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

		<div v-else-if="pluginSettings.length > 0" class="_gaps_s">
			<FormLink v-for="plugin in pluginSettings" :key="plugin.id" :to="`/settings/honiplug/${plugin.id}`">
				<template #icon><i :class="pluginIconOf(plugin.id) ?? 'ti ti-plug'"></i></template>
				{{ plugin.title }}
			</FormLink>
		</div>

		<MkLoading v-else-if="loading"/>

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
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import { pluginSettings } from '@/honiplug/host/settings.js';
import { pluginIconOf, readPluginsForSettings } from '@/honiplug/launch.js';

const isReading = readPluginsForSettings(null);
const loading = computed(isReading);

definePage(() => ({
	title: 'HoniPlug',
	icon: 'ti ti-plug',
}));
</script>
