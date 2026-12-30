/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { defineComponent, h, inject, onScopeDispose, render, shallowRef, Teleport } from 'vue';
import type { App, PropType, ShallowRef, VNode } from 'vue';
import type { MkABehavior } from '@/components/global/MkA.vue';
import type { Router } from '@/router.js';
import { DI } from '@/di.js';

// 面の持ち主。プラグインが描く要素を入れる Vue の部品が、置かれた画面の router などを持ち、
// その要素の中に貸した本体の部品を、自分の Vue の木から Teleport で描く
// MkAvatar → host/place.ts → ここ、と読まれるので、ここは本体のほかの module を読まない（本体の部品を読むのは host/parts.ts）

export type HoniPlugContext = {
	router: Router | null;
	behavior: MkABehavior;
	/** ウィンドウの中か */
	inWindow: boolean;
};

type Lent = {
	id: number;
	/** 持ち主が持つ入れ物のうち、この部品が入っている物 */
	container: Node;
	target: Element;
	render: () => VNode | null;
};

export type HoniPlugScope = {
	readonly context: HoniPlugContext;
	readonly parts: Readonly<ShallowRef<readonly Lent[]>>;
	/** この入れ物の中の要素の持ち主になる */
	own: (container: Node) => void;
	/** 入れ物を手放し、その中に貸した部品を全部外す */
	release: (container: Node) => void;
	/** 部品を 1 つ貸す。返るのは、外す関数（2 度呼んでもよい） */
	lend: (container: Node, target: Element, render: () => VNode | null) => () => void;
};

const scopes = new WeakMap<Node, HoniPlugScope>();
let lastId = 0;

function createHoniPlugScope(context: HoniPlugContext): HoniPlugScope & { dispose: () => void; } {
	const parts = shallowRef<readonly Lent[]>([]);
	const owned = new Set<Node>();

	const release = (container: Node): void => {
		if (!owned.delete(container)) return;
		scopes.delete(container);
		parts.value = parts.value.filter(x => x.container !== container);
	};

	const scope = {
		context,
		parts,
		own: (container: Node): void => {
			owned.add(container);
			scopes.set(container, scope);
		},

		release,

		lend: (container: Node, target: Element, render: () => VNode | null): (() => void) => {
			const id = ++lastId;
			parts.value = [...parts.value, { id, container, target, render }];

			return () => {
				if (parts.value.some(x => x.id === id)) parts.value = parts.value.filter(x => x.id !== id);
			};
		},

		dispose: (): void => {
			for (const container of [...owned]) release(container);
		},
	};

	return scope;
}

/** 入れ物を置く Vue の部品の setup で呼ぶ。置かれた画面の router などを引き継ぎ、部品が捨てられる時に全部手放す */
export function useHoniPlugScope(): HoniPlugScope {
	const scope = createHoniPlugScope({
		router: inject(DI.router, null),
		behavior: inject<MkABehavior>('linkNavigationBehavior', null),
		inWindow: inject<boolean>('inWindow', false),
	});
	onScopeDispose(scope.dispose);
	return scope;
}

/** 要素から親へ（影の木の境は host へ）たどって、持ち主を探す。文書に繋がっていなくてもたどれる */
export function findHoniPlugScope(element: Node): { scope: HoniPlugScope; container: Node; } | null {
	for (let node: Node | null = element; node != null; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
		const scope = scopes.get(node);
		if (scope != null) return { scope, container: node };
	}
	return null;
}

/** 入れ物を scope の物にして、プラグインに描かせる。返るのは、外す関数。描くのに失敗したら、どこ（where）かを記録して、何もしない関数を返す */
export function mountInto(scope: HoniPlugScope, container: Element, mount: (container: Element) => () => void, where: string): () => void {
	scope.own(container);
	try {
		return mount(container);
	} catch (err) {
		console.error(`Failed to mount honiplug plugin to ${where}:`, err);
		return () => {};
	}
}

/** 持ち主が貸した部品の並びを描く。持ち主の Vue の部品の中に 1 つ置く */
export const HoniPlugLentParts = defineComponent({
	props: {
		scope: { type: Object as PropType<HoniPlugScope>, required: true },
	},
	setup(props) {
		return () => props.scope.parts.value.map(lent => h(Teleport, { key: lent.id, to: lent.target }, [lent.render()]));
	},
});

let detachedScope: HoniPlugScope | null = null;

/** ページの Vue の木の外にある物（残る面と、閉じても生かしておくタイムラインの窓の中身）の持ち主。1 つを、本体の app の文脈で描く。router は本体の mainRouter */
export function getDetachedScope(app: App, router: Router): HoniPlugScope {
	if (detachedScope != null) return detachedScope;

	const scope = createHoniPlugScope({ router, behavior: null, inWindow: false });
	const vnode = h(HoniPlugLentParts, { scope });
	vnode.appContext = app._context;
	render(vnode, window.document.createElement('div'));

	detachedScope = scope;
	return scope;
}
