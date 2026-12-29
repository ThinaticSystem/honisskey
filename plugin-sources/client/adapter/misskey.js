/**
 * Misskey プラグインのアダプター。本家の画面の差し込み口（ノートのメニュー、ページ、ナビゲーション、どのページにも残る面、名前つきの置き場所、ウィジェット、
 * タイムラインの見出しのボタン、利用者ごとの設定、知らせ）へ、定義を出す。呼び出し元の種類は person。題材を知らない。
 * どの状態をどの経路に出すか、どの操作にどの絵を付けるかは、このアダプター宛ての設定（MisskeyPluginSettings）で受ける。描き方は、差し込み口ごとに、その関数の説明に書く。
 * ホストとの約束（ホストの口の形）は misskey.contract.js。ホストの口は、組み立てのときに受け取る（持つのは、ホストの実行ファイル host/misskey.js）。
 */
import { exclusiveSetsOf, holdersOf, instancesOf, shapeOf, subjectOf, unwrap, weight } from 'msie'
import { MARKED } from 'msie/adapter/dom.contract.js'
import { dom } from 'msie/adapter/dom.js'

/**
 * @typedef {import('msie/core/app.js').Definition} Definition
 * @typedef {import('msie/core/app.js').Session} Session
 * @typedef {import('msie/core/app.js').Caller} Caller
 * @typedef {import('msie/core/app.js').View} View
 * @typedef {import('msie/core/app.js').ElementError} ElementError
 * @typedef {import('./misskey.contract.js').MisskeyHost} MisskeyHost
 * @typedef {import('./misskey.contract.js').ProvideNoteMenu} ProvideNoteMenu
 * @typedef {import('./misskey.contract.js').MenuEntry} MenuEntry
 * @typedef {import('./misskey.contract.js').HostPage} HostPage
 * @typedef {import('./misskey.contract.js').Failure} Failure
 * @typedef {import('./misskey.contract.js').HostUser} HostUser
 * @typedef {import('msie/core/shape.js').Shape} Shape
 * @typedef {{ readonly extensions?: import('msie/core/app.js').Extensions }} Marked 項目に付いた、レンダラーの語彙の印（語彙の名前 → 鍵 → 値）。ここは、中身を読まない
 */

/**
 * @typedef {{ path: string, state?: string, title?: string, icon?: string }} PageSettings
 *   path は、経路。state は、そのページに描く状態の名前（題は、その状態の表示名）。省くと、定義の全体を描き、題は、title に書く。
 *   icon は、ページの枠に出す絵（本家の書体のクラス名）
 * @typedef {{ indicated?: Readonly<Record<string, string>>, operations?: readonly string[] }} NavigationSettings
 *   ナビゲーションに、ページへ移る項目を足す（page の設定が要る）。indicated は、項目の印。状態の名前から、その値（一覧なら、その項目）の、真偽の項目の名前へ。
 *   どれかが真のあいだ、印が付く。
 *   operations は、項目を出す条件。操作の名前の並び。そのどれかが、いまの利用者に許されているあいだだけ、項目を出す（どの操作も、実行条件が、呼び出し元のせいで偽 = 断りの種類が not_permitted なら、隠す。
 *   確かめるのは、実行条件だけで、指す先は、見ない。通信もしない）。省くと、この条件は無い。
 *   項目は、ページに描く状態の全部が、作者の、同じ出どころの断りで読めないと分かっているあいだ、隠す（機能の全体が、いまは使えない。ページは、その知らせ 1 つになる）。
 *   分かるのは、印のために読んだ状態と、ページが読んだ状態から（項目を隠すためだけには、読まない）
 * @typedef {Readonly<Record<string, { icon?: string, achievement?: string }>>} NoteMenuSettings
 *   操作の名前から、その操作の項目に添えるものへ。ここに名前のある操作が入っている、排他な操作の組だけを、メニューに出す。
 *   icon は、項目の絵。achievement は、押されたときに、操作の前に、ホストに付けさせる実績の名前。項目の文言は、操作の表示名
 * @typedef {{ title: string, states: readonly string[], operations?: readonly string[], only?: readonly string[] }} PersistentSettings
 *   どのページにも残る面。title は、面の名前（名前の付いた区画になる）。states は、その面に描く状態の名前（書いた順）。値を持たない状態（null・0 件）は、何も描かれず、
 *   どの状態も、値を持たないあいだ、面は、消える。operations は、その面に置く操作の名前（その状態が含むものの操作のうち、ここに書いたものだけを、書いた順に置く。省くと、全部を、宣言の順に）。
 *   ここに書いた状態は、定義の全体を描くページ（page.state を書いていないページ）には、描かない。only は、この面にだけ置く操作（operations のうち）。
 *   同じ「もの」が出る、ページとウィジェットの行には、置かない
 * @typedef {Readonly<Record<string, string>>} AvatarMarkSettings
 *   アバターの印。状態の名前から、その値の中の「もの」の、真偽の項目の名前へ。その項目が真の「もの」の、見分ける値と、同じ id の利用者のアバター（ホストが描くもの）に、
 *   その項目に付けた、レンダラーの語彙の印（Misskey の語彙なら avatarMark）を、描かせる。項目は、語彙の印を持つ、真偽の項目
 * @typedef {{ operation: string, input: string, state: string }} SeenSettings
 *   ホストがその置き場所に利用者を出したら呼ぶ操作（operation。入力 input に、ホストの利用者の形のまま渡す。同じ利用者の形では 1 回）と、その操作が変える状態（state。指される「もの」の一覧。
 *   調べた分だけを持ち、面にもページにも描かない。state の「もの」は、この置き場所の操作の指し先になる）
 * @typedef {{ operations?: readonly string[], page?: string, seen?: SeenSettings }} UserActionsSettings
 *   利用者の頭の操作。本家の画面の、利用者のページの頭と、利用者の小窓（「…」とフォローの口の並び）に出すもの。
 *   operations は、利用者を指す操作の名前（どれも、同じ「もの」を 1 つ指す操作。その「もの」の、見分ける値が、利用者の id）。その利用者を、いま指せる操作が在るときだけ、その口を、書いた順に出す
 *   （排他な操作の組は、いまの側だけ。だれも指せない利用者の所には、何も出ず、場所も取らない）。
 *   page は、状態の名前。その状態の値の「もの」の、見分ける値と、同じ id の利用者（自分のこと）のページの頭に、ページ（page の設定）へのリンクを出す
 *   （題と絵は、ページのもの。説明は、その状態の表示名。状態を読めないあいだ = 断られた利用者には、出ない）。小窓には、出さない。page の設定が要る
 * @typedef {{ operations: readonly string[], seen?: SeenSettings, only?: readonly string[] }} AdminUserActionsSettings
 *   only は、この置き場所の口の指す先のためだけの状態（ページには描かない。persistent.only と同じ）
 *   管理の、利用者のページの操作。本家の画面の、管理の利用者のページの「モデレーション」（凍結のスイッチの下）に出すもの。
 *   operations は、利用者を指す操作の名前（userActions.operations と、同じ決まり: 同じ「もの」を 1 つ指す操作で、見分ける値が、利用者の id。その利用者を、いま指せる操作が在るときだけ、その口を、書いた順に出す。
 *   呼び出し元に許されていない操作の口は、出ない = どの操作も許されていない利用者の画面には、何も出ず、場所も取らない）
 * @typedef {{ state: string, icon?: string }} WidgetSettings
 *   ウィジェット。state は、ウィジェットにする状態の名前（題は、その状態の表示名）。icon は、題の帯の絵（本家の書体のクラス名）。
 *   page の設定が在れば、題の帯の右に、ページへのリンクを出す（名前は、ページの題）。
 *   ウィジェットは、その状態が、作者の「いまは通らない」の断り（機能が、いまは使えない。サーバーで無効、など）で読めないと分かっているあいだと、
 *   いまの利用者に、読むことが許されていないあいだ（読める条件が、呼び出し元のせいで偽）、隠す（ウィジェットの一覧にも、置いた先にも、出ない）。
 *   分かるために、登録のときに、その状態を 1 度読む（印のための読みと、分け合う）。ログインしていなければ、読まない（隠しもしない）
 * @typedef {{ status?: { state: string, operations: readonly string[] }, alert?: { state: string }, toast?: { state: string }, question?: { state: string,
 *   accept: string, decline: string }, ask?: { operations: readonly string[], reason: string, when: Readonly<Record<string, string>> } }} NotificationSettings
 *   端末の知らせ。status は、出し続ける通知（state は、知らせと同じ形の状態。operations は、ボタンにする操作の名前。書いた順）。alert.state は、知らせにする状態（値は「もの」1 つか null。そのものは、呼び名と、itemprop.content の文字の項目を持つ）。
 *   toast.state は、画面の中だけで知らせる状態（値は「もの」1 つか null。itemprop.content の文字の項目を持つ。呼び名は、無くてよい）。
 *   question は、画面の外で起きたことを問う確かめの窓（state は知らせと同じ形で、呼び名が題。値の見分ける値が替わると窓を開き、値が無くなると閉じる。accept は実行する口の操作、decline はやめる口（Esc・窓の外も）の操作。
 *   口の名前は、操作の表示名。ものを指す操作は、指せるものが 1 つのときに、それを指す。accept がものを指さなければ、定義の全体を描くページには描かない。失敗は、誤りの窓にする）。
 *   ask は、許可を求める時（operations の操作を面で始める前）と、わけの文（reason）と、求める条件（when。状態の名前から、項目の名前へ。どれかが値を持って真なら求める）
 * @typedef {{ page?: PageSettings, noteMenu?: NoteMenuSettings, navigation?: NavigationSettings, persistent?: PersistentSettings, avatarMark?:
 *   AvatarMarkSettings,
 *   userActions?: UserActionsSettings, adminUserActions?: AdminUserActionsSettings, widget?: WidgetSettings, timelineButton?: { state: string }, settings?:
 *   readonly string[],
 *   notification?: NotificationSettings }} MisskeyPluginSettings
 *   このアダプター宛ての設定。書いていない差し込み口へは、何も出さない。
 *   settings は、利用者ごとの設定の面に描く状態の名前（書いた順）。状態 1 つが、設定 1 組（折りたたみ 1 つ）で、変える操作は、そのものに結ぶ。
 *   値の無い状態（null = この端末では使えない設定、など）は、何も描かれない
 * @typedef {{ name: 'misskeyPlugin', available: () => boolean, mount: (definition: Definition, settings?: MisskeyPluginSettings) => void }}
 *   MisskeyPluginAdapter
 * @typedef {{ operation: string, subject: { field: string, id: string }, refs: Record<string, string> }} Side
 *   排他な操作の組の、片方の側。操作の名前と、指したノート（入力の名前と、ノートの id）と、それを入れた入力
 * @typedef {import('msie/adapter/dom.js').Following} Following
 * @typedef {{ site: string, path: string, title: string, icon?: string, hint: string }} PageLink
 *   ページへのリンクの記述。site は、置き場所の名前。path は、経路。title と icon は、ページの題と絵。hint は、説明（吹き出し）
 * @typedef {{ style?: import('msie/adapter/dom.style.js').Style, follow?: (following: Following) => void, avatarMark?: (container: Element, marked: readonly
 *   Marked[]) => () => void,
 *   pageLink?: (container: Element, link: PageLink) => () => void, notifier?: import('../kit/misskey/notification.js').Notifier }} Assembly
 *   組み立てる側が渡すもの。style は、ページと、成り行きを描くスタイル（ホストの見た目の部品を選ぶもの）。省くと、dom アダプターの既定のスタイル。
 *   follow は、メニューで始められた操作を実行して、成り行き（待ち・結果・失敗）を描くポート。すぐ戻る。省くと、dom アダプターの follow で、文書の body に描く。
 *   avatarMark は、ホストが描くアバターの上の、置く先の要素に、印を描くポート。marked は、その利用者について、真になっている項目の、語彙の印。返るのは、外す関数。
 *   省くと、アバターには、何も描かない（置き場所へも、登録しない）。
 *   pageLink は、名前つきの置き場所の、置く先の要素の頭に、ページへのリンクを足すポート。返るのは、外す関数。省くと、リンクは、描かない。
 *   notifier は、端末の知らせと、許可の求めのポート。省くと、設定 notification は、確かめるだけで、何もしない
 * @typedef {{ prepare: () => void, follow: (following: Following) => void }} Course
 *   成り行きを描くポートと、その支度。prepare は、メニューを組み立てるたびに呼ぶ（押される前に、描く部品を、読み込んでおく。押してから、窓が出るまでを、待たせないため）
 */

