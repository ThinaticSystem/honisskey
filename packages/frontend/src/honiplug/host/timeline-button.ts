/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, defineComponent, h, markRaw, nextTick, onBeforeUnmount, onMounted, shallowReactive, shallowRef, watch } from 'vue';
import type { PropType, ShallowRef } from 'vue';
import type { Outcome } from '@/honiplug/outcome.js';
import type { HoniPlugScope } from '@/honiplug/scope.js';
import type { Tab } from '@/components/global/MkPageHeader.tabs.vue';
import HoniPlugNotReady from '@/components/HoniPlugNotReady.vue';
import MkModal from '@/components/MkModal.vue';
import { WINDOW_ATTRIBUTE } from '@/honiplug/focus-trail.js';
import { coreNavigationKeys, orderPlugins } from '@/honiplug/host/navigation.js';
import { mountInto } from '@/honiplug/scope.js';
import * as os from '@/os.js';
import { mainRouter } from '@/router.js';

// host.timelineButton: honiplug のプラグインが、タイムラインの見出し（チャンネルの右）にボタンを 1 つ置くための枠
// ホストが持つのは、ボタン（絵と名前）と、押すと開く小さな窓だけで、中身はプラグインが描画する。何の窓なのかは知らない
// ボタンは宣言（pluginClients の timelineButton）だけで出る。窓の中身は、code が足すまで待ちの印になる
// 足された中身は、一度描いたら、窓を閉じても生かしておく（本体が控えているページと同じ）。開き直すと同じ物が出る

export type HostTimelineButton = {
	/** 窓の題 */
	title: string;
	/** コンテナに描画し、取り外す関数を返す。窓を閉じても取り外さない */
	mount: (container: Element) => () => void;
};

export type TimelineButtonHandle = {
	/** ボタンを出す・隠す（機能が今は使えない、など） */
	show: (on: boolean) => void;
};

export type DeclaredTimelineButton = Readonly<{
	/** ボタンの名前。読むたびに呼ぶ（訳語が後から届く） */
	title: () => string;
	icon?: string;
	/** 出してよいか（ロールの決まり） */
	allowed: () => boolean;
	/** 管理者が決めた順。決めていなければ undefined */
	order: number | undefined;
	/** ナビの項目を置きたい場所（宣言していれば）。管理の画面の並び順と同じに並べるのに使う */
	before?: string;
	state: () => Outcome;
	/** 窓を開く時（開いた時に読むプラグインは、ここで読み始める） */
	open: () => void;
}>;

type Entry = {
	pluginId: string;
	declared: ShallowRef<DeclaredTimelineButton>;
	button: ShallowRef<(HostTimelineButton & { scope: HoniPlugScope; }) | null>;
	/** プラグインの code が、出す・隠すを決めた値 */
	shown: ShallowRef<boolean>;
	/** 初めて窓を開いた時に作る */
	mounted: { container: HTMLElement; unmount: () => void; } | null;
};

const entries = shallowReactive(new Map<string, Entry>());

/** 出すボタン。並びは、管理の画面の「並び順」が出す順と同じ */
const listed = computed(() => {
	const shown = [...entries.values()].filter(entry => entry.shown.value && entry.declared.value.allowed() && entry.declared.value.state() !== 'off');
	if (shown.length < 2) return shown;

	const order = orderPlugins(shown.map(({ pluginId, declared }) => ({
		pluginId,
		before: declared.value.before,
		order: declared.value.order,
	})), coreNavigationKeys());
	return order.flatMap(id => shown.find(x => x.pluginId === id) ?? []);
});

/** タイムラインの見出しに足すタブ。タイムラインの選択は変えないので、key は持たせない（key があると、押した時に選択が移る） */
export const pluginTimelineTabs = computed(() => listed.value.map(entry => ({
	title: entry.declared.value.title(),
	icon: entry.declared.value.icon ?? 'ti ti-plug',
	iconOnly: true,
	onClick: (ev: PointerEvent) => openWindow(entry, (ev.currentTarget ?? ev.target) as HTMLElement),
})) as Tab[]);

/** 宣言のボタンを足す（呼び直すと、宣言の中身だけを替える） */
export function declareTimelineButton(pluginId: string, declared: DeclaredTimelineButton): void {
	const entry = entries.get(pluginId);
	if (entry != null) entry.declared.value = declared;
	// markRaw: 窓の props として深い reactive に包まれると、中の ref が勝手に外れる
	else entries.set(pluginId, markRaw({
		pluginId,
		declared: shallowRef(declared),
		button: shallowRef(null),
		shown: shallowRef(true),
		mounted: null,
	}));
}

/** 宣言だけのボタンを外す（code が中身を足した後は、何もしない） */
export function removeTimelineButton(pluginId: string): void {
	if (entries.get(pluginId)?.button.value == null) entries.delete(pluginId);
}

