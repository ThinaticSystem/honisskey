/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { h, shallowRef } from 'vue';
import type { VNode } from 'vue';
import type * as Misskey from 'misskey-js';
import MkAvatar from '@/components/global/MkAvatar.vue';
import MkUserName from '@/components/global/MkUserName.vue';
import { findHoniPlugScope } from '@/honiplug/scope.js';
import { $i } from '@/i.js';

// host.part と host.knowUsers: プラグインへ貸す本体の部品。名前は閉じた一覧で、任意の部品の名前や props は受けない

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
export function createParts() {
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