/** どちらの側の操作を出すかを、読んだあとも決められなかったときの失敗 */
const UNDECIDED = Object.freeze({ code: 'failed', message: 'どちらの操作を出すかを、決められません' })

/**
 * @param {MisskeyHost} host ホストの口
 * @param {Assembly} [assembly] 組み立てる側が渡すもの
 * @returns {MisskeyPluginAdapter}
 *   mount は、設定に page があれば、ホストの page へ、noteMenu があれば、ホストの noteMenu へ、widget があれば、ホストの widget へ、登録する。
 *   設定に書いた状態か操作の名前が、定義に無ければ、投げる
 */
export function misskeyPlugin(host, assembly = {}) {
  /** @returns {Caller} いまの利用者。ログインしていなければ、身元なし */
  const person = () => ({ kind: 'person', client: null, identity: host.user()?.id ?? null })
  const course = assembly.follow === undefined ? courseInDocument(assembly.style) : { prepare: () => {}, follow: assembly.follow }
  const markAvatars = avatarMarksOn(host, assembly.avatarMark)
  return {
    name: 'misskeyPlugin',
    // ホストの口を受け取っているので、動ける。文書（DOM）が要るのは、ホストが、ページの置く先の要素を渡したときだけ
    available: () => true,
    mount: (
      definition,
      { page, noteMenu, navigation, persistent, avatarMark, userActions, adminUserActions, widget, timelineButton, settings, notification } = {},
    ) => {
      const views = definition.connect(person()).describe()
      const watch = watcherOf(definition, person())
      // 面に出す定義は、許可の求めを、操作の前に挟む（ほかは、定義のまま）
      const surfaced = askingFirst(views, notification?.ask, assembly.notifier)
      // ほかの面に描くもの。設定の面の分は、状態だけでなく、それだけを指す操作も外す（残すと、指す先を選ぶフォームとして、ページに出る）
      // 知らせと通知にする状態と、そのボタンだけの操作（ものを指さない操作）は、知らせるためのもので、面には描かない
      const buttons = (notification?.status?.operations ?? []).filter((name) =>
        views.some((view) => view.type === 'operation' && view.name === name && subjectOf(view) === null),
      )
      // 問いの状態と、問いだけの操作・利用者を出した時の調べの操作と状態も、面には描かない
      const asked = notification?.question
      const unseen = [userActions?.seen, adminUserActions?.seen].flatMap((seen) => (seen === undefined ? [] : [seen.operation, seen.state]))
      const answers =
        asked === undefined
          ? []
          : [asked.accept, asked.decline].filter((name) => views.some((view) => view.type === 'operation' && view.name === name && subjectOf(view) === null))
      const notified = [
        ...[notification?.alert?.state, notification?.status?.state, notification?.toast?.state, asked?.state].flatMap((name) =>
          name === undefined ? [] : [name],
        ),
        ...buttons,
        ...answers,
        ...unseen,
      ]
      const apart = [
        ...(persistent?.states ?? []),
        ...(persistent?.only ?? []),
        ...(adminUserActions?.only ?? []),
        ...notified,
        ...(settings === undefined ? [] : settingsOf(definition, views, settings, person, assembly, host)),
      ]
      const shown = page === undefined ? null : pageOf(definition, views, page, () => person().identity, assembly, host, apart, surfaced)
      if (persistent !== undefined) persistentOf(definition, views, persistent, person, assembly, host, surfaced)
      const notifier = assembly.notifier
      if (notification?.alert !== undefined) {
        const tag = `honiplug:${definition.name}.${notification.alert.state}`
        watchNotice(
          definition,
          views,
          'alert',
          notification.alert,
          person(),
          watch,
          notifier &&
            ((content) => {
              notifier.alert({ tag, group: definition.name, ...content })
            }),
        )
      }
      if (notification?.toast !== undefined) {
        watchNotice(
          definition,
          views,
          'toast',
          notification.toast,
          person(),
          watch,
          notifier &&
            (({ title, body, spoken }) => {
              notifier.tell(title === null ? body : `${title} ${body}`, spoken)
            }),
        )
      }
      if (notification?.status !== undefined) watchPinned(definition, views, notification.status, person(), watch, assembly.notifier)
      if (asked !== undefined) watchQuestion(definition, views, asked, person(), watch, assembly.notifier)
      if (shown !== null) host.page(shown)
      if (noteMenu !== undefined) host.noteMenu(noteMenuOf(definition, views, noteMenu, host, person, course))
      if (navigation !== undefined) {
        if (shown === null) throw new Error(`設定 navigation には、page の設定が要ります（定義 ${definition.name}。項目の行き先は、ページです）`)
        const { path, title, icon } = shown
        const handle = host.navigation({ path, title, ...(icon === undefined ? {} : { icon }) })
        // ページに、節として描かれる状態（ものの、別の形を読む状態は、ものの所で、要るときに読まれるので、数えない）
        const drawn = (page?.state === undefined ? views.filter((view) => !apart.includes(view.name)) : regionOf(views, [page.state])).flatMap((view) =>
          view.type === 'state' && view.external?.of == null ? [view.name] : [],
        )
        watchNavigation(definition, views, { indicated: navigation.indicated ?? {}, operations: navigation.operations ?? [], drawn }, person(), handle, watch)
      }
      if (avatarMark !== undefined) watchAvatarMarks(definition, views, avatarMark, person(), watch, markAvatars)
      /** 調べを済ませた利用者の形（置き場所の組をまたいで、1 回） */
      const looked = new WeakSet()
      if (userActions !== undefined) userActionsOf(definition, views, userActions, person(), watch, assembly, host, shown, USER_SITES, looked)
      if (adminUserActions !== undefined) userActionsOf(definition, views, adminUserActions, person(), watch, assembly, host, shown, ADMIN_USER_SITES, looked)
      if (widget !== undefined) {
        const handle = host.widget(widgetOf(definition, views, widget, () => person().identity, assembly, host, shown, surfaced, persistent?.only ?? []))
        watchWidget(widget, person(), handle, watch)
      }
      // この口の無いホストでは、置かない
      if (timelineButton !== undefined && host.timelineButton !== undefined && person().identity !== null) {
        const handle = host.timelineButton(
          timelineButtonOf(definition, views, timelineButton, () => person().identity, assembly, host, surfaced, persistent?.only ?? []),
        )
        watchWidget(timelineButton, person(), handle, watch)
      }
    },
  }
}

/**
 * 始められた操作の成り行きを、文書の body に置いた面に描くポートを作る。面は、1 つだけ持つ（次の操作が始まったら、前の面は外す。
 * 窓は、開いているあいだ、ほかを押せなくするので、前の窓が閉じる前に、次が始まることは、画面からは起きない）。
 * @param {import('msie/adapter/dom.style.js').Style} [style]
 * @returns {Course}
 */
function courseInDocument(style) {
  /** @type {HTMLElement | null} */
  let holder = null
  /** @type {Promise<void> | null} 部品の定義。メニューが、初めて組み立てられたときに、始める */
  let prepared = null
  const adapter = () => dom({ container: holder, ...(style === undefined ? {} : { style }) })
  return {
    // NOTE: 部品の読み込みは、待たない。読めなければ、follow が、同じ失敗を、未捕捉の拒否として伝える
    prepare: () => { prepared ??= adapter().prepare().catch(() => {}) },
    follow: (following) => {
      holder?.remove()
      holder = document.createElement('div')
      document.body.append(holder)
      // NOTE: ホストとの約束で、項目の action はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
      void adapter().follow(following)
    },
  }
}

/**
 * ページの登録を作る。
 *
 * ページ: ホストが、置く先の要素を渡して呼んだら、dom アダプターで、設定で指された状態の区画だけを描く。置く先の要素の中は、全部、dom アダプターが、要件から選んだ部品で描く。
 * スタイルは、組み立てる側（ホストの実行ファイル）が渡す（省くと、dom アダプターの既定）。ページの中の操作の成り行きも、面が出す。
 * 1 つの状態だけを描くために、定義を、その状態と、その状態が含むものの操作・別の形を読む状態だけが見える定義に見せて、dom アダプターへ渡す
 * （dom アダプターは、定義の全体を描く口しか持たない）。設定が、状態を指していなければ、定義の全体を描く（題は、設定に書く）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {PageSettings} settings
 * @param {() => string | null} identify 身元を返すポート
 * @param {Assembly} assembly
 * @param {MisskeyHost} host ホストの口。画面の中のリンクは、ホストが読み替えられないので、開く経路（と、選ばれた題）を、ここで 1 度だけ聞く
 * @param {readonly string[]} apart ほかの面（どのページにも残る面・設定の面）に描くものの名前。定義の全体を描くページには、描かない
 * @param {Surfaced} surfaced 面に出す定義に、操作の前の手順を挟む口
 * @returns {HostPage & { href?: string }} href は、画面の中の `<a href>` に書く経路（path と違う時だけ）
 * @throws 設定の状態が、定義に無いとき
 */
function pageOf(definition, views, { path, state: stateName, title: written, icon }, identify, { style }, host, apart, surfaced) {
  const shown = stateName === undefined ? undefined : views.find((view) => view.type === 'state' && view.name === stateName)
  if (stateName !== undefined && shown === undefined) throw new Error(`設定 page.state の ${stateName} という状態が、定義 ${definition.name} にありません`)
  // NOTE: shortcut: 題は、登録のときの言語の表示名（か、設定の文字）のまま。言語が、読み込み直しなしに変わるホストに載せるときに、描くたびに求める形へ替える
  const title = host.titleOf?.(path) ?? written ?? shown?.text.name
  if (title === undefined) throw new Error(`設定 page には、state（描く状態の名前）か、title（題）が要ります（定義 ${definition.name}）`)
  const narrowed = stateName !== undefined ? narrowedTo(definition, (all) => regionOf(all, [stateName]))
    : apart.length === 0 ? definition : narrowedTo(definition, (all) => all.filter((view) => !apart.includes(view.name)), true)
  const href = host.pathOf?.(path) ?? path
  return {
    path,
    // 経路を読み替えない所では、鍵ごと無い
    ...(href === path ? {} : { href }),
    title,
    ...(icon === undefined ? {} : { icon }),
    // dom アダプターの mount は、置いた要素も、外す手段も返さないので、自分の入れ物を 1 つ挟んで、入れ物ごと外す。
    // 外したあとに mount が終わっても、面は、文書につながらない入れ物に置かれるだけで、通知の購読は始まらない
    // NOTE: ホストとの約束で、mount はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
    mount: (container) => keptSurface(container, surfaced(narrowed), host, (holder, tracked) => {
      void dom({ container: holder, identify, ...(style === undefined ? {} : { style }) }).mount(tracked)
    }),
  }
}

