<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- A user in a list, with what can be done with them -->
<template>
<div :class="[$style.root, { [$style.compact]: compact }]">
	<MkAvatar :class="$style.avatar" :user="user" :link="title == null" :preview="!compact"/>

	<component :is="page == null ? 'div' : MkA" :class="$style.body" :to="page">
		<div :class="$style.name"><template v-if="title != null">{{ title }}</template><MkUserName v-else :user="user" nowrap/></div>
		<div v-if="!compact" :class="$style.acct"><MkAcct :user="user"/></div>
		<SurfaceFacts :surface="surface" :content="thing.content" compact/>
	</component>

	<template v-for="{ key, form } in operations" :key="key">
		<SurfaceRange v-if="isRange(form)" :class="$style.range" :surface="surface" :form="form" :label="`${thing.name}: ${form.fields[0].label}`"/>
		<SurfaceRun v-else-if="compact" :class="$style.icon" :surface="surface" :form="form" iconOnly plain rounded small/>
		<SurfaceRun v-else :surface="surface" :form="form" rounded short small/>
	</template>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { isRange, operationsOf } from './offered.js';
import SurfaceFacts from './SurfaceFacts.vue';
import SurfaceRange from './SurfaceRange.vue';
import SurfaceRun from './SurfaceRun.vue';
import type * as Misskey from 'misskey-js';
import type { ThingRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkA from '@/components/global/MkA.vue';
import MkAvatar from '@/components/global/MkAvatar.vue';
import MkUserName from '@/components/global/MkUserName.vue';

const props = defineProps<{
	surface: Surface;
	thing: ThingRequirement;
	user: Misskey.entities.UserLite;
	/** The operations to show. Otherwise all that are on the user */
	only?: string[];
	/** Instead of the name of the user */
	title?: string;
	/** What a press on the text opens */
	page?: string;
	/** With icons for buttons, and only what can be done now */
	compact?: boolean;
}>();

const operations = computed(() => operationsOf(props.surface, props.only, props.thing).filter(({ form }) => !props.compact || form.busy || form.run.enabled));
</script>

<style lang="scss" module>
.root {
	display: flex;
	align-items: center;
	gap: 12px;
}

.avatar {
	flex-shrink: 0;
	width: 46px;
	height: 46px;
	// For what flies from it
	margin-top: 8px;
}

.body {
	flex: 1;
	min-width: 0;
	overflow: hidden;
	color: inherit;
}

.acct {
	font-size: 0.85em;
	opacity: 0.7;
}

.compact {
	gap: 10px;

	.avatar {
		width: 36px;
		height: 36px;
		margin-top: 0;
	}

	.name {
		overflow: hidden;
		font-size: 0.9em;
		font-weight: bold;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
}

.range {
	flex-shrink: 0;
	width: 64px;
}

.icon {
	flex-shrink: 0;
	width: 32px;
	height: 32px;
	padding: 0;
	background: none;
}
</style>
