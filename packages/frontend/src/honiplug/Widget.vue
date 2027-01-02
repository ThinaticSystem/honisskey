<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkContainer :showHeader="widgetProps.showHeader" :style="`height: ${widgetProps.height}px;`" scrollable data-testid="honiplug-widget">
	<template #icon><i :class="plugin == null ? 'ti ti-plug' : iconOf(plugin)"></i></template>
	<template #header>{{ widgetTitle(name) }}</template>
	<template #func="{ buttonStyleClass }">
		<MkA v-if="page != null" v-tooltip="i18n.ts.show" :to="page" :class="buttonStyleClass" :aria-label="i18n.ts.show"><i class="ti ti-arrow-right"></i></MkA>
	</template>

	<XContent :id="item.id" :pick="slots => slots.widgets?.[item.name]"/>
</MkContainer>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import XContent from './Content.vue';
import { parseItemName } from './names.js';
import { iconOf, pluginOf, widgetTitle } from './slots.js';
import type { WidgetComponentEmits, WidgetComponentExpose, WidgetComponentProps } from '@/widgets/widget.js';
import type { WidgetName } from '@/widgets/index.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import MkContainer from '@/components/MkContainer.vue';
import { i18n } from '@/i18n.js';
import { useWidgetPropsManager } from '@/widgets/widget.js';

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

// Unlike those of core, one component is for all the widgets of plugins, so it is told its name
const props = defineProps<WidgetComponentProps<WidgetProps>>();
const emit = defineEmits<WidgetComponentEmits<WidgetProps>>();

const { name } = props.widget as unknown as { name: WidgetName; };
const item = parseItemName(name)!;
const plugin = computed(() => pluginOf(item.id));
const page = computed(() => plugin.value?.client.client.widgets?.find(widget => widget.name === item.name)?.page);

const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

defineExpose<WidgetComponentExpose>({
	name,
	configure,
	id: props.widget?.id ?? null,
});
</script>
