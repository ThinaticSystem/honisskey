/**
 * Misskey の見た目の部品を、要件に選ぶスタイル。既定のスタイルを元に、状態・値・一覧・項目・もの と、操作のフォームを差し替え（parts.js・course.js）、
 * 状態が 2 つ以上ある面・絵を持つもの（と、それを中身に持つ一覧の項目）・設定の形の操作・操作の実行に、その部品（sections.js・row.js・choice.js・run.js）を当て、
 * どのページにも残る所に置かれた面と、つまみの形の操作に、その部品（persistent.js）を、ホストが描く画面の中の、1 つの「もの」に添えた面に、その部品（attached.js）を、
 * ホストのウィジェットの枠の中に置かれた面に、その部品（widget.js）を、
 * 利用者ごとの設定の面（面の site が settings）に、その部品（settings.js。折りたたみと、中の、スイッチと数の入力）を当てる。
 * 選ぶ条件は、要件の種類と、要件の事実だけ（ものの名前や、状態の名前、操作の名前は、見ない。どの作者の、どの宣言にも、同じ部品が当たる）。
 * Misskey のページの枠の中に、宣言した状態を置くときに使う（組み立てるのは、Misskey プラグイン用のホスト host/misskey.js）。
 * ほかの要件（読むフォームのうち、入力のあるもの、入力、読むフォームの実行、値を返す操作の結果）は、既定の部品のまま（ボタンの見た目だけ、CSS で、Misskey のものにする）。
 * Misskey の語彙（vocabulary.js の絵）は、部品が、要件の extensions から読む（選ぶ条件には、使っていない）。
 * 部品の CSS に「写した本家の決まり」として書いてある file は、本家の packages/frontend/src/ から
 */
import { standard } from 'msie/adapter/dom.parts.js'
import { always, condition, form, item, list, on, part, run, state, style, surface, thing, value } from 'msie/adapter/dom.style.js'
import { ATTACHED_CSS, misskeyAttached } from './attached.js'
import { CHOICE_CSS, misskeyChoice } from './choice.js'
import { COURSE_CSS, misskeyAction } from './course.js'
import { FACE_CSS, isPicture } from './face.js'
import { FOLDER_CSS } from './folder.js'
import { MARK_CSS } from './mark.js'
import { MENU_CSS } from './menu.js'
import { PARTS_CSS, misskeyItem, misskeyList, misskeyState, misskeyThing, misskeyValue } from './parts.js'
import { PERSISTENT_CSS, misskeyPersistent, misskeyRange } from './persistent.js'
import { ROW_CSS, misskeyRow, misskeyRowItem } from './row.js'
import { RUN_CSS, misskeyRun } from './run.js'
import { SECTIONS_CSS, misskeySections } from './sections.js'
import { IN_SETTINGS, SETTINGS_CSS, misskeyNumber, misskeySettingsPanel, misskeySwitch } from './settings.js'
import { TIP_CSS } from './tip.js'
import { WIDGET_CSS, misskeyWidget } from './widget.js'

/** 操作のフォーム（外から読む状態を読むフォームでないもの）。待ち・済んだ印・誤りの窓は、どの操作にも、同じに出す */
const operation = condition([form], (requirement) => requirement.reads === undefined)
/**
 * 設定の形の操作: 入力が、選択肢 1 つだけで、既定の値（いまの値）が分かっていて、確かめも、重みも宣言していない操作。選ぶことが、実行になる
 * （ものを指す入力は、ものの所のフォームでは、入力に数えない）
 */
const setting = condition([form], (requirement) => {
  const [only] = requirement.fields
  return requirement.reads === undefined && requirement.fields.length === 1 && only.control.form === 'choice' && only.control.initial !== null
    && requirement.confirm === undefined && requirement.weight === undefined
})
/**
 * つまみの形の操作: 入力が、範囲（下限と上限）のある数 1 つだけで、指したものの、いまの値から始まり（いまの値の出どころを宣言した入力）、確かめも、重みも宣言していない操作。
 * 動かすことが、実行になる（ものを指す入力は、ものの所のフォームでは、入力に数えない）
 */
