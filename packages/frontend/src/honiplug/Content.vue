<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- While the code of a plugin is not there: why -->
<template>
<XPart v-if="component != null" :component="component" v-bind="$attrs"/>
<MkResult v-else-if="plugin == null" type="empty" :text="i18n.ts.unavailable"/>
<MkResult v-else-if="plugin.state === 'failed' || plugin.state === 'running'" type="error" :text="i18n.ts.cannotLoad">
	<MkButton rounded style="margin: 0 auto;" @click="reload">{{ i18n.ts.reload }}</MkButton>
</MkResult>
<MkLoading v-else/>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import type { Component } from 'vue';
import type { Slots } from 'honiplug-kit/plugin.js';
import XPart from './part.js';
import { loadPlugins } from './plugins.js';
import { pluginOf } from './slots.js';
import MkButton from '@/components/MkButton.vue';
import { i18n } from '@/i18n.js';

defineOptions({ inheritAttrs: false });

const props = defineProps<{
	id: string;
	pick: (slots: Slots) => Component | undefined;
}>();

const plugin = computed(() => pluginOf(props.id));
const component = computed(() => plugin.value == null ? null : props.pick(plugin.value.slots));

// For a visitor, a plugin is loaded where it is opened
void loadPlugins(props.id);

const reload = () => window.location.reload();
</script>
