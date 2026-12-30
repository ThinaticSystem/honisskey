/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

const OUTLINE_WIDTH = 0.25;

/** 操作の絵文字に白いふちを付けるフィルター（OperationButton.vue）を、文書に1つ置く。drop-shadow は、1px 未満のずれが丸められて偏る */
export function placeOutline(): void {
	window.document.body.insertAdjacentHTML('beforeend', `
		<svg width="0" height="0" style="position: absolute; visibility: hidden;" aria-hidden="true">
			<filter id="mogomogo-outline" x="-20%" y="-20%" width="140%" height="140%" color-interpolation-filters="sRGB">
				<feMorphology in="SourceAlpha" operator="dilate" radius="${OUTLINE_WIDTH}" result="outline"/>
				<feFlood flood-color="#fff"/>
				<feComposite in2="outline" operator="in"/>
				<feMerge><feMergeNode/><feMergeNode in="SourceGraphic"/></feMerge>
			</filter>
		</svg>
	`);
}
