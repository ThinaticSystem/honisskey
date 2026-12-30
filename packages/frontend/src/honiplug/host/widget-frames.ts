/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, onBeforeUnmount, onMounted, shallowRef, withDirectives } from 'vue';
import type { Component, PropType, ShallowRef, VNodeChild } from 'vue';
import type { DeclaredWidget, HostWidget } from '@/honiplug/host/widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import type { WidgetName } from '@/widgets/index.js';
import type { Widget, WidgetComponentExpose } from '@/widgets/widget.js';
import MkA from '@/components/global/MkA.vue';
import HoniPlugNotReady from '@/components/HoniPlugNotReady.vue';
import MkContainer from '@/components/MkContainer.vue';
import { tooltipDirective } from '@/directives/tooltip.js';
import { HoniPlugLentParts, mountInto, useHoniPlugScope } from '@/honiplug/scope.js';
import { i18n } from '@/i18n.js';
import { useWidgetPropsManager } from '@/widgets/widget.js';

// ウィジェットの枠の部品。どれを、どの名前で登録するかは host/widget.ts が決める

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

/** 枠の見出しの右に出すリンク */
function headerLink(link: Readonly<{ path: string; title: string; }>, buttonStyleClass: string) {
	return withDirectives(
		h(MkA, { to: link.path, class: buttonStyleClass, 'aria-label': link.title }, () => h('i', { class: 'ti ti-arrow-right', 'aria-hidden': 'true' })),
		[[tooltipDirective, link.title]],
	);
}

/** 本体のウィジェットと同じ箱。title は描くたびに読む（訳語が後から届く） */
function frame(
	widgetProps: WidgetProps,
	{ icon, title, link }: { icon?: string; title: () => string; link?: Readonly<{ path: string; title: string; }> | null; },
	body: () => VNodeChild,
) {
	return h(MkContainer, { style: `height: ${widgetProps.height}px;`, showHeader: widgetProps.showHeader, scrollable: true }, {
		icon: () => h('i', { class: icon ?? 'ti ti-plug' }),
		header: () => title(),
		func: ({ buttonStyleClass }: { buttonStyleClass: string; }) => link == null ? null : headerLink(link, buttonStyleClass),
		default: body,
	});
}

/** プラグインの code が足したウィジェット */
export function createWidgetComponent(widget: HostWidget, name: WidgetName) {
	return defineComponent({
		props: {
			widget: { type: Object as PropType<Widget<WidgetProps>>, required: false, default: undefined },
		},
		emits: ['updateProps'],
		setup(props, { emit, expose }) {
			const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

			expose({
				name,
				configure,
				id: props.widget ? props.widget.id : null,
			} satisfies WidgetComponentExpose);

			const containerEl = shallowRef<HTMLElement | null>(null);
			const scope = useHoniPlugScope();
			let unmount: (() => void) | null = null;

			onMounted(() => {
				if (containerEl.value != null) unmount = mountInto(scope, containerEl.value, container => widget.mount(container), 'a widget');
			});

			onBeforeUnmount(() => {
				unmount?.();
			});

			const link = widget.link;

			return () => frame(widgetProps, { icon: widget.icon, title: () => widget.title, link }, () => [
				h('div', { ref: containerEl }),
				h(HoniPlugLentParts, { scope }),
			]);
		},
	});
}

/** 宣言だけで出しているウィジェット。code が足したら、中身を arrived の物に替える */
export function createDeclaredWidgetComponent(declared: DeclaredWidget, name: WidgetName, arrived: ShallowRef<Component | null>) {
	return defineComponent({
		props: {
			widget: { type: Object as PropType<Widget<WidgetProps>>, required: false, default: undefined },
		},
		emits: ['updateProps'],
		setup(props, { emit, expose }) {
			const real = shallowRef<WidgetComponentExpose | null>(null);
			const { widgetProps, configure } = useWidgetPropsManager(name, widgetPropsDef, props, emit);

			expose({
				name,
				configure: () => real.value != null ? real.value.configure() : configure(),
				id: props.widget ? props.widget.id : null,
			} satisfies WidgetComponentExpose);

			onMounted(() => {
				if (arrived.value == null) declared.open();
			});

			return () => {
				if (arrived.value != null) return h(arrived.value, {
					ref: real,
					widget: props.widget,
					onUpdateProps: (value: unknown) => emit('updateProps', value),
				});
				const link = declared.link();
				return frame(widgetProps, { icon: declared.icon, title: declared.title, link }, () => h(HoniPlugNotReady, {
					state: declared.state(),
					offText: declared.offText(),
				}));
			};
		},
	});
}

/** 保存された並びに残っているのに、プラグインが足していないウィジェットの、代わりの枠。label は、何のウィジェットかが分かる名前 */
export function createMissingWidgetComponent(name: string, label: string, arrived: ShallowRef<Component | null>) {
	return defineComponent({
		props: {
			widget: { type: Object as PropType<Widget<Record<string, unknown>>>, required: false, default: undefined },
		},
		emits: ['updateProps'],
		setup(props, { emit, expose }) {
			const real = shallowRef<WidgetComponentExpose | null>(null);

			expose({
				name,
				// 代わりの枠には、設定できるものはない
				configure: () => real.value?.configure(),
				id: props.widget ? props.widget.id : null,
			} satisfies WidgetComponentExpose);

			return () => arrived.value != null ? h(arrived.value, {
				ref: real,
				widget: props.widget,
				onUpdateProps: (value: unknown) => emit('updateProps', value),
			}) : h(MkContainer, { showHeader: true }, {
				icon: () => h('i', { class: 'ti ti-plug' }),
				header: () => i18n.ts._honiplug.title,
				default: () => h('div', { style: 'padding: 16px; text-align: center; font-size: 0.9em; opacity: 0.7;' }, [
					i18n.ts.unavailable,
					h('div', { style: 'font-size: 0.85em; word-break: break-all;' }, label),
				]),
			});
		},
	});
}