/**
 * ウィジェットの登録を作る。
 *
 * ウィジェット: 設定で指された状態 1 つを、ホストのウィジェットにする。ホストに、名前（定義の名前と、状態の名前）・題（状態の表示名）・絵・ページへのリンクを渡し、ホストが、置かれたウィジェットごとに、
 * 置く先の要素を渡して呼んだら、dom アダプターで、その状態の区画だけを描く（ページの、状態を 1 つ指したときと、同じ絞り方。面の site は widget。箱の中での見た目は、スタイルが選んだ部品が、面の site から決める）。
 * 枠（題の帯・設定・並べ替え・外す・高さ）は、ホストが描く。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {WidgetSettings} settings
 * @param {() => string | null} identify 身元を返すポート
 * @param {Assembly} assembly
 * @param {MisskeyHost} host ホストの口（リンクの動き）
 * @param {HostPage | null} shown ページ（page の設定が在るとき）。題の帯の右の、リンクの行き先（経路の読み替えは、ホストがする）
 * @param {Surfaced} surfaced
 * @param {readonly string[]} apart ほかの面にだけ置く操作の名前。ウィジェットには、描かない
 * @returns {import('./misskey.contract.js').HostWidget}
 * @throws 設定の状態が、定義に無いとき
 */
function widgetOf(definition, views, { state: stateName, icon }, identify, { style }, host, shown, surfaced, apart) {
  const view = views.find((candidate) => candidate.type === 'state' && candidate.name === stateName)
  if (view === undefined) throw new Error(`設定 widget.state の ${stateName} という状態が、定義 ${definition.name} にありません`)
  const narrowed = narrowedTo(definition, (all) => regionOf(all, [stateName]).filter((view) => !apart.includes(view.name)))
  return {
    // ホストが、プラグインの id を付けて、保存される名前にする。定義の名前は入れない（プラグインの中で、状態の名前が重ならないこと）
    name: stateName,
    // NOTE: shortcut: 題は、登録のときの言語の表示名のまま（ページの題と、同じ扱い。pageOf の NOTE）
    title: view.text.name,
    ...(icon === undefined ? {} : { icon }),
    ...(shown === null ? {} : { link: { path: shown.path, title: shown.title } }),
    mount: (container) => {
      // ページと同じに、自分の入れ物を 1 つ挟んで、入れ物ごと外す。置かれたウィジェットごとに、別の面（同じ状態の読みを、分け合うかは、アプリのインフラ層が決める）
      const holder = document.createElement('div')
      container.append(holder)
      keepInClient(holder, host)
      // NOTE: ホストとの約束で、mount はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
      void dom({ container: holder, identify, site: 'widget', ...(style === undefined ? {} : { style }) }).mount(surfaced(narrowed))
      return () => { holder.remove() }
    },
  }
}

/**
 * タイムラインの見出しのボタンの登録を作る。
 *
 * タイムラインの見出しのボタン（ログインしているときだけ）: 設定で指された状態 1 つと、それを指す操作を、ボタンを押すと開く小さな窓に描く（ホストに口があるときだけ）。ページの、状態を 1 つ指したときと同じ絞り方。
 * ボタンは、ウィジェットと同じ条件で隠す。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {{ state: string }} settings
 * @param {() => string | null} identify 身元を返すポート
 * @param {Assembly} assembly
 * @param {MisskeyHost} host ホストの口（リンクの動き）
 * @param {Surfaced} surfaced
 * @param {readonly string[]} apart ほかの面にだけ置く操作の名前。窓には、描かない
 * @returns {import('./misskey.contract.js').HostTimelineButton}
 * @throws 設定の状態が、定義に無いとき
 */
function timelineButtonOf(definition, views, { state: stateName }, identify, { style }, host, surfaced, apart) {
  const view = views.find((candidate) => candidate.type === 'state' && candidate.name === stateName)
  if (view === undefined) throw new Error(`設定 timelineButton.state の ${stateName} という状態が、定義 ${definition.name} にありません`)
  const narrowed = narrowedTo(definition, (all) => regionOf(all, [stateName]).filter((view) => !apart.includes(view.name)))
  return {
    title: view.text.name,
    // ページと同じに、自分の入れ物を 1 つ挟んで、入れ物ごと外す
    mount: (container) => keptSurface(container, surfaced(narrowed), host, (holder, tracked) => {
      void dom({ container: holder, identify, ...(style === undefined ? {} : { style }) }).mount(tracked)
    }),
  }
}

/**
 * 利用者ごとの設定の面を、ホストの置き場に足させる。ログインしていないか、ホストに置き場の口が無ければ、足さない。
 *
 * 設定（利用者ごと）: 設定で指された状態と、その状態が含むものの操作だけを、ホストの置き場（本家の「設定 → HoniPlug」の、そのプラグインの節）に、dom アダプターで描く（面の site は settings。
 * 折りたたみ・スイッチ・数の入力は、スタイルが選んだ部品）。その状態と、それだけを指す操作は、定義の全体を描くページには、描かない。ホストに置き場の口が無ければ、置かない。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {readonly string[]} states 設定の面に描く状態の名前（書いた順）
 * @param {() => Caller} person
 * @param {Assembly} assembly
 * @param {MisskeyHost} host
 * @returns {string[]} ページには描かないものの名前（その状態と、それだけを指す操作）
 * @throws 設定の状態が、定義に無いとき
 */
function settingsOf(definition, views, states, person, { style }, host) {
  const strangers = states.filter((name) => !views.some((view) => view.type === 'state' && view.name === name))
  if (strangers.length > 0) throw new Error(`設定 settings の ${strangers.join('、')} という状態が、定義 ${definition.name} にありません`)
  const others = regionOf(views, views.flatMap((view) => (view.type === 'state' && !states.includes(view.name) ? [view.name] : [])))
  const region = regionOf(views, states)
  if (person().identity !== null && host.settings !== undefined) {
    // 状態は、設定に書いた順に置く
    const narrowed = narrowedTo(definition, (all) => regionOf(all, states).sort((one, other) => states.indexOf(one.name) - states.indexOf(other.name)))
    host.settings({
      items: settingsItemsOf(region, states),
      mount: (container, marked = null) => {
        const holder = document.createElement('div')
        if (marked !== null) holder.setAttribute(MARKED, marked)
        container.append(holder)
        // NOTE: ホストとの約束で、mount はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
        void dom({ container: holder, identify: () => person().identity, site: 'settings', ...(style === undefined ? {} : { style }) }).mount(narrowed)
        return () => { holder.remove() }
      },
    })
  }
  return region.filter((view) => !others.includes(view)).map((view) => view.name)
}

/**
 * 設定の面の項目の並び（ホストが、設定の検索の索引に足す）: 状態 1 つ（折りたたみ 1 つ）と、その中の、スイッチでない入力。
 * 折りたたみの初めのスイッチ（見出しの要約になる、有効の入切）は、折りたたみそのものとして数え、別の項目にしない（説明は、折りたたみの探す文に入れる）。
 * 鍵は、状態の名前か、「操作の名前.入力の名前」（面の部品が、同じ鍵で、示す所を選ぶ）
 * @param {readonly View[]} region 設定の面に描く状態と、それを指す操作
 * @param {readonly string[]} states 設定の面に描く状態の名前（書いた順）
 * @returns {import('./misskey.contract.js').HostSettingsItem[]}
 */
function settingsItemsOf(region, states) {
  return states.flatMap((name) => {
    const state = region.find((view) => view.type === 'state' && view.name === name)
    if (state?.type !== 'state') return []
    const operations = region.flatMap((view) => {
      const subject = view.type === 'operation' ? subjectOf(view) : null
      if (view.type !== 'operation' || subject === null || !holdersOf(region, subject.entity).some((holder) => holder.state === name)) return []
      const shape = view.input === null ? null : unwrap(shapeOf(view.input))
      const fields = shape?.kind === 'object' ? shape.fields.filter((field) => !Object.hasOwn(view.refs, field.key)) : []
      return [{ view, fields, toggle: fields.length === 1 && unwrap(fields[0].shape).kind === 'boolean' }]
    })
    const main = operations.find((operation) => operation.toggle)
    /** @param {readonly (string | null | undefined)[]} texts */
    const written = (...texts) => texts.flatMap((text) => (typeof text === 'string' && text !== '' ? [text] : []))
    return [
      { key: name, label: state.text.name, texts: written(state.text.purpose, main?.fields[0].shape.description) },
      ...operations.filter((operation) => operation !== main).flatMap(({ view, fields }) => fields.map((field) => ({
        key: `${view.name}.${field.key}`, label: unwrap(field.shape).label ?? view.text.name, texts: written(field.shape.description), parent: name,
      }))),
    ]
  })
}

/**
 * ウィジェットを、その状態が、読めないと分かっているあいだ、隠させる: 作者の「いまは通らない」の断り（機能が、いまは使えない）か、呼び出し元に許されていない断り
 * （読める条件が、呼び出し元のせいで偽。その利用者には、見せない状態）。利用者がいなければ、何もしない（読めない）。
 * NOTE: 見続けるのを、やめる口は無い（ホストのウィジェットは、ページを閉じるまで在る）
 * @param {WidgetSettings} settings
 * @param {Caller} who いまの利用者
 * @param {import('./misskey.contract.js').WidgetHandle} handle ウィジェットの、出す・隠すの口
 * @param {Watch} watch 状態を、読んで、見続ける口
 */
function watchWidget({ state: stateName }, who, { show }, watch) {
  if (who.identity === null) return
  const session = watch([stateName], () => {
    const { error, refusal } = session.loaded(stateName)
    // 読める条件の断りは、コアが、読みに行かずに確かめた、いまの答え（決まりが変わったことが届くと、変わる）。作者の断りは、読んだ結果
    show(refusal?.code !== 'not_permitted' && error?.code !== 'unavailable')
  })
}

/**
 * どのページにも残る面を、ホストに足させて、設定で指された状態のどれかが、見せる値を持つあいだだけ、出させる。利用者がいなければ、何もしない（ログインしていなければ、出さない）。
 * NOTE: 見続けるのを、やめる口は無い（ホストの面は、ページを閉じるまで在る）
 *
 * どのページにも残る面: 設定で指された状態と、その状態が含むものの操作（設定で、操作を絞れる）だけを、ホストが用意した、ページが替わっても残る要素に、dom アダプターで描く
 * （面の置かれる所は persistent。箱の見た目も、スタイルが選んだ部品が描く）。その状態のどれかが、見せる値を持つあいだだけ、ホストに、面を出させる。
 * その状態は、ページ（定義の全体を描くページ）には、描かない。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {PersistentSettings} settings
 * @param {() => Caller} person
 * @param {Assembly} assembly
 * @param {MisskeyHost} host
 * @param {Surfaced} surfaced
 * @throws 設定の状態か操作が、定義に無いとき
 */
