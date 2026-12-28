/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, defineComponent, h, onBeforeUnmount, onMounted, shallowRef, withDirectives } from 'vue';
import type { App, Component, PropType, ShallowRef } from 'vue';
import type { WidgetName } from '@/widgets/index.js';
import type { Widget, WidgetComponentExpose } from '@/widgets/widget.js';
import type { FormWithDefault, GetFormResultType } from '@/utility/form.js';
import { useWidgetPropsManager } from '@/widgets/widget.js';
import MkContainer from '@/components/MkContainer.vue';
import MkA from '@/components/global/MkA.vue';
import { tooltipDirective } from '@/directives/tooltip.js';
import { i18n } from '@/i18n.js';
import { HoniPlugParts, useHoniPlugScope } from '@/honiplug-scope.js';

// honiplug のプラグインが、ウィジェットを足すための枠
// ホストが持つのは、ウィジェットの一覧に出す名前と、置いた先の枠（ヘッダーのアイコン・タイトル・リンク、「ヘッダーを表示」「高さ」の設定、編集モードでの並べ替え・設定・削除）だけで、中身はプラグインが描画する。何のウィジェットなのかは知らない
// 並べ替え・設定・削除・保存は、本体のウィジェットと同じ仕組み（MkWidgets.vue, widgets/widget.ts）に任せる
// プラグインが読み込まれていないとき、保存済みのウィジェットは、本体が知らない名前のウィジェットと同じく、表示されない（保存された並びからは消えないので、プラグインが戻れば、また表示される）
// 編集モードでは、代わりの枠（何のウィジェットかが分かる箱）になって、削除できる。本体が知らない名前のウィジェットは、編集モードで高さのない要素になり、設定・削除のボタンが次のウィジェットのボタンの下に隠れるため

export type HostWidget = {
	/** プラグインの中で一意な名前。保存されるウィジェットの名前は、ホストが接頭辞とプラグインの id を付ける（`honiplug:<id>:<name>`） */
	name: string;
	/** ウィジェットの一覧・ヘッダー・設定ダイアログに出す名前 */
	title: string;
	icon?: string;
	/** ヘッダーの右に出す、クライアント内のパスへのリンク。title は、ツールチップと読み上げの名前 */
	link?: { path: string; title: string; };
	/** コンテナに描画し、取り外す関数を返す。置かれたウィジェットごと（設定ダイアログのプレビューも）に呼ばれる */
	mount: (container: Element) => () => void;
};

const NAME_PREFIX = 'honiplug:';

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

export type WidgetHandle = {
	/** ウィジェットを出す・隠す。はじめは出ている。隠している間は、ウィジェットの一覧に名前が出ず、置いてあるウィジェットも表示されない（保存された並びからは消えない。編集モードでは、表示されて削除できる） */
	show: (on: boolean) => void;
};

const titles = new Map<string, string>();
/** 代わりの枠を置いた名前。画面を開いた後にプラグインが足したら、枠の中身を本物に替える（登録し直しても、描いた物は替わらない） */
const standIns = new Map<string, ShallowRef<Component | null>>();

// 本体のウィジェットの名前（WidgetName）は、ビルド時に決まる一覧。プラグインが足す名前は、同じ所で同じように扱えるよう、その型として渡す
const registeredNames = shallowRef<WidgetName[]>([]);
const hiddenNames = shallowRef<ReadonlySet<string>>(new Set());

/** プラグインが足したウィジェットのうち、いま出しているものの名前。足された順。本体が、この機能を使えないサーバーでウィジェットを出さないのと同じように、プラグインが隠したウィジェットは、一覧にも置いた先にも出さない（MkWidgets.vue） */
export const pluginWidgetNames = computed<WidgetName[]>(() => registeredNames.value.filter(name => !hiddenNames.value.has(name)));

/** プラグインが足したウィジェットの、表示する名前。プラグインが足した名前でなければ undefined */
export function pluginWidgetTitle(name: string): string | undefined {
	return titles.get(name);
}

function createWidgetComponent(widget: HostWidget, name: WidgetName) {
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
				if (containerEl.value == null) return;
				scope.own(containerEl.value);
				try {
					unmount = widget.mount(containerEl.value);
				} catch (err) {
					console.error('Failed to mount honiplug plugin to a widget:', err);
				}
			});

			onBeforeUnmount(() => {
				unmount?.();
			});

			const link = widget.link;

			return () => h(MkContainer, { style: `height: ${widgetProps.height}px;`, showHeader: widgetProps.showHeader, scrollable: true }, {
				icon: () => h('i', { class: widget.icon ?? 'ti ti-plug' }),
				header: () => widget.title,
				func: ({ buttonStyleClass }: { buttonStyleClass: string; }) => link == null ? null : withDirectives(
					h(MkA, { to: link.path, class: buttonStyleClass, 'aria-label': link.title }, () => h('i', { class: 'ti ti-arrow-right', 'aria-hidden': 'true' })),
					[[tooltipDirective, link.title]],
				),
				default: () => [h('div', { ref: containerEl }), h(HoniPlugParts, { scope })],
			});
		},
	});
}

function createMissingWidgetComponent(name: string, arrived: ShallowRef<Component | null>) {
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

			return () => arrived.value != null ? h(arrived.value, { ref: real, widget: props.widget, onUpdateProps: (value: unknown) => emit('updateProps', value) }) : h(MkContainer, { showHeader: true }, {
				icon: () => h('i', { class: 'ti ti-plug' }),
				header: () => i18n.ts._honiplug.title,
				default: () => h('div', { style: 'padding: 16px; text-align: center; font-size: 0.9em; opacity: 0.7;' }, [
					i18n.ts.unavailable,
					h('div', { style: 'font-size: 0.85em; word-break: break-all;' }, name.slice(NAME_PREFIX.length)),
				]),
			});
		},
	});
}

/** ウィジェットを1つ足す。1 つのプラグインの中では、同じ名前を1度だけ足せる。pluginId は呼ぶ側で形を確かめた物 */
export function registerWidget(app: App, pluginId: string, widget: HostWidget): WidgetHandle {
	// 保存された名前は、プラグインが読み込まれていないとき、要素の名前として使われる（MkWidgets.vue の `widget-${name}`）。要素の名前にできる文字だけを受ける
	if (!/^[A-Za-z0-9_.-]+$/.test(widget.name)) throw new Error('invalid widget name: ' + widget.name);

	const name = `${NAME_PREFIX}${pluginId}:${widget.name}`;
	if (titles.has(name)) throw new Error('widget already registered: ' + widget.name);

	const component = createWidgetComponent(widget, name as WidgetName);
	const standIn = standIns.get(name);
	if (standIn == null) app.component(`widget-${name}`, component);
	else standIn.value = component;
	titles.set(name, widget.title);
	registeredNames.value = [...registeredNames.value, name as WidgetName];

	return {
		show: (on) => {
			if (on !== hiddenNames.value.has(name)) return;
			const next = new Set(hiddenNames.value);
			if (on) next.delete(name);
			else next.add(name);
			hiddenNames.value = next;
		},
	};
}

/** 保存された並びに残っているのに、プラグインが足していないウィジェットに、代わりの枠を用意する（画面を開く直前に呼ぶ） */
export function registerMissingWidgets(app: App, savedNames: readonly string[]): void {
	for (const name of new Set(savedNames)) {
		if (!name.startsWith(NAME_PREFIX) || titles.has(name)) continue;
		const arrived = shallowRef<Component | null>(null);
		standIns.set(name, arrived);
		app.component(`widget-${name}`, createMissingWidgetComponent(name, arrived));
	}
}
