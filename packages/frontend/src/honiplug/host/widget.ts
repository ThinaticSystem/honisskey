/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, shallowReactive, shallowRef } from 'vue';
import type { App, Component, ShallowRef } from 'vue';
import type { WidgetName } from '@/widgets/index.js';
import type { Outcome } from '@/honiplug/outcome.js';
import { createDeclaredWidgetComponent, createMissingWidgetComponent, createWidgetComponent } from '@/honiplug/host/widget-frames.js';

// host.widget: honiplug のプラグインが足すウィジェットの登録（枠の部品は host/widget-frames.ts）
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

export type WidgetHandle = {
	/** ウィジェットを出す・隠す。はじめは出ている。隠している間は、ウィジェットの一覧に名前が出ず、置いてあるウィジェットも表示されない（保存された並びからは消えない。編集モードでは、表示されて削除できる） */
	show: (on: boolean) => void;
};

/** コードを読む前に、宣言だけで出すウィジェット */
export type DeclaredWidget = Readonly<{
	/** プラグインの中の名前 */
	name: string;
	/** 読むたびに呼ぶ（訳語が後から届く） */
	title: () => string;
	icon?: string;
	link: () => { path: string; title: string; } | null;
	/** 一覧と置いた先に出してよいか（ロールの決まり） */
	allowed: () => boolean;
	/** done は、起きたが、この名前は足さなかった */
	state: () => Outcome;
	/** 有効でない時の文 */
	offText: () => string;
	/** 枠が画面に出た（開いた時に読むプラグインは、ここで読み始める） */
	open: () => void;
}>;

const NAME_PREFIX = 'honiplug:';

/** 保存された名前は、プラグインが読み込まれていないとき、要素の名前として使われる（MkWidgets.vue の `widget-${name}`）ので、要素の名前にできる文字だけを受ける */
export const isWidgetName = (name: unknown): name is string => typeof name === 'string' && /^[A-Za-z0-9_.-]+$/.test(name);

const titles = shallowReactive(new Map<string, string>());
/** 宣言だけで出している名前の、題とロールの決まり。コードが足した後は、題はコードの物を使う */
const declaredWidgets = shallowReactive(new Map<string, Readonly<{ title: () => string; allowed: () => boolean; }>>());
/** 代わりの枠を置いた名前。画面を開いた後にプラグインが足したら、枠の中身を本物に替える（登録し直しても、描いた物は替わらない） */
const standIns = new Map<string, ShallowRef<Component | null>>();

// 本体のウィジェットの名前（WidgetName）は、ビルド時に決まる一覧。プラグインが足す名前は、同じ所で同じように扱えるよう、その型として渡す
const registeredNames = shallowRef<WidgetName[]>([]);
const hiddenNames = shallowRef<ReadonlySet<string>>(new Set());

/** プラグインが足したウィジェットのうち、いま出しているものの名前。足された順。本体が、この機能を使えないサーバーでウィジェットを出さないのと同じように、プラグインが隠したウィジェットは、一覧にも置いた先にも出さない（MkWidgets.vue） */
export const pluginWidgetNames = computed<WidgetName[]>(() => registeredNames.value.filter(name => {
	return !hiddenNames.value.has(name) && (declaredWidgets.get(name)?.allowed() ?? true);
}));

/** プラグインが足したウィジェットの、表示する名前。プラグインが足した名前でなければ undefined */
export function pluginWidgetTitle(name: string): string | undefined {
	return titles.get(name) ?? declaredWidgets.get(name)?.title();
}

/** 宣言だけで出すウィジェットを足す。返るのは、一覧から外す関数（コードが同じ名前を足した後は、何もしない） */
export function declareWidget(app: App, pluginId: string, declared: DeclaredWidget): () => void {
	const name = `${NAME_PREFIX}${pluginId}:${declared.name}`;
	if (!standIns.has(name) && !titles.has(name)) {
		const arrived = shallowRef<Component | null>(null);
		standIns.set(name, arrived);
		app.component(`widget-${name}`, createDeclaredWidgetComponent(declared, name as WidgetName, arrived));
	}

	if (!titles.has(name)) {
		declaredWidgets.set(name, { title: declared.title, allowed: declared.allowed });
		if (!registeredNames.value.includes(name as WidgetName)) registeredNames.value = [...registeredNames.value, name as WidgetName];
	}

	return () => {
		if (titles.has(name)) return;
		declaredWidgets.delete(name);
		registeredNames.value = registeredNames.value.filter(x => x !== name);
	};
}

/** ウィジェットを1つ足す。1 つのプラグインの中では、同じ名前を1度だけ足せる。pluginId は呼ぶ側で形を確かめた物 */
export function registerWidget(app: App, pluginId: string, widget: HostWidget): WidgetHandle & {
	remove: (options: Readonly<{ keepDeclared: boolean; }>) => void;
} {
	if (!isWidgetName(widget.name)) throw new Error('invalid widget name: ' + widget.name);

	const name = `${NAME_PREFIX}${pluginId}:${widget.name}`;
	if (titles.has(name)) throw new Error('widget already registered: ' + widget.name);

	const component = createWidgetComponent(widget, name as WidgetName);
	const standIn = standIns.get(name);
	if (standIn == null) app.component(`widget-${name}`, component);
	else standIn.value = component;

	titles.set(name, widget.title);
	if (!registeredNames.value.includes(name as WidgetName)) registeredNames.value = [...registeredNames.value, name as WidgetName];

	return {
		show: (on) => {
			if (on !== hiddenNames.value.has(name)) return;

			const next = new Set(hiddenNames.value);
			if (on) next.delete(name);
			else next.add(name);
			hiddenNames.value = next;
		},

		// 保存された並びには残る。keepDeclared なら、宣言だけで出していた物は、宣言の枠に戻す
		remove: ({ keepDeclared }) => {
			titles.delete(name);
			hiddenNames.value = new Set([...hiddenNames.value].filter(x => x !== name));

			if (keepDeclared && standIn != null && declaredWidgets.has(name)) {
				standIn.value = null;
			} else {
				registeredNames.value = registeredNames.value.filter(x => x !== name);
				declaredWidgets.delete(name);
			}
		},
	};
}

/** 保存された並びに残っているのに、プラグインが足していないウィジェットに、代わりの枠を用意する（画面を開く直前に呼ぶ） */
export function registerMissingWidgets(app: App, savedNames: readonly string[]): void {
	for (const name of new Set(savedNames)) {
		if (!name.startsWith(NAME_PREFIX) || titles.has(name) || standIns.has(name)) continue;
		const arrived = shallowRef<Component | null>(null);
		standIns.set(name, arrived);
		app.component(`widget-${name}`, createMissingWidgetComponent(name, name.slice(NAME_PREFIX.length), arrived));
	}
}