function persistentOf(definition, views, { title, states, operations }, person, { style }, host, surfaced) {
  const strangers = [
    ...states.filter((name) => !views.some((view) => view.type === 'state' && view.name === name)),
    ...(operations ?? []).filter((name) => !views.some((view) => view.type === 'operation' && view.name === name)),
  ]
  if (strangers.length > 0) throw new Error(`設定 persistent の ${strangers.join('、')} という状態（か操作）が、定義 ${definition.name} にありません`)
  const who = person()
  if (who.identity === null) return
  // 操作は、設定に書いた順に置く（もの の所の操作は、describe() の順に並ぶ）
  const placedAt = (/** @type {View} */ view) => (view.type === 'state' || operations === undefined ? -1 : operations.indexOf(view.name))
  const narrowed = narrowedTo(definition, (all) =>
    regionOf(all, states)
      .filter((view) => view.type === 'state' || operations === undefined || operations.includes(view.name))
      .sort((one, other) => placedAt(one) - placedAt(other)),
  )
  const { show } = host.persistent({
    mount: (container) => {
      const holder = document.createElement('div')
      container.append(holder)
      keepInClient(holder, host)
      // NOTE: ホストとの約束で、mount はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
      void dom({ container: holder, identify: () => person().identity, place: 'persistent', name: title, ...(style === undefined ? {} : { style }) }).mount(
        surfaced(narrowed),
      )
      return () => { holder.remove() }
    },
  })
  const session = definition.connect(who)
  /** @param {unknown} value @returns {boolean} 見せる値か（値が無い・0 件の一覧は、見せるものが無い） */
  const filled = (value) => (Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined)
  const update = () => { show(states.some((name) => filled(session.loaded(name).value))) }
  session.subscribe(update)
  // NOTE: 読みは、待たない。読めなければ（断り）、その状態からは、面が出ないだけ
  for (const name of states) void session.load(name).then(update)
}

/** @typedef {(definition: Definition) => Definition} Surfaced 面に出す定義に、操作の前の手順を挟む口 */

/**
 * 許可の求めを、設定で指された操作の実行の前に挟む。
 *
 * 許可の求め（ask）: 設定で指された操作を、面で始めたら、始める前に、端末の通知の許可を、わけの文を添えて求める（答えが出てから、実行する）。
 * 条件（when。状態の名前から、項目の名前へ）のどれかが、値を持って真のときだけ求める。条件の状態をまだ読めていないあいだは、求める。
 * 条件の状態は、その操作の在る面を置いたときに、許可をこれから求められる端末でだけ、読む（押してから読むと、利用者の操作の中で、許可を求められない）。
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {NotificationSettings['ask']} ask
 * @param {Assembly['notifier']} notifier
 * @returns {Surfaced} 設定か、ポートが無ければ、定義をそのまま返す
 * @throws 設定の操作か状態が、定義に無いとき
 */
function askingFirst(views, ask, notifier) {
  if (ask === undefined) return (definition) => definition
  const { operations, reason, when } = ask
  const strangers = [
    ...operations.filter((name) => !views.some((view) => view.type === 'operation' && view.name === name)),
    ...Object.keys(when).filter((name) => !views.some((view) => view.type === 'state' && view.name === name)),
  ]
  // ログインしていない利用者には、何も見えないことがある（設定の誤りは、利用者がいるときに分かる）
  if (strangers.length > 0 && views.length > 0) throw new Error(`設定 notification.ask の ${strangers.join('、')} という操作（か状態）が、定義にありません`)
  if (notifier === undefined) return (definition) => definition
  return (definition) => ({
    ...definition,
    connect: (caller) => {
      const session = definition.connect(caller)
      if (notifier.askable() && session.describe().some((view) => view.type === 'operation' && operations.includes(view.name))) {
        for (const name of Object.keys(when)) void session.load(name)
      }
      const wanted = () => Object.entries(when).some(([name, field]) => {
        const { revision, error, value } = session.loaded(name)
        // 読めていないあいだは、求める（分からないことを、切ってあることにしない）
        if (revision === 0 || error !== null) return true
        return typeof value === 'object' && value !== null && Boolean(Reflect.get(value, field))
      })
      return {
        ...session,
        invoke: (name, ...rest) => {
          if (!operations.includes(name) || !wanted()) return session.invoke(name, ...rest)
          // NOTE: 求めるのは、呼ばれた、その場で（利用者の操作の中）。実行は、答えのあと
          const asked = notifier.ask(reason)
          return (async function* asking() {
            await asked
            yield* session.invoke(name, ...rest)
          })()
        },
      }
    },
  })
}

/**
 * 知らせにする状態を読んで、見続け、値の見分ける値が替わるたびに、知らせる。利用者がいなければ、何もしない。
 *
 * 知らせ（alert）: 設定で指された状態の値（「もの」1 つ）の、見分ける値が、替わるたびに、1 回知らせる（値が無いあいだは、何もしない）。題は、ものの呼び名、本文・絵・行き先は、
 * 項目の役 itemprop の content・image・url。出し方（画面を見ていれば画面の中、裏にあれば端末の通知）は、組み立てる側が渡したポート（notifier）。利用者がいれば、ナビゲーションの項目の印と同じセッションで読んで、見続ける。
 *
 * 画面の中の知らせ（toast）: 読み方は、知らせと同じ。出し方は、画面の中だけ（画面を見ていなくても、端末の通知にはしない。呼び名の無いものは、本文だけを出す）。
 * 読み上げる文が、出す文と違う時は、項目の役 itemprop の summary に、読み上げる文を置く（無ければ、出す文を読む）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {'alert' | 'toast'} kind 設定の鍵。alert は、呼び名（知らせの題）が要る
 * @param {{ state: string }} settings
 * @param {Caller} who いまの利用者
 * @param {Watch} watch 状態を、読んで、見続ける口
 * @param {((content: any) => void) | undefined} deliver 中身を届ける口（alert には、呼び名の在るものだけを渡す）。ポートが無ければ undefined（設定を確かめるだけ）
 * @throws 設定の状態が、定義に無いとき。その値が、本文を持つ「もの」でないとき
 */
function watchNotice(definition, views, kind, { state: stateName }, who, watch, deliver) {
  if (who.identity === null) return
  const noticed = noticeOf(definition, views, `notification.${kind}`, stateName)
  if (deliver === undefined) return
  /** @type {string | null} 知らせた値の、見分ける値 */
  let told = null
  const session = watch([stateName], () => {
    const notice = noticed(session)
    if (notice === null) {
      told = null
      return
    }
    if (notice.id === told || (kind === 'alert' && notice.title === null)) return
    told = notice.id
    const { id: _id, ...content } = notice
    deliver(content)
  })
}

/**
 * 出し続ける通知にする状態と、ボタンにする操作が指せるかを見続け、通知の中身を置き換える。利用者がいなければ、何もしない。
 *
 * 出し続ける通知（status）: 設定で指された状態の値が在るあいだ、端末の通知を 1 件出し続ける（読み替えは、知らせと同じ）。ボタンは、設定で指された操作のうち、いま実行できるもの
 * （ものを指す操作は、指せるものが 1 つのときに、それを指す）。文は、操作の表示名。押されたら、そのまま実行する（成り行きの窓は、出さない）。
 * ボタンにする操作のうち、ものを指さないものは、知らせのためのもので、定義の全体を描くページには描かない。同じ定義の知らせは、出し続ける通知が出ていれば、それを鳴らす。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {{ state: string, operations: readonly string[] }} settings
 * @param {Caller} who いまの利用者
 * @param {Watch} watch 状態を、読んで、見続ける口
 * @param {Assembly['notifier']} notifier
 * @throws 設定の状態か操作が、定義に無いとき。状態の値が、呼び名と本文を持つ「もの」でないとき
 */
function watchPinned(definition, views, { state: stateName, operations }, who, watch, notifier) {
  if (who.identity === null) return
  const noticed = noticeOf(definition, views, 'notification.status', stateName)
  const buttons = operations.map((name) => {
    const view = views.find((candidate) => candidate.type === 'operation' && candidate.name === name)
    if (view?.type !== 'operation') throw new Error(`設定 notification.status.operations の ${name} という操作が、定義 ${definition.name} にありません`)
    return { name, title: view.text.name, subject: subjectOf(view) }
  })
  if (notifier === undefined) return
  // ボタンの指す「もの」を持つ状態（指せるかを、コアに聞くために読む）
  const holders = buttons.flatMap(({ subject }) => (subject === null ? [] : holdersOf(views, subject.entity).map((holder) => holder.state)))
  /** @param {Button} button @returns {Record<string, string> | null} */
  const pointed = (button) => pointedBy(session, button)
  const act = (/** @type {string} */ action) => {
    const button = buttons.find((candidate) => candidate.name === action)
    const refs = button === undefined ? null : pointed(button)
    if (refs === null) return
    // NOTE: 成り行きは、描かない（通知のボタンは、画面の外で押される）。断りと失敗は、状態が替わらないことで分かる
    void performed(session, action, refs)
  }
  const { set } = notifier.pin(definition.name, `${definition.name}.${stateName}`, act)
  /** @type {Set<string>} 読み直している状態の名前 */
  const reading = new Set()
  /**
   * 操作が変えたと宣言した状態は、覚えが古くなる（古い覚えの項目は、実行条件に使われない = ボタンを出すかを、決められない）。
   * 描く面は、読み直すが、ここには面が無いので、自分で読み直す
   */
  const refresh = () => {
    for (const name of holders) {
      if (!session.loaded(name).stale || reading.has(name)) continue
      reading.add(name)
      void session.load(name).then(() => {
        reading.delete(name)
        update()
      })
    }
  }
  const update = () => {
    refresh()
    const notice = noticed(session)
    if (notice === null || notice.title === null) {
      set(null)
      return
    }
    const { id: _id, title, ...rest } = notice
    const content = { title, ...rest }
    const actions = buttons.flatMap((button) => {
      const refs = pointed(button)
      return refs !== null && session.can(button.name, refs) ? [{ action: button.name, title: button.title }] : []
    })
    set({ ...content, actions })
  }
  const session = watch([...new Set([stateName, ...holders])], update)
  update()
}

/** @typedef {{ name: string, subject: { field: string, entity: string } | null }} Button 画面の外の口（通知のボタン・問いの窓の口）が実行する操作 */

/**
 * @param {Session} session
 * @param {Button} button
 * @returns {Record<string, string> | null} いま指す先。ものを指さなければ空。指せるものが 1 つでなければ null
 */
function pointedBy(session, { name, subject }) {
  if (subject === null) return {}
  const candidates = session.candidates(name, subject.field).filter((id) => session.can(name, { [subject.field]: id }))
  return candidates.length === 1 ? { [subject.field]: candidates[0] } : null
}

/**
 * 面の無い所で操作を実行して、読み切る。
 * @param {Session} session
 * @param {string} name
 * @param {Record<string, unknown>} input
 * @returns {Promise<string | null>} 失敗の文。済んだら null
 */
async function performed(session, name, input) {
  let failed = null
  for await (const element of session.invoke(name, input)) if ('error' in element) failed = element.error.message
  return failed
}

/**
 * 問いにする状態を読んで、見続け、値の見分ける値が替わったら、確かめの窓を開く。値が無くなったら、答えを返さずに閉じる。利用者がいなければ、何もしない。
 *
 * 問いの窓（question）: 読み方は、知らせと同じ。開く・閉じる・答えは、組み立てる側が渡したポート（notifier）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {{ state: string, accept: string, decline: string }} settings
 * @param {Caller} who いまの利用者
 * @param {Watch} watch
 * @param {Assembly['notifier']} notifier
 * @throws 設定の状態か操作が、定義に無いとき。状態の値が、呼び名と本文を持つ「もの」でないとき
 */
