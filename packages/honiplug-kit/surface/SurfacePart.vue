<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A state with its operations, or an operation alone. Draws nothing for a state that has no value now -->
<template>
<SurfaceOperation v-if="alone != null" :surface="surface" :form="alone"/>
<template v-else-if="state != null && !isNothing">
	<MkTip v-if="framed && state.purpose != null" :k="tipOf(state.atom)">
		<div class="_gaps_s">
			<div v-for="line in state.purpose.split('\n')" :key="line">{{ line }}</div>
		</div>
	</MkTip>

	<section :class="{ _panel: framed, [$style.framed]: framed }" :aria-label="state.name" :aria-busy="state.loading">
		<h2 v-if="framed" :class="$style.title">{{ state.name }}</h2>

		<div v-if="state.body.type === 'failure'" class="_gaps_s">
			<MkInfo warn>{{ state.body.message }}</MkInfo>
			<div v-if="state.reading != null">
				<MkButton inline @click="surface.submit(state.reading.form)"><i class="ti ti-reload"></i> {{ i18n.ts.retry }}</MkButton>
			</div>
		</div>

		<MkLoading v-else-if="isFirstRead"/>

		<ul v-else-if="state.body.type === 'list'" class="_gaps_s" :class="$style.list">
			<li v-for="{ key, content: { content } } in state.body.items" :key="String(key)">
				<SurfaceUser v-if="userOf(content) != null" :surface="surface" :thing="thingOf(content)!" :user="userOf(content)!" :only="operations"/>
				<SurfaceContent v-else :surface="surface" :content="content"/>
			</li>
		</ul>

		<div v-else :class="$style.single">
			<MkAvatar v-if="user != null" :class="$style.avatar" :user="user"/>
			<div class="_gaps_s" :class="$style.body">
				<SurfaceFacts v-if="user != null" :surface="surface" :content="thing!.content"/>
				<div v-else-if="state.body.content.form === 'empty'" :class="$style.empty">{{ state.body.empty ?? i18n.ts.nothing }}</div>
				<SurfaceContent v-else :surface="surface" :content="thing?.content ?? state.body.content"/>
				<SurfaceOperation v-for="{ key, form } in operationsOf(surface, operations, thing)" :key="key" :surface="surface" :form="form"/>
			</div>
		</div>

		<template v-for="{ toward, form } in state.reading?.more" :key="toward">
			<MkButton v-if="form != null" rounded :aria-disabled="form.busy" @click="surface.submit(form)">{{ i18n.ts.loadMore }}</MkButton>
		</template>
	</section>
</template>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { operationsOf, thingsOf } from './offered.js';
import SurfaceContent from './SurfaceContent.vue';
import SurfaceFacts from './SurfaceFacts.vue';
import SurfaceOperation from './SurfaceOperation.vue';
import SurfaceUser from './SurfaceUser.vue';
import type { Content } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkAvatar from '@/components/global/MkAvatar.vue';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkTip from '@/components/global/MkTip.vue';
import { i18n } from '@/i18n.js';
import { TIPS } from '@/tips.js';

const props = defineProps<{
	surface: Surface;
	/** The state, or the operation */
	name: string;
	/** Which operations go with the state. Otherwise those on what is in it */
	operations?: string[];
	/** In a panel, with its title and its purpose. For a page */
	framed?: boolean;
}>();

const state = computed(() => props.surface.state(props.name));
const alone = computed(() => state.value == null ? props.surface.form(props.name) : null);

const thing = computed(() => state.value?.body.type === 'value' ? thingsOf(state.value)[0] ?? null : null);
const user = computed(() => thing.value == null ? null : props.surface.userOf(thing.value));

const isEmpty = computed(() => state.value?.body.type === 'value' && state.value.body.content.form === 'empty');
const isFirstRead = computed(() => {
	const reading = state.value?.reading;
	return reading != null && reading.auto && reading.phase !== 'loaded' && isEmpty.value;
});
const isNothing = computed(() => isEmpty.value && !isFirstRead.value && !props.surface.has(props.name));

/** Put into the list of the client, so that it is hidden and shown again with the others */
function tipOf(atom: string): typeof TIPS[number] {
	const tip = `honiplug:${props.surface.plugin}:${atom}` as typeof TIPS[number];
	if (!TIPS.includes(tip)) (TIPS as unknown as string[]).push(tip);
	return tip;
}

const thingOf = (content: Content) => content.form === 'thing' ? content.thing : null;
const userOf = (content: Content) => content.form === 'thing' ? props.surface.userOf(content.thing) : null;
</script>

<style lang="scss" module>
.framed {
	padding: 20px;
}

.title {
	margin: 0 0 16px;
	font-size: 1em;
	font-weight: bold;
}

.list {
	margin: 0;
	padding: 0;
	list-style: none;
}

.single {
	display: flex;
	gap: 16px;
	align-items: flex-start;
}

.avatar {
	width: 64px;
	height: 64px;
	margin: 16px 8px 0;
}

.body {
	flex: 1;
	min-width: 0;
}

.empty {
	font-size: 0.9em;
	opacity: 0.8;
}
</style>
