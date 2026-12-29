/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h, render, shallowRef } from 'vue';
import type { App, VNode } from 'vue';
import type * as Misskey from 'misskey-js';
import MkAvatar from '@/components/global/MkAvatar.vue';
import MkUserName from '@/components/global/MkUserName.vue';
import type { HoniPlugScope } from '@/honiplug-scope.js';
import type { Router } from '@/router.js';
import { createHoniPlugScope, findHoniPlugScope, HoniPlugParts } from '@/honiplug-scope.js';
import { followLink, openLinkMenu } from '@/utility/link-handlers.js';
import { $i } from '@/i.js';

// honiplug のプラグインへ貸す本体の部品。名前は閉じた一覧で、任意の部品の名前や props は受けない

export type PartName = 'avatar' | 'userName';

export type PartProps = {
	userId: string;
	link?: boolean;
	preview?: boolean;
};

export type PartHandle = {
	update: (props: PartProps) => void;
	remove: () => void;
};

const PARTS: Record<PartName, (user: Misskey.entities.UserLite, props: PartProps) => VNode> = {
	// 大きさは呼んだ側の要素が決める。紹介の窓は付けた時の利用者のままなので、利用者が替わったら作り直す
	avatar: (user, { link = false, preview = false }) => h(MkAvatar, { key: `${user.id}:${preview}`, user, link, preview, style: 'width: 100%; height: 100%;' }),
	userName: (user) => h(MkUserName, { user }),
};

/** 1 つのプラグインの分。利用者の控えはプラグインごと */
export function createPartPorts() {
	const known = shallowRef<ReadonlyMap<string, Misskey.entities.UserLite>>(new Map());
	// 自分はプラグインが渡さなくても、ホストが足す
	const userOf = (id: string): Misskey.entities.UserLite | null => ($i != null && $i.id === id ? $i : known.value.get(id) ?? null);

	return {
		/** 呼ぶたびに置き換える（控えが増え続けない） */
		knowUsers: (users: readonly Misskey.entities.UserLite[]): void => {
			known.value = new Map(users.map(user => [user.id, user]));
		},
		/** element の中に部品を描く。知らない利用者か、element に持ち主が無ければ null */
		part: (element: HTMLElement, name: PartName, props: PartProps): PartHandle | null => {
			const owner = findHoniPlugScope(element);
			if (!Object.hasOwn(PARTS, name) || owner == null || userOf(props.userId) == null) return null;

			const current = shallowRef(props);
			const remove = owner.scope.lend(owner.container, element, () => {
				const user = userOf(current.value.userId);
				return user == null ? null : PARTS[name](user, current.value);
			});
			return {
				update: (next) => {
					current.value = next;
				},
				remove,
			};
		},
	};
}

// 残る面は Vue の木の外にあるので、持ち主の部品を 1 つ、本体の app の文脈で描く（router は本体の mainRouter）
let persistentScope: HoniPlugScope | null = null;

export function getPersistentScope(app: App, router: Router): HoniPlugScope {
	if (persistentScope != null) return persistentScope;

	const scope = createHoniPlugScope({ router, behavior: null, inWindow: false });
	const vnode = h(HoniPlugParts, { scope });
	vnode.appContext = app._context;
	render(vnode, window.document.createElement('div'));

	persistentScope = scope;
	return scope;
}

/** 影の木の中のリンクは、メニューを閉じた後の戻し先に本体が選べないので、フォーカスが行き場を失っていればここで戻す */
function refocusLink(link: HTMLAnchorElement): void {
	let active = window.document.activeElement;
	while (active?.shadowRoot?.activeElement != null) active = active.shadowRoot.activeElement;
	for (let node: Node | null = link; active != null && node != null && node !== active; node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null)) {
		if (node === window.document.body) return;
	}
	link.focus({ preventScroll: true });
}

/** 影の木の中の <a> の click と contextmenu を、本体のリンクと同じに扱う。面の外のリンクは fallback の router で開く */
export function openPluginLink(event: MouseEvent, link: HTMLAnchorElement, path: string, fallback: Router): void {
	const context = findHoniPlugScope(link)?.scope.context;
	const router = context?.router ?? fallback;
	if (event.type === 'contextmenu') {
		event.preventDefault();
		event.stopPropagation();
		// 閉じた直後はまだメニューにフォーカスがあるので、外れた後で見る
		void openLinkMenu(event as PointerEvent, path, router).then(() => window.setTimeout(() => refocusLink(link), 0));
		return;
	}
	followLink(event, path, { router, behavior: context?.behavior ?? null, inWindow: context?.inWindow ?? false });
}