function watchQuestion(definition, views, { state: stateName, accept, decline }, who, watch, notifier) {
  if (who.identity === null) return
  const noticed = noticeOf(definition, views, 'notification.question', stateName)
  const [agree, refuse] = [accept, decline].map((name) => {
    const view = views.find((candidate) => candidate.type === 'operation' && candidate.name === name)
    if (view?.type !== 'operation') throw new Error(`設定 notification.question の ${name} という操作が、定義 ${definition.name} にありません`)
    return { name, title: view.text.name, subject: subjectOf(view) }
  })
  if (notifier === undefined) return
  const holders = [agree, refuse].flatMap(({ subject }) => (subject === null ? [] : holdersOf(views, subject.entity).map((holder) => holder.state)))
  /** @type {string | null} 問うた値の、見分ける値 */
  let told = null
  /** @type {{ close: () => void } | null} 開いている窓 */
  let open = null
  /** @param {boolean} agreed */
  const answered = async (agreed) => {
    open = null
    const button = agreed ? agree : refuse
    // 指す先の状態が、操作の後で古いままなら、読んでから決める
    for (const name of holders) if (session.loaded(name).stale) await session.load(name)
    const refs = pointedBy(session, button)
    // 押された口が何も出来ない時は、黙って窓だけを閉じない
    if (refs === null) return notifier.fail(`「${button.title}」は、いま実行できません`)
    const failed = await performed(session, button.name, refs)
    if (failed !== null) notifier.fail(failed)
  }
  const update = () => {
    const notice = noticed(session)
    if ((notice?.id ?? null) === told) return
    told = notice?.id ?? null
    open?.close()
    open = null
    if (notice === null || notice.title === null) return
    open = notifier.question({ title: notice.title, body: notice.body, ok: agree.title, cancel: refuse.title, answered: (agreed) => { void answered(agreed) } })
  }
  const session = watch([...new Set([stateName, ...holders])], update)
}

/**
 * 知らせにする状態の値を、知らせの中身に読み替える関数を作る。
 * @param {Definition} definition
 * @param {readonly View[]} views
 * @param {string} key 設定の鍵（誤りの文に出す）
 * @param {string} stateName
 * @returns {(session: Session) => { id: string, title: string | null, body: string, icon?: string, url?: string } | null} 値が無い（読めていない）あいだは null。
 *   title は、呼び名を持たないものでは null
 * @throws 状態が無いか、値が、本文（itemprop.content）を持つ「もの」でないとき
 */
function noticeOf(definition, views, key, stateName) {
  const view = views.find((candidate) => candidate.type === 'state' && candidate.name === stateName)
  if (view?.type !== 'state') throw new Error(`設定 ${key} の ${stateName} という状態が、定義 ${definition.name} にありません`)
  const shape = shapeOf(view.schema)
  const thing = topThingOf(shape)
  const inner = unwrap(shape)
  const roles = inner.kind === 'object' ? inner.fields : []
  /** @param {string} role @returns {string | undefined} その役の項目の名前 */
  const fieldOf = (role) => roles.find((field) => field.shape.itemprop === role)?.key
  const content = fieldOf('content')
  if (thing === null || inner.kind !== 'object' || content === undefined) {
    throw new Error(`設定 ${key} の状態 ${stateName} の値は、itemprop.content の項目を持つ「もの」にします（定義 ${definition.name}）`)
  }
  const image = fieldOf('image')
  const url = fieldOf('url')
  const summary = fieldOf('summary')
  return (session) => {
    const { value } = session.loaded(stateName)
    if (typeof value !== 'object' || value === null) return null
    /** @param {string | undefined} field @returns {string | null} */
    const text = (field) => {
      const found = field === undefined ? null : Reflect.get(value, field)
      return typeof found === 'string' && found !== '' ? found : null
    }
    const id = text(thing.key)
    const title = session.nameOf(thing.entity, value)
    if (id === null) return null
    const icon = text(image)
    const target = text(url)
    const spoken = text(summary)
    return {
      id,
      title,
      body: text(content) ?? '',
      ...(icon === null ? {} : { icon }),
      ...(target === null ? {} : { url: target }),
      ...(spoken === null ? {} : { spoken }),
    }
  }
}

/**
 * ページの中の、同じ origin へのリンクを、ふつうに押すか右クリックしたときに、ページを読み込み直さずに移る（読み込み直すと、続いている処理が、切れる）。
 * ホストにリンクの口（openLink）が在れば、本体のリンクと同じ動き（置かれた画面で移る・右クリックのメニュー）を、ホストに任せる。
 * 別の窓へ・保存するリンクと、ほかの origin へのリンクは、ブラウザーに任せる。
 * @param {Element} holder 入れ物（面の影の木の中のリンクも、通った道から探す）
 * @param {Pick<MisskeyHost, 'navigate' | 'openLink'>} host
 * @returns {() => void} 聞くのをやめる関数
 */
function keepInClient(holder, host) {
  /** @param {Event} event */
  const open = (event) => {
    // 本体の部品のリンク（MkA）は、自分で処理している
    if (!(event instanceof MouseEvent) || event.defaultPrevented) return
    const context = event.type === 'contextmenu'
    // 本体の openLink は、修飾キーの扱い（Shift はウィンドウ、ほかはブラウザー）を自分で決める
    if (!context && (event.button !== 0 || (host.openLink === undefined && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)))) return
    const link = event.composedPath().find((node) => node instanceof HTMLAnchorElement && node.hasAttribute('href'))
    if (!(link instanceof HTMLAnchorElement) || (link.target !== '' && link.target !== '_self') || link.hasAttribute('download')) return
    const url = new URL(link.href)
    if (url.origin !== location.origin) return
    const path = `${url.pathname}${url.search}${url.hash}`
    if (host.openLink !== undefined) host.openLink(event, link, path)
    else if (!context) {
      event.preventDefault()
      host.navigate(path)
    } else {
      // ブラウザーのリンクのメニューを出す（ホストのウィジェットのメニューは出さない）
      event.stopPropagation()
    }
  }
  holder.addEventListener('click', open)
  holder.addEventListener('contextmenu', open)
  return () => {
    holder.removeEventListener('click', open)
    holder.removeEventListener('contextmenu', open)
  }
}

/**
 * ナビゲーションの項目の印を、設定で指された状態の値に合わせ続け、項目を、ページに描く状態の全部が、作者の、同じ出どころの断りで読めないあいだと、
 * 設定で指された操作のどれも、いまの利用者に許されていないあいだ、隠す。
 * 利用者がいなければ、何もしない（印は、付かない。項目は、ホストが、ログインしている利用者にだけ出す）。
 * 状態は、印に使うものだけを、初めに 1 度読み、あとは、変更の通知のたびに、セッションの覚えを見る（外から届く変化は、状態の受ける口が、覚えに入れる）。
 * NOTE: 見続けるのを、やめる口は無い（ホストの項目は、ページを閉じるまで在る）
 *
 * ナビゲーション: ページへ移る項目を 1 つ、ホストに足させる。題・絵・行き先は、ページのもの。描くのは、ホスト。
 * 項目の印は、設定で指された状態の、真偽の項目が、どれか真のあいだ、付けさせる。そのために、利用者がいれば、その状態を読んで、見続ける（外から届く変化も受ける）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {{ indicated: Readonly<Record<string, string>>, operations: readonly string[], drawn: readonly string[] }} watched
 *   indicated は、状態の名前から、真偽の項目の名前へ。operations は、項目を出す条件の、操作の名前。drawn は、ページに描く状態の名前
 * @param {Caller} who いまの利用者
 * @param {import('./misskey.contract.js').NavigationHandle} handle 項目の、印と、出す・隠すの口
 * @param {Watch} watch 状態を、読んで、見続ける口
 * @throws 設定の状態か操作が、定義に無いとき
 */
function watchNavigation(definition, views, { indicated, operations, drawn }, who, { indicate, show }, watch) {
  const names = Object.keys(indicated)
  const strangers = names.filter((name) => !views.some((view) => view.type === 'state' && view.name === name))
  if (strangers.length > 0) throw new Error(`設定 navigation.indicated の ${strangers.join('、')} という状態が、定義 ${definition.name} にありません`)
  // 操作は、登録のときの利用者に見えていなくても（ログインしていない、など）、定義に在ればよい。ここでは、名前の形だけを見て、在るかは、利用者がいるときに確かめる
  if (who.identity === null || (names.length === 0 && operations.length === 0)) return
  const unknown = operations.filter((name) => !views.some((view) => view.type === 'operation' && view.name === name))
  if (unknown.length > 0) throw new Error(`設定 navigation.operations の ${unknown.join('、')} という操作が、定義 ${definition.name} にありません`)
  /** @param {unknown} value @param {string} field */
  const marked = (value, field) => typeof value === 'object' && value !== null && Reflect.get(value, field) === true
  /** @param {string} name @returns {string | null} その状態が、作者の断りで読めないと分かっていれば、断りの出どころ。ほかは null */
  const refusedBy = (name) => {
    const { error } = session.loaded(name)
    return error !== null && (error.code === 'unavailable' || error.code === 'not_permitted') ? error.origin?.code ?? `${error.code}:${error.message}` : null
  }
  const update = () => {
    indicate(names.some((name) => [session.loaded(name).value].flat().some((value) => marked(value, indicated[name]))))
    const [first] = drawn.map(refusedBy)
    const permitted = operations.length === 0 || operations.some((name) => session.refusal(name)?.code !== 'not_permitted')
    show(permitted && (first === undefined || first === null || !drawn.every((name) => refusedBy(name) === first)))
  }
  const session = watch(names, update)
  update()
}

/**
 * @typedef {(names: readonly string[], update: () => void) => Session} Watch
 *   状態を、読んで、見続ける口。names の状態を、まだ読み始めていなければ、読み始め、読めたときと、変更の通知のたびに、update を呼ぶ。返るのは、覚えを見るセッション
 */

/**
 * 定義の状態を、印（ナビゲーションの項目の印と、アバターの印）のために、読んで、見続ける口を作る。セッションは、要るときに、1 つだけ繋ぎ、同じ状態は、1 度だけ読む
 * （印ごとに読むと、同じ状態を、2 度読む）。あとは、変更の通知のたびに、セッションの覚えを見る（外から届く変化は、状態の受ける口が、覚えに入れる）。
 * 呼び出し元の許可が無くて読めなかった状態だけは、読める条件が成り立つ側に変わった時に読み直す（コアは読み直さない）。
 * NOTE: 読みは、待たない。読めなければ（断り）、その状態からは、印が付かないだけ
 * @param {Definition} definition
 * @param {Caller} who いまの利用者
 * @returns {Watch}
 */
function watcherOf(definition, who) {
  /** @type {Session | null} */
  let session = null
  /** @type {Map<string, Promise<unknown>>} 読み始めた状態の名前から、その読みへ */
  const reads = new Map()
  return (names, update) => {
    const connected = (session ??= definition.connect(who))
    connected.subscribe(update)
    for (const name of names) {
      let reading = reads.get(name)
      if (reading === undefined) {
        reading = connected.load(name)
        reads.set(name, reading)
        rereadWhenPermitted(connected, name)
      }
      void reading.then(update)
    }
    return connected
  }
}

/**
 * 利用者の決まりは、画面を開いた後に届くことがある（本体は、保存していた利用者の情報を先に使い、後から取り直す）。
 * 届く前に許可が無くて断られた状態を、条件が成り立った時に読み直す。
 * @param {Session} session
 * @param {string} name 状態の名前
 */