const ranged = condition([form], (requirement) => {
  const [only] = requirement.fields
  return requirement.reads === undefined && requirement.fields.length === 1 && only.control.form === 'line' && only.control.current === true
    && only.control.min !== null && only.control.max !== null && requirement.confirm === undefined && requirement.weight === undefined
})
/** どのページにも残る所に置かれた面（小さい箱に、行を並べる。置き場所は、ホストが決める） */
const persistent = condition([surface], (requirement) => requirement.place === 'persistent')
/** ホストが描く画面の中の、1 つの「もの」に添えた面（そのものの、操作の口だけを並べる。置き場所は、ホストが決める） */
const attached = condition([surface], (requirement) => requirement.place === 'attached')
/** ホストのウィジェットの枠の中に置かれた面（題・設定・箱は、ホストの枠が持つ。置き場所の名前は、ホストとの約束 = adapter/misskey.contract.js） */
const widget = condition([surface], (requirement) => requirement.site === 'widget')
/** 利用者ごとの設定の面（置き場所の名前は、アダプターとの約束） */
const settingsPanel = condition([surface], (requirement) => requirement.site === 'settings')

/** 設定の面の中の、入力が 1 つで、確かめを宣言していない操作のフォーム（印は、面の部品が付ける） @param {'boolean' | 'line'} control 入力の形 */
const settingsInput = (control) => condition([form], (requirement) => {
  const [only] = requirement.fields
  return (
    Reflect.get(requirement, 'panel') === IN_SETTINGS &&
    requirement.reads === undefined &&
    requirement.fields.length === 1 &&
    requirement.confirm === undefined &&
    only.control.form === control &&
    (only.control.form !== 'line' || only.control.input === 'integer' || only.control.input === 'number')
  )
})

/** 面に、状態が 2 つ以上ある（節に分ける。1 つだけなら、題は、ホストのページの枠が持つ） */
const severalStates = condition([surface], (requirement) => requirement.children.filter((child) => child.type === 'state').length > 1)
/** 中身に、絵を持つもの（利用者など。行に並べる） */
const pictured = condition([thing], (requirement) => requirement.content.form === 'pairs' && requirement.content.pairs.some(isPicture))
/** 中身が、行（絵を持つもの）の、一覧の項目（フォーカスを止めない。止まるのは、行の中の口） */
const rowItem = condition([item], (requirement) => requirement.content.content.form === 'thing' && requirement.content.content.thing.content.form === 'pairs'
  && requirement.content.content.thing.content.pairs.some(isPicture))
/** 操作の、実行（読むフォームの口では、ないもの）。重み・短い名前・Misskey の語彙の絵・待ちのあいだの見た目は、この部品が出す */
const acting = condition([run], (requirement) => requirement.reads === undefined)

export const misskey = style({
  base: standard,
  // 行の操作の成り行きは、窓（course.js）で出す。行が一覧から消えても、窓は残る
  keepsCourses: true,
  choose: [
    on(surface, persistent, part(surface, misskeyPersistent)),
    on(surface, attached, part(surface, misskeyAttached)),
    on(surface, widget, part(surface, misskeyWidget)),
    on(surface, settingsPanel, part(surface, misskeySettingsPanel)),
    on(surface, severalStates, part(surface, misskeySections)),
    on(state, always, part(state, misskeyState)),
    on(value, always, part(value, misskeyValue)),
    on(list, always, part(list, misskeyList)),
    on(item, rowItem, part(item, misskeyRowItem)),
    on(item, always, part(item, misskeyItem)),
    on(thing, pictured, part(thing, misskeyRow)),
    on(thing, always, part(thing, misskeyThing)),
    on(form, settingsInput('boolean'), part(form, misskeySwitch)),
    on(form, settingsInput('line'), part(form, misskeyNumber)),
    on(form, ranged, part(form, misskeyRange)),
    on(form, setting, part(form, misskeyChoice)),
    on(form, operation, part(form, misskeyAction)),
    on(run, acting, part(run, misskeyRun)),
  ],
  // 同じ重みの決まりは、後の物が勝つ: 口（RUN_CSS）は行（ROW_CSS）の後、メニューの項目の色（TIP_CSS）はメニュー（MENU_CSS）の後
  css: [
    PARTS_CSS, FACE_CSS, MENU_CSS, MARK_CSS, COURSE_CSS, SECTIONS_CSS, TIP_CSS, ROW_CSS, RUN_CSS, CHOICE_CSS,
    FOLDER_CSS, PERSISTENT_CSS, ATTACHED_CSS, WIDGET_CSS, SETTINGS_CSS,
  ].join(''),
})
