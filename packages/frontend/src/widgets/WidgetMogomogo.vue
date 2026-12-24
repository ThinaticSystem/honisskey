<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :style="`height: ${widgetProps.height}px;`" :showHeader="widgetProps.showHeader" :scrollable="true" class="mkw-mogomogo">
	<template #icon><i class="ti ti-microphone"></i></template>
	<template #header>{{ i18n.ts._widgets.mogomogo }}</template>
	<template #func="{ buttonStyleClass }"><MkA v-tooltip="i18n.ts._mogomogo.mogomogo" to="/mogomogo" :class="buttonStyleClass" :aria-label="i18n.ts._mogomogo.mogomogo"><i class="ti ti-arrow-right" aria-hidden="true"></i></MkA></template>

	<div :class="$style.root">
		<div v-if="!mogomogoEnabled" :class="$style.empty">{{ i18n.ts._mogomogo.disabled }}</div>
		<MkLoading v-else-if="!fetched"/>
		<div v-else-if="users.length === 0" :class="$style.empty">{{ i18n.ts._mogomogo.noMogomogoingUsers }}</div>
		<div v-else :class="$style.users">
			<MkMogomogoUserRow v-for="user in users" :key="user.id" :user="user"/>
		</div>
	</div>
</MkContainer>
</template>

<script lang="ts" setup>
import { useWidgetPropsManager } from './widget.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from './widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import MkMogomogoUserRow from '@/components/MkMogomogoUserRow.vue';
import { i18n } from '@/i18n.js';
import { mogomogoEnabled } from '@/utility/mogomogo/config.js';
import { useMogomogoingUsers } from '@/utility/mogomogo/users.js';

const name = 'mogomogo';

const widgetPropsDef = {
	showHeader: {
		type: 'boolean',
		label: i18n.ts._widgetOptions.showHeader,
		default: true,
	},
	height: {
		type: 'number',
		label: i18n.ts._widgetOptions.height,
		default: 300,
	},
} satisfies FormWithDefault;

type WidgetProps = GetFormResultType<typeof widgetPropsDef>;

const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { widgetProps, configure } = useWidgetPropsManager(name,
	widgetPropsDef,
	props,
	emit,
);

// ページやアイコンの🎶と同じ取得元を使う（置いただけで通信は増えない）
const { users, fetched } = useMogomogoingUsers();

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: props.widget ? props.widget.id : null,
});
</script>

<style lang="scss" module>
.root {
	padding: 4px 16px 16px;
}

.users {
	display: grid;
	gap: 8px;
}

.empty {
	padding-top: 12px;
	font-size: 0.9em;
	opacity: 0.8;
	text-align: center;
}
</style>