function rereadWhenPermitted(session, name) {
  const barred = () => session.loaded(name).refusal?.code === 'not_permitted'
  let was = barred()
  session.subscribe(() => {
    const now = barred()
    const permitted = was && !now
    // 読むと、ここがもう 1 度呼ばれるので、先に控える
    was = now
    if (permitted) void session.load(name)
  })
}

/**
 * @typedef {() => readonly (readonly [id: string, marked: Marked])[]} MarkSource いま、印の要る利用者の id と、その印（定義 1 つの分）
 */

/**
 * 置き場所 avatar へ出す印を、束ねる。定義ごとの出どころを合わせて、ホストへは、初めの出どころが足されたときに、1 つだけ、登録する
 * （1 つのアバターに載る印を、描くポートが、まとめて受け取り、数を絞れるように）。
 * NOTE: 登録を、外す口は無い（ホストの置き場所は、ページを閉じるまで在る）
 * @param {MisskeyHost} host
 * @param {Assembly['avatarMark']} draw 印を描くポート
 * @returns {((source: MarkSource) => () => void) | null} 出どころを足す関数。返るのは、その出どころの答えが変わったかもしれないときに、呼ぶ関数。印を描くポートが無ければ null（描くものが無い）
 */
function avatarMarksOn(host, draw) {
  if (draw === undefined) return null
  /** @type {MarkSource[]} */
  const sources = []
  /** @type {Set<() => void>} 印の要る利用者か、その印が、変わったときに呼ぶ相手（ホストと、置いてある要素） */
  const listeners = new Set()
  /** @type {Map<string, Marked[]>} 利用者の id から、その印へ */
  let marked = new Map()
  let told = '[]'
  const refresh = () => {
    /** @type {Map<string, Marked[]>} */
    const next = new Map()
    for (const source of sources) for (const [id, mark] of source()) next.set(id, [...(next.get(id) ?? []), mark])
    const telling = JSON.stringify([...next])
    if (telling === told) return
    told = telling
    marked = next
    for (const listener of [...listeners]) listener()
  }
  return (source) => {
    if (sources.length === 0) {
      host.place('avatar', {
        wants: ({ id }) => marked.has(id),
        mount: (container, { id }) => {
          /** @type {string | null} いま描いてある印 */
          let drawn = null
          let undo = () => {}
          // 指された利用者の印が、替わったら（別の定義の印が、足された・消えた）、描き直す。同じなら、触らない
          const redraw = () => {
            const marks = marked.get(id) ?? []
            const drawing = JSON.stringify(marks)
            if (drawing === drawn) return
            drawn = drawing
            undo()
            undo = marks.length === 0 ? () => {} : draw(container, marks)
          }
          redraw()
          listeners.add(redraw)
          return () => {
            listeners.delete(redraw)
            undo()
          }
        },
        subscribe: (changed) => {
          listeners.add(changed)
          return () => { listeners.delete(changed) }
        },
      })
    }
    sources.push(source)
    return refresh
  }
}

/**
 * 形の中の「もの」のうち、その名前の、真偽の項目を持つものを並べる。
 * @param {Shape} shape 状態の値の形
 * @param {string} field 真偽の項目の名前
 * @returns {{ entity: string, key: string, marked: Marked }[]} ものの名前と、見分ける項目の名前と、真偽の項目に付いた、語彙の印（付いていないものは、入らない）。同じ名前のものは、1 度だけ
 */
function markedIn(shape, field) {
  /** @type {{ entity: string, key: string, marked: Marked }[]} */
  const found = []
  /** @param {Shape} inner */
  const walk = (inner) => {
    switch (inner.kind) {
      case 'optional': return walk(inner.inner)
      case 'list': return walk(inner.item)
      case 'record': return walk(inner.value)
      case 'variant': return inner.cases.forEach((one) => { walk(one.shape) })
      case 'object': {
        const flag = inner.fields.find((candidate) => candidate.key === field)
        const key = inner.fields.find((candidate) => candidate.itemKey)
        const { extensions } = flag?.shape ?? {}
        if (
          inner.entity !== undefined &&
          key !== undefined &&
          flag !== undefined &&
          unwrap(flag.shape).kind === 'boolean' &&
          extensions !== undefined &&
          !found.some((known) => known.entity === inner.entity)
        ) {
          found.push({ entity: inner.entity, key: key.key, marked: { extensions } })
        }
        return inner.fields.forEach((candidate) => { walk(candidate.shape) })
      }
      default: return undefined
    }
  }
  walk(shape)
  return found
}

/**
 * ホストが描くアバターに、設定で指された状態の「もの」の印を、出させる。利用者がいなければ、何もしない（状態を、読めない）。
 * 一覧の状態が呼び出し元に許されていない印は、どの出どころの分も出さない（印の一覧を読めない利用者には、自分の分も見せない）。
 *
 * 名前つきの置き場所（いまは、アバターだけ）: 設定で指された状態の中の「もの」のうち、指された真偽の項目が真のものの、見分ける値を持ち、ホストが描くアバターの利用者の id が、それに当たるとき、
 * ホストが用意した、アバターの上の要素に、印を描かせる（描くのは、組み立てる側が渡したポート。ここは、項目に付いた、レンダラーの語彙の印を、読まずに渡すだけ）。
 * ホストの「もの」（利用者）と、宣言の「もの」は、見分ける値が同じ、という決まりで当てる（ノートのメニューと、同じ決まり）。
 * 状態は、ナビゲーションの項目の印のための読みと、同じセッションで、1 度だけ読む（同じ状態を、印のためだけに、読み直さない）。
 * ホストへの登録は、定義がいくつ在っても、1 つ（1 つのアバターの印を、まとめて、描くポートへ渡す）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {AvatarMarkSettings} settings
 * @param {Caller} who いまの利用者
 * @param {Watch} watch 状態を、読んで、見続ける口
 * @param {((source: MarkSource) => () => void) | null} add 出どころを足す関数（avatarMarksOn の答え）。null なら、設定を確かめるだけで、何もしない
 * @throws 設定の状態が、定義に無いとき。その状態の「もの」に、指された名前の、語彙の印を持つ真偽の項目が、無いとき
 */
function watchAvatarMarks(definition, views, settings, who, watch, add) {
  const sources = Object.entries(settings).map(([name, field]) => {
    const view = views.find((candidate) => candidate.type === 'state' && candidate.name === name)
    if (view?.type !== 'state') throw new Error(`設定 avatarMark の ${name} という状態が、定義 ${definition.name} にありません`)
    const shape = shapeOf(view.schema)
    const things = markedIn(shape, field)
    if (things.length === 0) throw new Error(`設定 avatarMark の、状態 ${name} の「もの」に、${field} という、レンダラーの語彙の印を持つ真偽の項目がありません（定義 ${definition.name}）`)
    return { name, field, shape, things }
  })
  if (who.identity === null || add === null || sources.length === 0) return
  /** @type {() => void} 出どころを足してから、入る */
  let refresh = () => {}
  const session = watch(sources.map((source) => source.name), () => { refresh() })
  refresh = add(() => {
    // 印は「だれがそうか」を見せる。その一覧の状態を、呼び出し元に読むことが許されていないあいだは、同じ印を、ほかの出どころ（自分の 1 件など）からも出さない
    // 断られて読めなかった時（error）と、読んだ後に許されなくなった時（refusal。前の値は残っている）の両方。許されれば、また出る
    const barred = (/** @type {string} */ name) => {
      const { error, refusal } = session.loaded(name)
      return error?.code === 'not_permitted' || refusal?.code === 'not_permitted'
    }
    const withheld = new Set(sources.flatMap(({ name, shape, things }) => (
      unwrap(shape).kind === 'list' && barred(name) ? things.map((thing) => JSON.stringify(thing.marked)) : []
    )))
    return sources.flatMap(({ name, field, shape, things }) => {
      const { value } = session.loaded(name)
      return things.filter((found) => !withheld.has(JSON.stringify(found.marked))).flatMap(({ entity, key, marked }) => (
        instancesOf(shape, value, entity).flatMap(/** @returns {(readonly [string, Marked])[]} */ (thing) => {
          const id = thing[key]
          return thing[field] === true && typeof id === 'string' ? [[id, marked]] : []
        })
      ))
    })
  })
  refresh()
}

/**
 * 状態の値の形の、いちばん外の「もの」（値そのものか、一覧の項目）。
 * @param {Shape} shape 状態の値の形
 * @returns {{ entity: string, key: string } | null} ものの名前と、見分ける項目の名前。値が、ものでなければ null
 */
function topThingOf(shape) {
  const inner = unwrap(shape)
  if (inner.kind === 'list') return topThingOf(inner.item)
  const key = inner.kind === 'object' ? inner.fields.find((candidate) => candidate.itemKey) : undefined
  return inner.kind === 'object' && inner.entity !== undefined && key !== undefined ? { entity: inner.entity, key: key.key } : null
}

/**
 * @typedef {{ key: 'userActions' | 'adminUserActions', places: readonly (readonly [site: 'user.header' | 'user.popup' | 'admin.user', withLink: boolean])[]
 *   }} UserSites
 *   利用者を指す操作の口を出す、置き場所の組。key は、設定の鍵（誤りの文に出す）。places は、ホストの置き場所の名前と、そこに、ページへのリンクも出すか
 */
/** 利用者のページの頭（リンクも出す）と、利用者の小窓 @type {UserSites} */
const USER_SITES = Object.freeze({
  key: 'userActions',
  places: Object.freeze([Object.freeze(/** @type {const} */ (['user.header', true])), Object.freeze(/** @type {const} */ (['user.popup', false]))]),
})
/** 管理の、利用者のページ @type {UserSites} */
const ADMIN_USER_SITES = Object.freeze({ key: 'adminUserActions', places: Object.freeze([Object.freeze(/** @type {const} */ (['admin.user', false]))]) })

/**
 * 利用者を指す置き場所（利用者のページの頭と、利用者の小窓。管理の、利用者のページ）に、設定で指された操作の口（と、ページへのリンク）を出す。利用者がいなければ、何もしない（ホストも、ログインしていなければ、置き場所を作らない）。
 * NOTE: 登録を、外す口は無い（ホストの置き場所は、ページを閉じるまで在る）
 *
 * 名前つきの置き場所（利用者のページの頭と、利用者の小窓）: 設定で指された、利用者を指す操作のうち、ホストが指した利用者を、いま指せるものが在るとき、
 * ホストが用意した要素に、その操作の口だけを、dom アダプターの point で描く（面の置かれる所は attached。置き場所ごとの見た目は、スタイルが選んだ部品が、面の site から決める）。
 * 当て方は、同じ決まり（操作が指す「もの」の、見分ける値が、利用者の id）。指せるかは、そのものを持つ状態（引数なしで読めるもの）を、印のための読みと同じセッションで読んで、
 * コアに聞く（そのためだけの通信は、しない。同期に答える）。指せる利用者が替わったら、ホストに知らせる（読み込み直さずに、出る・消える）。
 * 設定で指された状態の「もの」と、同じ id の利用者（自分）のページの頭には、ページへのリンクを描かせる（描くのは、組み立てる側が渡したポート。小窓には、出さない）。
 *
 * 名前つきの置き場所（管理の、利用者のページ）: 利用者の頭と小窓と、同じ仕組み（置き場所の名前と、設定の鍵だけが違う。操作の口だけ。リンクは、無い）。
 *
 * 利用者を出した時の調べ（userActions.seen・adminUserActions.seen）: ホストがその置き場所に利用者を出すと（wants を聞かれると）、操作を呼ぶ。同じ利用者の形では 1 回。失敗は、何も出さない。
 * 調べの操作と状態は、ページに描かない。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {UserActionsSettings} settings
 * @param {Caller} who いまの利用者
 * @param {Watch} watch 状態を、読んで、見続ける口
 * @param {Assembly} assembly
 * @param {MisskeyHost} host
 * @param {(HostPage & { href?: string }) | null} shown ページ（page の設定が在るとき）
 * @param {UserSites} sites 出す先の、置き場所の組
 * @param {WeakSet<object>} looked 調べを済ませた利用者の形
 * @throws 設定の操作か状態が、定義に無いとき。操作が、ものを 1 つ指す操作でないとき・指す「もの」が、揃っていないとき。page を書いて、page の設定が無いとき
 */
