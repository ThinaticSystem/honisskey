/**
 * 素の DOM の部品（parts.js）を、要件に選ぶスタイル。既定のスタイルを元に、区画と実行を差し替える。
 * 部品のクラスは、宣言に、関数のまま渡す（mount のときに、レンダラーが呼んで、tag の名前で定義する）。
 * NOTE: 名前（plain）は仮
 */
import { standard } from '../../adapter/dom.parts.js'
import { always, on, part, run, style, zone } from '../../adapter/dom.style.js'
import { PLAIN_ZONE_CSS, plainRunElement, plainZoneElement } from './parts.js'

export const plainZone = part(zone, { tag: 'msie-plain-zone', css: PLAIN_ZONE_CSS, element: plainZoneElement })
export const plainRun = part(run, { tag: 'msie-plain-run', element: plainRunElement })

/** 区画と実行を、素の DOM の部品にしたスタイル */
export const plain = style({ base: standard, choose: [on(zone, always, plainZone), on(run, always, plainRun)] })