/** 宣言したボタンに、窓の中身を足す。宣言の無いプラグインの分は、足せない。scope は、窓の外でも生きる部品の持ち主 */
export function registerTimelineButton(pluginId: string, button: HostTimelineButton, scope: HoniPlugScope): TimelineButtonHandle & { remove: () => void; } {
	const entry = entries.get(pluginId);
	if (entry == null || entry.button.value != null) {
		console.warn('honiplug: ignored a timeline button of plugin:', pluginId);
		return { show: () => {}, remove: () => {} };
	}

	entry.button.value = { ...button, scope };
	return {
		show: (on) => { entry.shown.value = on; },
		// 窓の中身を外して、宣言だけのボタンに戻す（開いている窓は「読み込めない」を出せる）
		remove: () => {
			unmountContent(entry);
			entry.button.value = null;
			entry.shown.value = true;
		},
	};
}

function unmountContent(entry: Entry): void {
	const { mounted, button } = entry;
	if (mounted == null) return;
	entry.mounted = null;

	try {
		mounted.unmount();
	} catch (err) {
		console.error('Failed to unmount honiplug plugin from a timeline window:', err);
	}

	button.value?.scope.release(mounted.container);
	mounted.container.remove();
}

/** 窓の中身の入れ物を parent に置く。初めて開いた時は、置いてから描く（文書に繋がった状態で描かせる） */
function showContent(entry: Entry, parent: HTMLElement): void {
	const button = entry.button.value;
	if (button == null) return;

	if (entry.mounted != null) {
		if (entry.mounted.container.parentNode !== parent) parent.append(entry.mounted.container);
		return;
	}

	const container = window.document.createElement('div');
	parent.append(container);
	entry.mounted = { container, unmount: mountInto(button.scope, container, element => button.mount(element), 'a timeline window') };
}

const XTimelineWindow = defineComponent({
	props: {
		entry: { type: Object as PropType<Entry>, required: true },
		anchorElement: { type: Object as PropType<HTMLElement>, required: true },
	},
	emits: { closed: () => true },
	setup(props, { emit }) {
		const modal = shallowRef<InstanceType<typeof MkModal> | null>(null);
		const frame = shallowRef<HTMLElement | null>(null);
		const body = shallowRef<HTMLElement | null>(null);

		const close = (): void => modal.value?.close();
		/** 窓の上に出たプラグインの確かめや誤りがある間の Esc は、その窓の物 */
		const escape = (): void => {
			if (window.document.querySelector(`[${WINDOW_ATTRIBUTE}]`) == null) close();
		};

		watch([() => props.entry.button.value, body], () => {
			if (body.value != null) showContent(props.entry, body.value);
		}, { flush: 'post' });

		// ボタンが消えたら、窓も閉じる（止まった、許可が無くなった、プラグインが隠した）
		watch(() => entries.get(props.entry.pluginId) !== props.entry || !props.entry.shown.value || !props.entry.declared.value.allowed(), gone => {
			if (gone) close();
		});

		mainRouter.useListener('change', close);
		onMounted(() => {
			void nextTick(() => frame.value?.focus({ preventScroll: true }));
		});

		// 中身は外して取っておく（開き直すと、ここに戻る）
		// 閉じる動きの間にまた開かれていたら、中身はもう次の窓に在るので、触らない
		onBeforeUnmount(() => {
			const container = props.entry.mounted?.container;
			if (container != null && container.parentNode === body.value) container.remove();
		});

		return () => {
			const title = props.entry.button.value?.title ?? props.entry.declared.value.title();
			return h(MkModal, {
				ref: modal,
				anchorElement: props.anchorElement,
				returnFocusTo: props.anchorElement,
				transparentBg: true,
				onClick: close,
				onEsc: escape,
				onClosed: () => emit('closed'),
			}, {
				default: ({ type, maxHeight }: { type: string; maxHeight?: number; }) => h('div', {
					ref: frame,
					class: '_popup _shadow',
					role: 'dialog',
					'aria-label': title,
					tabindex: -1,
					style: [
						'box-sizing: border-box; overflow: auto; overscroll-behavior: contain; text-align: left; outline: none;',
						type === 'drawer' ? 'width: 100%; border-radius: 24px 24px 0 0; padding-bottom: env(safe-area-inset-bottom);' : 'width: min(360px, calc(100vw - 32px));',
						maxHeight == null ? '' : `max-height: ${maxHeight}px;`,
					].join(' '),
				}, [
					h('h2', { style: 'margin: 0; padding: 12px 16px 8px; font-size: 1em;' }, title),
					// 中身の先頭がアバターでも、本体の飾り（絵の大きさの半分まで上へはみ出す）が題に重ならない分だけ、空ける
					h('div', { ref: body, style: 'padding: 24px 12px 12px;' }),
					props.entry.button.value == null ? h(HoniPlugNotReady, { state: props.entry.declared.value.state() }) : null,
				]),
			});
		};
	},
});

function openWindow(entry: Entry, anchorElement: HTMLElement): void {
	entry.declared.value.open();
	const { dispose } = os.popup(XTimelineWindow, { entry, anchorElement }, { closed: () => dispose() });
}