function userActionsOf(definition, views, { operations = [], page: linked, seen }, who, watch, { style, pageLink }, host, shown, { key, places }, looked) {
  if (seen !== undefined) {
    if (!views.some((view) => view.type === 'operation' && view.name === seen.operation)) {
      throw new Error(`設定 ${key}.seen の ${seen.operation} という操作が、定義 ${definition.name} にありません`)
    }
    if (!views.some((view) => view.type === 'state' && view.name === seen.state)) {
      throw new Error(`設定 ${key}.seen の ${seen.state} という状態が、定義 ${definition.name} にありません`)
    }
  }
  const subjects = operations.map((name) => {
    const view = views.find((candidate) => candidate.type === 'operation' && candidate.name === name)
    const subject = view?.type === 'operation' ? subjectOf(view) : null
    if (subject === null) throw new Error(`設定 ${key}.operations の ${name} は、定義 ${definition.name} の、ものを 1 つ指す操作ではありません`)
    return { name, ...subject }
  })
  const [entity, ...others] = [...new Set(subjects.map((subject) => subject.entity))]
  if (others.length > 0) throw new Error(`設定 ${key}.operations の操作が指す「もの」は、1 種類です（定義 ${definition.name}。書かれたのは ${[entity, ...others].join('、')}）`)
  const link = linked === undefined ? null : views.find((candidate) => candidate.type === 'state' && candidate.name === linked)
  if (link === undefined) throw new Error(`設定 userActions.page の ${linked} という状態が、定義 ${definition.name} にありません`)
  const linkedThing = link?.type === 'state' ? topThingOf(shapeOf(link.schema)) : null
  if (link !== null && linkedThing === null) throw new Error(`設定 userActions.page の状態 ${linked} の値は、「もの」ではありません（定義 ${definition.name}）`)
  if (link !== null && shown === null) throw new Error(`設定 userActions.page には、page の設定が要ります（定義 ${definition.name}。リンクの行き先は、ページです）`)
  if (who.identity === null) return
  // 指される「もの」を持つ状態のうち、引数なしで読めるもの（同じものの別の形を読む状態は、数えない）。コアが、指す先を探すときに、先に読む状態と、同じ決まり
  const holders = entity === undefined ? [] : views.flatMap((view) => {
    const required =
      view.type !== 'state' || view.external === undefined || view.external.input === null
        ? []
        : /** @type {{ required?: readonly string[] }} */ ((view.external.input).required ?? [])
    return view.type === 'state' && view.external?.of == null && required.length === 0 && holdersOf(views, entity).some((holder) => holder.state === view.name)
      ? [view.name]
      : []
  })
  /** @type {Set<() => void>} 指せる利用者か、リンクの要る利用者が、変わったときに呼ぶ相手（ホストと、置いてある要素） */
  const listeners = new Set()
  /** @type {Set<string>} いま、どれかの操作で指せる利用者の id */
  let acting = new Set()
  /** @type {Set<string>} いま、リンクの要る利用者の id */
  let linking = new Set()
  /** @type {Map<string, number>} 置いてある面で、操作の成り行き（実行の途中・開いている窓）が、まだ終わっていない利用者の id から、その面の数へ。指せなくなっても、終わるまで、置く先の要素を残す */
  const held = new Map()
  /** @type {Set<() => void>} 見えない所で生かしている面を、外す関数。答えの来ない要求の面は、プラグインが切られるまで残る */
  const stranded = new Set()
  host.watchDisabled?.(() => { for (const drop of [...stranded]) drop() })
  let told = ''
  const refresh = () => {
    acting = new Set(subjects.flatMap(({ name, field }) => session.candidates(name, field).filter((id) => session.can(name, { [field]: id }))))
    const things =
      link?.type === 'state' && linkedThing !== null && pageLink !== undefined
        ? instancesOf(shapeOf(link.schema), session.loaded(link.name).value, linkedThing.entity)
        : []
    linking = new Set(
      things.flatMap((thing) => (linkedThing !== null && typeof thing[linkedThing.key] === 'string' ? [(thing[linkedThing.key])] : [])),
    )
    const telling = JSON.stringify([[...acting], [...linking]])
    if (telling === told) return
    told = telling
    for (const listener of [...listeners]) listener()
  }
  const session = watch([...new Set([...holders, ...(seen === undefined ? [] : [seen.state]), ...(link === null ? [] : [link.name])])], refresh)
  /** @param {object} pointed ホストが出した利用者。調べを、この形で 1 回呼ぶ（描いている最中に呼ばれるので、後で） */
  const look = (pointed) => {
    if (seen === undefined || looked.has(pointed)) return
    looked.add(pointed)
    // NOTE: 調べられなくても、口が出ないだけ
    queueMicrotask(() => { void performed(session, seen.operation, { [seen.input]: pointed }) })
  }
  // 面に見せるのは、指される「もの」を持つ状態と、設定に書いた操作だけ（書いた順）。面は、同じセッションの覚えを見る
  const pointing = narrowedSession(session, (all) => regionOf(all, holders).filter((view) => view.type === 'state' || operations.includes(view.name))
    .sort((one, other) => (one.type === 'state' ? -1 : operations.indexOf(one.name)) - (other.type === 'state' ? -1 : operations.indexOf(other.name))))
  /** @param {UserSites['places'][number][0]} site 置き場所の名前 @param {boolean} withLink その置き場所に、ページへのリンクを出すか */
  const register = (site, withLink) => {
    host.place(site, {
      wants: (pointed) => {
        look(pointed)
        const { id } = pointed
        return acting.has(id) || held.has(id) || (withLink && linking.has(id))
      },
      mount: (container, { id }) => {
        // 置く先の要素の中は、横の並び（ホストの決まり）。リンク、操作の口の面、の順に、じかに並べる（面は、外せるように、入れ物を 1 つ挟む）
        const holder = document.createElement('div')
        container.append(holder)
        const unkeep = keepInClient(container, host)
        /** @type {(() => void) | null} いま描いてあるリンクを、外す関数 */
        let undo = null
        const redraw = () => {
          const wanted = withLink && linking.has(id) && pageLink !== undefined && shown !== null && link != null
          if (wanted === (undo !== null)) return
          if (!wanted) undo?.()
          undo = wanted
            ? pageLink(container, {
                site,
                path: shown.href ?? shown.path,
                title: shown.title,
                ...(shown.icon === undefined ? {} : { icon: shown.icon }),
                hint: link.text.name,
              })
            : null
        }
        redraw()
        listeners.add(redraw)
        // そのものが、もう見えていなければ、面は、何も描かない（置く先の要素は、ホストが、wants を聞き直して、外す）
        // NOTE: ホストとの約束で、mount はすぐ戻る。描く処理の失敗は、未捕捉の拒否として実行環境が伝える
        // 面で始めた操作が済んで、そのものが、指せなくなっても（止めた・消えた）、成り行き（待ち・済んだ印・誤りの窓）が終わるまでは、置く先の要素を残す:
        // 実行の途中と、そのあと、面の中に、開いた窓（dialog）が在るあいだ、この利用者について、描くものが在ると答え続ける。終わったら、ホストに、聞き直させる
        let flights = 0
        let holding = false
        /** @type {ReturnType<typeof setInterval> | null} */
        let polling = null
        /** 置く先の要素が消えた後も、成り行きが終わるまで、面を生かしているか */
        let kept = false
        const release = () => {
          if (polling !== null) clearInterval(polling)
          polling = null
          if (!holding) return
          holding = false
          const rest = (held.get(id) ?? 1) - 1
          if (rest > 0) held.set(id, rest)
          else held.delete(id)
        }
        const drop = () => {
          stranded.delete(drop)
          release()
          holder.remove()
        }
        const settle = () => {
          if (flights > 0 || polling !== null) return
          polling = setInterval(() => {
            // 面が描き直しを控えている間は、まだ出ていない窓が在りうる
            if (
              flights > 0 ||
              hasOpenWindow(holder) ||
              /** @type {{ isUpdatePending?: boolean } | null} */ (holder.firstElementChild)?.isUpdatePending === true
            ) return
            if (kept) drop()
            else release()
            if (!acting.has(id)) for (const listener of [...listeners]) listener()
          }, COURSE_POLL_IN_MS)
        }
        /** @type {Session} この面のセッション。実行を、数える（読みと覚えは、同じ） */
        const tracked = {
          ...pointing,
          invoke: (...given) => (async function* following() {
            flights += 1
            if (!holding) {
              holding = true
              held.set(id, (held.get(id) ?? 0) + 1)
            }
            try {
              yield* pointing.invoke(...given)
            } finally {
              flights -= 1
              settle()
            }
          })(),
        }
        if (entity !== undefined) void dom({ container: holder, place: 'attached', site, ...(style === undefined ? {} : { style }) }).point({
            session: tracked,
            appName: definition.name,
            entity,
            id,
          })
        return () => {
          listeners.delete(redraw)
          unkeep()
          undo?.()
          if (flights === 0 && !hasOpenWindow(holder)) {
            release()
            holder.remove()
            return
          }
          // 利用者の小窓は、待ちの間にマウスが離れると閉じる。誤りの窓と、やり直しが効くように、面は見えない所で生かす
          kept = true
          holder.setAttribute('data-surface-kept', '')
          holder.hidden = true
          document.body.append(holder)
          stranded.add(drop)
          settle()
        }
      },
      subscribe: (changed) => {
        listeners.add(changed)
        return () => { listeners.delete(changed) }
      },
    })
  }
  for (const [site, withLink] of places) register(site, withLink)
  refresh()
}

/** 置いた面の、成り行きの窓が閉じたかを、見に行く間隔 */
const COURSE_POLL_IN_MS = 100

/** 置く先の要素が、文書から外れた・戻ったことを知る要素の名前 */
const ANCHOR = 'honiplug-surface'

/**
 * 置く先の要素が、文書から外れるか、戻るか、移るたびに、moved を呼ぶ要素を作る
 * @param {() => void} moved
 * @returns {HTMLElement}
 */
function anchorOf(moved) {
  // COMPAT: 外れたことを、そのときに知るには、カスタム要素の class が要る
  if (customElements.get(ANCHOR) === undefined) {
    customElements.define(ANCHOR, class extends HTMLElement {
      /** @type {(() => void) | undefined} */
      moved
      connectedCallback() { this.moved?.() }
      disconnectedCallback() { this.moved?.() }
    })
  }
  const anchor = /** @type {HTMLElement & { moved?: () => void }} */ (document.createElement(ANCHOR))
  anchor.style.display = 'contents'
  anchor.moved = moved
  return anchor
}

