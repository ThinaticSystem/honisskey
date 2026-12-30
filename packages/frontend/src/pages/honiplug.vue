<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A page of a plugin. Not found, when the plugin has been disabled since the client was opened -->
<template>
<PageWithHeader v-if="found != null">
	<div class="_spacer" style="--MI_SPACER-w: 800px;">
		<XContent :id="found.plugin.client.id" :key="found.path" :pick="slots => slots.pages?.[found!.path]" :path="path"/>
	</div>
</PageWithHeader>
<XNotFound v-else/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import XNotFound from './not-found.vue';
import XContent from '@/honiplug/Content.vue';
import { plugins } from '@/honiplug/plugins.js';
import { iconOf, pageTitle } from '@/honiplug/slots.js';
import { definePage } from '@/page.js';
import { useRouter } from '@/router.js';

defineProps<{
	/** What is below the declared path. The router makes this component again when it changes */
	rest?: string;
}>();

const path = useRouter().getCurrentFullPath().replace(/[?#].*$/, '');

/** The most specific of the declared ones that this is, or is below */
const found = computed(() => plugins.value
	.flatMap(plugin => (plugin.client.client.pages ?? []).map(page => ({ plugin, path: page.path })))
	.filter(page => path === page.path || path.startsWith(`${page.path}/`))
	.sort((a, b) => b.path.length - a.path.length)
	.at(0));

// The page for what is not found says so itself
definePage(() => found.value == null ? { title: '' } : {
	title: pageTitle(found.value.plugin, found.value.path),
	icon: iconOf(found.value.plugin),
});
</script>