/**
 * ページと、タイムラインのボタンの小窓の面を、置く先の要素に置く。本家は、離れたページと、閉じた窓の中身を、外して取っておくが、
 * 文書から外れた面は描かれず、成り行きの窓も出ない。そこで、面で始めた操作の途中で外れたら、面を見えない所へ移して、
 * 答えが来て、出した窓が閉じるまで、生かす（利用者の小窓の面と同じ）。置く先の要素が戻ったら、面も戻す。
 * @param {Element} container ホストが渡した、置く先の要素
 * @param {Definition} definition 面に出す定義
 * @param {MisskeyHost} host
 * @param {(holder: HTMLElement, definition: Definition) => void} mount holder に、definition の面を置く
 * @returns {() => void} 外す
 */
function keptSurface(container, definition, host, mount) {
  const holder = document.createElement('div')
  /** 実行の途中の操作の数 */
  let flights = 0
  /** ホストが外したか、切られて外したか（以後は移さない） */
  let removed = false
  /** @type {ReturnType<typeof setInterval> | null} */
  let polling = null
  /** @type {(() => void) | undefined} */
  let unwatch
  const away = () => holder.hasAttribute('data-surface-away')
  const finish = () => {
    if (polling !== null) clearInterval(polling)
    polling = null
    unwatch?.()
    unwatch = undefined
  }
  const back = () => {
    finish()
    holder.removeAttribute('data-surface-away')
    holder.hidden = false
    anchor.append(holder)
  }
  const drop = () => {
    removed = true
    finish()
    holder.remove()
  }
  const leave = () => {
    holder.setAttribute('data-surface-away', '')
    holder.hidden = true
    document.body.append(holder)
    // このプラグインが切られたら、待たずに外す
    unwatch = host.watchDisabled?.(drop)
    polling = setInterval(() => {
      // 面が描き直しを控えている間は、まだ出ていない窓が在りうる
      if (
        flights > 0 ||
        hasOpenWindow(holder) ||
        /** @type {{ isUpdatePending?: boolean } | null} */ (holder.firstElementChild)?.isUpdatePending === true
      ) return
      if (removed) drop()
      else back()
    }, COURSE_POLL_IN_MS)
  }
  const anchor = anchorOf(() => {
    if (removed) return
    // 実行の途中に移すと、フォームは始まりの状態に戻る。結果も失敗もまだ無い姿は、実行の途中（kit/misskey/course.js）
    if (flights > 0) holder.setAttribute('data-surface-kept', '')
    if (anchor.isConnected) {
      if (away()) back()
    } else if (flights > 0 && !away()) leave()
  })
  const land = () => {
    flights -= 1
    if (flights === 0) holder.removeAttribute('data-surface-kept')
  }
  /** @type {Definition} 面の実行を、数える定義 */
  const tracked = {
    ...definition,
    connect: (caller) => {
      const session = definition.connect(caller)
      return {
        ...session,
        invoke: (...given) => (async function* following() {
          flights += 1
          let landed = false
          const arrive = () => {
            if (!landed) land()
            landed = true
          }
          try {
            for await (const element of session.invoke(...given)) {
              // 最後の答えは、面が描く前に、途中でなくす
              if (element.last) arrive()
              yield element
            }
          } finally {
            arrive()
          }
        })(),
      }
    },
  }
  anchor.append(holder)
  container.append(anchor)
  keepInClient(holder, host)
  mount(holder, tracked)
  return () => {
    removed = true
    anchor.remove()
    if (away()) return
    if (flights === 0 && !hasOpenWindow(holder)) holder.remove()
    else {
      holder.setAttribute('data-surface-kept', '')
      leave()
    }
  }
}

/**
 * @param {Element | ShadowRoot} root
 * @returns {boolean} その中（影の木の中も）に、出させている窓が在るか
 */
function hasOpenWindow(root) {
  for (const element of root.querySelectorAll('*')) {
    // 部品が窓をホストに出させている間は、部品の要素に data-window-open が付く（kit/misskey/course.js の WINDOW_OPEN）
    if (element.hasAttribute('data-window-open') || (element instanceof HTMLDialogElement && element.open)) return true
    if (element.shadowRoot !== null && hasOpenWindow(element.shadowRoot)) return true
  }
  return false
}

/**
 * セッションを、一部の状態と操作だけが見えるセッションに見せる。実行と読みと覚えは、元のセッションのまま。
 * @param {Session} session
 * @param {(views: readonly View[]) => View[]} keep describe() の結果から、見せるものを選ぶ
 * @param {boolean} [arranged] 配置（区画の並び）を、そのまま渡すか。省くと、渡さない
 * @returns {Session}
 */
function narrowedSession(session, keep, arranged = false) {
  return {
    ...session,
    describe: () => keep(session.describe()),
    // 配置（区画の並び）は、定義の全体についてのものなので、状態を選んで描くときは、渡さない（present の順のまま置かれる）。
    // NOTE: shortcut: 一部の状態を除くだけのときは、そのまま渡す（除いた状態を、区画から外しては、いない）。配置を持つ定義に、どのページにも残る面を足すときに、外す
    arrange: arranged ? session.arrange : () => null,
  }
}

/**
 * 定義を、一部の状態と操作だけが見える定義に見せる。実行と読みは、元の定義のまま。
 * @param {Definition} definition
 * @param {(views: readonly View[]) => View[]} keep describe() の結果から、見せるものを選ぶ
 * @param {boolean} [arranged] 配置（区画の並び）を、そのまま渡すか。省くと、渡さない
 * @returns {Definition}
 */
function narrowedTo(definition, keep, arranged = false) {
  return { ...definition, connect: (caller) => narrowedSession(definition.connect(caller), keep, arranged) }
}

/**
 * @param {readonly View[]} views describe() の結果
 * @param {readonly string[]} stateNames
 * @returns {View[]} その状態と、dom アダプターが、その状態の中のものの所に置くもの（その状態が含むものの操作と、そのものの別の形を読む状態）
 */
function regionOf(views, stateNames) {
  /** @param {string} entity ものの名前 */
  const held = (entity) => holdersOf(views, entity).some((holder) => stateNames.includes(holder.state))
  return views.filter((view) => {
    if (view.type === 'state') {
      const of = view.external?.of ?? null
      return stateNames.includes(view.name) || (of !== null && held(of.entity))
    }
    const subject = subjectOf(view)
    return subject !== null && held(subject.entity)
  })
}

/**
 * ノートのメニューの項目を出す関数を作る。
 *
 * メニュー: ホストが、指したノートを渡して呼ぶたびに、新しいセッションをつなぎ、排他な操作の組（コアが表現から導いたもの）のうち、
 * そのノートについて、いま実行できる側の操作を、項目の記述（データ）にして返す。描くのは、ホスト。部品は選ばない。
 * どちらの側かが、まだ分からない組は、コアが「確かめるために読む」と答えた状態を読んでから決める（そのあいだは Promise）。
 * 読むのは、作者の read（ホストが、もう持っている答えを使うかは、アプリのインフラ層が決める。ここは、知らない）。
 * 押されたら、設定に書いた実績をホストに付けさせてから、始められた操作を、成り行きを描くポートへ渡す（ポートが、実行して、待ち・済んだ印・誤りの窓を描く）。
 * ポートは、組み立てる側が渡す。省くと、dom アダプターの follow で、文書の body に置いた面に描く（部品は、スタイルが、要件から選ぶ。ホストは、何も出さない）。
 * @param {Definition} definition
 * @param {readonly View[]} views 登録のときの describe() の結果
 * @param {NoteMenuSettings} items
 * @param {MisskeyHost} host
 * @param {() => Caller} person
 * @param {Course} course 成り行きを描くポート
 * @returns {ProvideNoteMenu}
 * @throws 設定に名前のある操作が、どの排他な操作の組にも入っていないとき
 */
function noteMenuOf(definition, views, items, host, person, course) {
  const members = exclusiveSetsOf(views).flatMap((set) => set.members.map((member) => member.operation))
  const strangers = Object.keys(items).filter((name) => !members.includes(name))
  if (strangers.length > 0) {
    throw new Error(`設定 noteMenu の ${strangers.join('、')} は、定義 ${definition.name} の、排他な操作の組に入っていません（メニューに出せるのは、排他な操作の組だけです）`)
  }
  return ({ note }) => {
    course.prepare()
    // メニューを組み立てるたびに、新しいセッションをつなぐ。前に開いたときの覚えを使わず（本家も、開くたびに読む）、身元も、そのときのものになる
    const session = definition.connect(person())
    const now = session.describe()
    return exclusiveSetsOf(now)
      .filter((set) => set.members.some((member) => Object.hasOwn(items, member.operation)))
      .flatMap(/** @returns {(MenuEntry | Promise<MenuEntry>)[]} */ (set) => {
        /** @type {Side[]} */
        const sides = set.members.map((member) => ({
          operation: member.operation,
          subject: { field: member.field, id: note.id },
          refs: { [member.field]: note.id },
        }))
        const open = () => sides.filter((side) => session.can(side.operation, side.refs))
        /** @param {Side} side */
        const entry = (side) =>
          entryOf(now, items, host, side, () => {
            course.follow({ session, appName: definition.name, operation: side.operation, subject: side.subject })
          })
        // 確かめるために読むものが無ければ、いま決まる。どちらも実行できない組（ログインしていない、など）は、項目を出さない
        if (sides.every((side) => session.undetermined(side.operation, side.refs).length === 0)) return open().map(entry)
        return [(async () => {
          for (const side of sides) {
            // 前の側のために読んだ分は、ここでは、もう挙がらない（同じ状態を、2 度は読まない）
            for (const wanted of session.undetermined(side.operation, side.refs)) {
              const read = await session.load(wanted.state, wanted.input)
              if (!read.ok) throw failureOf(read.error)
            }
          }
          const decided = open()
          if (decided.length !== 1) throw failureOf(session.refusal(sides[0].operation, sides[0].refs) ?? UNDECIDED)
          return entry(decided[0])
        })()]
      })
  }
}

/**
 * @param {readonly View[]} views メニューを組み立てたときのセッションの describe() の結果
 * @param {NoteMenuSettings} items
 * @param {MisskeyHost} host
 * @param {Side} side 項目にする側
 * @param {() => void} begin その側の操作を、メニューを組み立てたときのセッションで始めて、成り行きを描かせる
 * @returns {MenuEntry}
 */
function entryOf(views, items, host, side, begin) {
  const view = views.find((candidate) => candidate.type === 'operation' && candidate.name === side.operation)
  const { icon, achievement } = Object.hasOwn(items, side.operation) ? items[side.operation] : {}
  return {
    text: view?.text.name ?? side.operation,
    ...(icon === undefined ? {} : { icon }),
    ...(view?.type === 'operation' && view.weight === weight.danger.code ? { danger: true } : {}),
    action: () => {
      // 本家と同じ順。実績は、操作の成功を待たずに付ける
      if (achievement !== undefined) host.claimAchievement(achievement)
      begin()
    },
  }
}

/**
 * @param {ElementError} error コアが運んだ断り
 * @returns {Failure} 出どころ（サーバーの断りの code と id）があれば、それを、無ければ、コアの断りの種類を、code にする。文言は、そのまま
 */
const failureOf = ({ code, message, origin }) => ({ code: origin?.code ?? code, id: origin?.id ?? null, message })
