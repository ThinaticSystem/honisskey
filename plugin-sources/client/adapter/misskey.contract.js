/**
 * Misskey のプラグインとして載るときの約束のうち、型で公開するもの。
 * 本物のホスト（本家の frontend に、差し込み口を足した側）を書く人が読むのは、このファイルの「ホストの口」だけ。
 * ホストは、MisskeyHost の形の object を 1 つ作って、host/misskey.js の install に渡す。ライブラリも、宣言も、アダプターの中も、知らなくてよい。
 * ホストが持つのは、入口の枠だけ（ノートのメニューの中の、項目の置き場所と、ページの経路・題の枠と、ナビゲーションの項目と、どのページにも残る面の置き場所と、本家の画面の中の、名前つきの置き場所
 * = アバターの上・利用者のページの頭・利用者の小窓・管理の利用者のページと、ウィジェットの一覧の名前・置いた先の枠と、利用者ごとの設定の置き場）と、プラグインごとの保存の置き場。
 * ほかの表示は、ライブラリが描く。
 * アプリのインフラ層を書く人が読むのは、「入口に添えるもの」（Provided）だけ。
 * このファイルは、ほかのどのファイルも読み込まない。持つのは、型だけ。
 * NOTE: 名前（口の名前、項目の名前、provided）は、すべて仮
 */

/**
 * @typedef {{ title: string, mount: (container: Element) => () => void }} HostTimelineButton
 *   タイムラインの見出しのボタンを押すと開く、小さな窓の中身。title は、窓の題。mount は、初めて窓を開いた時に 1 度だけ呼ぶ（窓を閉じても、外さない）
 */

/**
 * ホストの口。
 *
 * @typedef {{ readonly id: string, readonly [key: string]: unknown }} HostNote
 *   本家の形のままのノート。アダプターが読むのは id だけ。ほかの項目は、機能ごとのインフラ層が、宣言の形へ写す
 * @typedef {{ readonly note: HostNote, readonly state: Promise<unknown> }} NotePointed
 *   メニューで指されたノートと、ホストが、もう呼んである notes/state の答え（本家の応答のまま。呼び出しが失敗したら、拒否される Promise）
 * @typedef {{ text: string, icon?: string, danger?: boolean, action: () => void }} MenuEntry
 *   メニューの項目の記述。データだけで、描くのは、ホスト。text は、表示名。icon は、絵（本家の書体のクラス名。設定に無ければ、鍵ごと無い）。
 *   danger は、危険な操作のときだけ真（そうでなければ、鍵ごと無い）。action は、押されたときに、ホストが、引数なしで 1 度呼ぶ。
 *   action は、すぐ戻る。待ち・済んだ印・誤りの窓は、ライブラリが、文書の body に置いた面に描く（ホストは、何も出さない）
 * @typedef {{ code: string, id: string | null, message: string }} Failure
 *   失敗の値。サーバーが断ったときは、code と id が、サーバーの断りの code と id、message が、サーバーの文言。
 *   ライブラリの確かめで断ったとき・通信できないときは、code が、ライブラリの断りの種類（unavailable・failed など）で、id は null
 * @typedef {(pointed: NotePointed) => readonly (MenuEntry | Promise<MenuEntry>)[]} ProvideNoteMenu
 *   項目の記述の並びを返す。どちらの項目かが、まだ分からないあいだは、Promise（答えが分かると、項目の記述になる。分からずに終われば、Failure で拒否される）。
 *   出す項目が無ければ（ログインしていない、など）、空の並び
 * @typedef {{ path: string, title: string, icon?: string, mount: (container: Element) => () => void }} HostPage
 *   path は、経路（`/my/favorites` の形）。ホストに、前からある経路なら、そのページを置き換え、無い経路なら、新しい経路として足す（どのプラグインも、同じ口で足せる。
 *   新しい経路は、ログインが要る経路として足す）。title と icon は、ホストのページの枠に出す、題と絵（絵は、設定に無ければ、鍵ごと無い）。
 *   mount は、その経路が、初めて描かれたときに、ホストが、置く先の要素を渡して、1 度呼ぶ。置く先の要素は、中身の無い、このページだけの要素。
 *   置く先の要素の中は、全部、ライブラリが描く（ホストは、中に、何も描かない。ホストが描くのは、ページの題の枠だけ）。
 *   返るのは、外す関数。ホストが、そのページを捨てるときに、引数なしで 1 度呼ぶ。
 *   経路から離れても、ホストは、ページを、しばらく生かしておく（本家の、ページの控え）。そのあいだ、置く先の要素は、文書から外れ、戻ると、また繋がる（mount は、呼び直されない）
 * @typedef {{ path: string, title: string, icon?: string }} NavigationItem
 *   ナビゲーションの項目の記述。データだけで、描くのは、ホスト（本家の、ナビゲーションの項目の並びに、1 つ足す。利用者が、並びに入れていなければ、「もっと！」の中に出る）。
 *   path は、行き先の経路。title は、項目の名前。icon は、絵（本家の書体のクラス名。無ければ、ホストの既定の絵）
 * @typedef {{ indicate: (on: boolean) => void, show: (on: boolean) => void }} NavigationHandle
 *   indicate は、足した項目の、印（項目の横の、光る点。本家が、通知などに付けるもの）を、付ける・消す関数。初めは、付いていない。
 *   show は、項目を、出す・隠す関数。初めは、出ている（ページの中身の全部が、いまは使えないと分かったときに、アダプターが隠す）
 * @typedef {{ mount: (container: Element) => () => void }} HostPersistent
 *   どのページにも残る面（利用者が、ほかのページへ移っても、続いていることを見せて、止められる、小さい面。再生中の曲・続いている通話や配信・送っている途中のファイル、など）。
 *   mount は、ホストが、置く先の要素を渡して、1 度呼ぶ。返るのは、外す関数。置く先の要素は、中身の無い、この面だけの要素で、ページが替わっても、文書に繋がったまま。
 *   ホストが決めるのは、置き場所だけ: どの層に（ページより上、ドロワー・窓・メニュー・知らせより下）、どの角に、ホストの枠（下の帯など）を避けて、どれだけ空けて置くか、
 *   画面に収める上限の幅と高さ、ホストの、ほかの浮いたもの（知らせ・接続の表示）を、面の分だけ、ずらすこと。
 *   置く先の要素の中は、箱の見た目（背景・影・角丸・余白・幅）も含めて、全部、ライブラリが描く（ホストは、中に、何も描かない。箱も、描かない）
 * @typedef {{ show: (on: boolean) => void }} PersistentHandle
 *   show は、面を、出す・消す関数。初めは、消えている（見せるものが在るあいだだけ、アダプターが出す）。消えているあいだ、面は、場所を取らず、支援技術にも出ない
 * @typedef {{ name: string, title: string, icon?: string, link?: { path: string, title: string }, mount: (container: Element) => () => void }} HostWidget
 *   ウィジェット（利用者が、横の欄などに、選んで置く、小さい箱）。データだけで、枠を描くのは、ホスト（本家のウィジェットと、同じ枠・同じ仕組み）。
 *   name は、そのプラグインの中で、ほかと重ならない名前（英数字と `_`・`.`・`-`）。ホストが、頭に印とプラグインの id を付けて、本家やほかのプラグインのウィジェットの名前と分け、利用者の、保存される並びに、その名前で入る。
 *   title は、ウィジェットの一覧（「ウィジェットを編集」の選択肢）・題の帯・設定の窓に出す名前。icon は、題の帯の絵（本家の書体のクラス名。無ければ、ホストの既定の絵）。
 *   link は、題の帯の右に出す、クライアントの中の経路へのリンク（絵は、ホストの、右向きの矢印。title は、吹き出しと、読み上げの名前）。無ければ、出さない。
 *   mount は、置かれたウィジェットごとに、ホストが、置く先の要素を渡して呼ぶ（同じウィジェットが、同時に、いくつも置かれることがある: 利用者が 2 つ置いた・設定の窓の見本）。
 *   置く先の要素は、中身の無い、その 1 つだけの要素。中は、全部、ライブラリが描く（ホストは、中に、何も描かない）。返るのは、外す関数。ホストが、そのウィジェットを捨てるときに、引数なしで 1 度呼ぶ。
 *   ホストが持つのは、枠だけ: 一覧の名前、題の帯（絵・題・右のリンク）、設定（「ヘッダーを表示」「高さ」。既定は、出す・300px）とその窓、箱の高さと、はみ出した中身の送り、
 *   編集のときの、並べ替えの取っ手・設定の口・外す口、並びの保存。どれも、本家のウィジェットと、同じもの。
 *   プラグインが載っていないとき、保存された並びに残った名前のウィジェットは、出さない（ホストが知らない名前のウィジェットと、同じ。並びからは、消さない。プラグインが戻れば、また出る）。
 *   編集のときは、ホストの、代わりの枠（「プラグイン」「利用できません」と、名前）になり、外せる
 * @typedef {{ show: (on: boolean) => void }} WidgetHandle
 *   show は、足したウィジェットを、出す・隠す関数。初めは、出ている（ウィジェットの中身が、いまは使えないか、いまの利用者には見せないものと分かったときに、アダプターが隠す）。隠しているあいだ、ウィジェットの一覧に、名前が出ず、
 *   置いてあるウィジェットも、出ない（場所も取らない。保存された並びからは、消さない。出し直せば、また出る）。編集のときは、出て、外せる（本家が、使えないサーバーで、その機能のウィジェットを出さないのと、同じ出方）
 * @typedef {{ key: string, label: string, texts: readonly string[], parent?: string }} HostSettingsItem
 *   設定の面の項目 1 つ（ホストが、本家の設定の検索の索引の「プラグイン」の下に、プラグインの表示名を親にして足す。探す言葉には、プラグインの表示名と id も入れる）。
 *   key は、面の中で重ならない鍵。label は、表示名。texts は、探す文（説明）。parent は、外側の項目の鍵（折りたたみの中の入力だけが持つ）
 * @typedef {{ mount: (container: Element, marked?: string | null) => () => void, items: readonly HostSettingsItem[] }} HostSettings
 *   利用者ごとの設定の面（本家の「設定 → HoniPlug」の中の、そのプラグインの表示名の節）。mount は、そのページが描かれるたびに、ホストが、置く先の要素を渡して呼ぶ。
 *   marked は、そのページが、検索の結果の項目を示して開かれたときの、その項目の鍵（本家の SearchMarker と同じに、面がその所を光らせて、見える所まで送る。折りたたみの中の項目は、閉じているあいだ、折りたたみを光らせる）。
 *   置く先の要素の中は、全部、ライブラリが描く（ホストが描くのは、節の題と、区切りだけ）。返るのは、外す関数。
 *   登録していないプラグインには、節が無い。どのプラグインも登録していなければ、ページは、本家と同じ
 * @typedef {{ read: () => Promise<unknown>, write: (value: unknown) => Promise<void>, watch: (changed: (value: unknown) => void) => () => void }} HostStorage
 *   いまの利用者の、このプラグインの保存の置き場。値は、JSON にできる値 1 つで、丸ごと置き換える。中身の意味は、ホストは知らない。
 *   read は、書いていなければ undefined。watch は、値が書かれるたび（ほかの端末・タブを含む）に、新しい値を渡して呼ぶ。返るのは、やめる関数
 * @typedef {object} HostChannelHandlers channel の知らせの受け口
 * @property {(type: string, body: unknown) => void} [message] channel の知らせ。`main` では、頭がこのプラグインの id（`<id>:`）の知らせだけ
 * @property {() => void} [connected] サーバーが channel に入れた（本体の channel（名前に `:` が無い）は、つながった）。これより後の知らせは届く。初回も、つなぎ直しの後も呼ぶ
 * @property {() => void} [disconnected] つながりが切れた。次の connected まで、知らせは届かない
 * @typedef {{ subscribe: (channel: string, handlers: HostChannelHandlers) => () => void }} HostStream
 *   本体の WebSocket 1 本を分け合う。同じ名前の channel は、サーバーに入るのは 1 回だけ。返るのは、出る関数（2 度呼んでもよい）
 * @typedef {{ readonly policies: Readonly<Record<string, unknown>>, readonly settings: unknown }} HostAccount
 *   ログインしている利用者の、このプラグインの分だけ。policies は、ロールの決まりのうち頭が `<id>:` の物（頭を取った名前）。
 *   settings は、利用者ごとの設定（本家の `$i.pluginSettings` の、このプラグインの分。保存していなければ null）
 * @typedef {{ readonly id: string, readonly [key: string]: unknown }} HostUser
 *   本家の形のままの利用者。アダプターが読むのは id だけ（HostNote と同じ扱い）
 * @typedef {{ userId: string, link?: boolean, preview?: boolean }} PartProps
 *   貸す部品の中身。userId の利用者を描く。link と preview は、avatar だけが読む（本家の MkAvatar と同じ: 利用者のページへのリンクと、乗せると出る紹介の窓）
 * @typedef {{ update: (props: PartProps) => void, remove: () => void }} PartHandle
 *   update は、中身を差し替える（知らない利用者になったら、何も描かない）。remove は、外す（2 度呼んでもよい）
 * @typedef {{ answered: Promise<boolean | null>, close: () => void }} ConfirmHandle
 *   answered は、実行する口が押されたら true、やめる口・Esc・外の押下なら false、close で閉じたら null（答えを返さずに閉じた）
 * @typedef {{ closed: Promise<void>, close: () => void }} AlertHandle
 * @typedef {{ done: (label?: string) => void, close: () => void }} WaitingHandle
 *   done は、済んだ印を 1 秒出してから閉じる（label は、読み上げの文。省くと「完了」）。close は、すぐ閉じる
 * @typedef {object} HostDialog 本家の確かめ・誤り・待ちの窓。題と文は、本家と同じく MFM として描く。
 *   窓を閉じると、フォーカスは開く前の要素へ戻る（消えていれば、いちばん近い口へ）
 * @property {(options: { title?: string, text: string, ok?: string, cancel?: string }) => ConfirmHandle} confirm 注意の図の確かめの窓
 * @property {(options: { title?: string, text: string }) => AlertHandle} alert 誤りの窓（役割は alertdialog）
 * @property {(options: { label: string, text?: string }) => WaitingHandle} waiting 回る印の窓。Esc と外の押下では閉じない
 * @typedef {object} HostTips 本家の「ヒントとコツ」の保存先。key は、プラグインの中の名前（ホストが `honiplug:<id>:` を付ける）
 * @property {(key: string) => boolean} isClosed もう閉じたか（本家の「全部隠す」の後も true）
 * @property {(key: string) => void} close 閉じたことを覚える
 * @property {() => void} closeAll 本家の「全部隠す」と同じ
 * @property {(changed: () => void) => () => void} watch 保存が変わったら呼ぶ。返るのは、やめる関数
 * @typedef {{ avatar: HostUser, 'user.header': HostUser, 'user.popup': HostUser, 'admin.user': HostUser }} Places
 *   名前つきの置き場所（本家の画面の中の、決まった所）の名前から、そこで指されるものへ。名前は、閉じた一覧（足すのは、本家の機能でも、使い道を 2 つ以上言える所だけ）。
 *   - avatar: 利用者のアバター（本家の MkAvatar）の中。オンラインの印の次。アバターが出る所の、どこにでも在る（タイムライン・通知・一覧・プロフィール・ナビゲーション）。
 *     置く先の要素は、アバターと同じ大きさで、絵の上に重なり、押せず（pointer-events: none）、支援技術から隠してある（aria-hidden）。飾り（印）のための所
 *   - user.header: 利用者のページの頭（本家の pages/user/home.vue）の、操作の並びの中。「…」の口の手前（その右に、フォローの口）。その利用者を指す操作の口のための所。
 *     置く先の要素は、「…」の口と、下の端を揃えて、横に並び、右に 4px 空ける。ログインしているときだけ、在る
 *   - user.popup: 利用者の小窓（本家の MkUserPopup。アバターや名前に、マウスを乗せると出る）の右上。「…」の口の左（上から 8px、右から 76px）。その利用者を指す操作の口のための所。
 *     ログインしているときだけ、在る。登録が、いくつ在っても、置く先の要素は、右から左へ、4px ずつ空けて、横に並ぶ
 *   - admin.user: 管理の、利用者のページ（本家の pages/admin-user.vue）の「モデレーション」の、凍結のスイッチの下（その下に、パスワードのリセットなどの口の行）。その利用者を指す、管理の操作の口のための所。
 *     置く先の要素は、登録ごとに、縦の並びの 1 行（行のあいだは、並びのもの）。その画面を開ける利用者（モデレーター・管理者）だけが、見る（操作を実行できるかは、ホストは見ない。宣言の条件が決める）
 *   どの置き場所も、描くものが在ると答えた登録が無ければ、置く先の要素は作られず、場所を取らない
 */

/**
 * @template TPointed
 * @typedef {object} PlaceProvider 名前つきの置き場所へ、描くもの。ホストは、その置き場所を描くたびに、指されたものについて、聞く
 * @property {(pointed: TPointed) => boolean} wants
 *   指されたものについて、描くものが在るか。同期に答える（通信しない）。偽なら、ホストは、置く先の要素も作らない（アバターは、画面に何百も出る）
 * @property {(container: Element, pointed: TPointed) => () => void} mount
 *   wants が真のものについて、ホストが、置く先の要素を渡して呼ぶ。置く先の要素は、中身の無い、この登録だけの要素。中は、全部、ライブラリが描く（ホストは、何も描かない）。
 *   返るのは、外す関数。ホストが、置く先の要素を捨てるとき（その所が消えた、指すものが替わった、wants が偽になった）に、引数なしで 1 度呼ぶ
 * @property {(changed: () => void) => () => void} [subscribe]
 *   wants の答えが変わったら、changed を呼ぶ。ホストは、出ている置き場所について、wants を聞き直す（読み込み直さずに、出る・消える）。返るのは、やめる関数
 */

/**
 * @typedef {object} MisskeyHost ホストの口。ただの関数とデータの集まり（どの関数も、this に頼らない）
 * @property {() => { id: string, username: string, name?: string | null, avatarUrl?: string | null, isAdmin?: boolean, isModerator?: boolean } | null} user
 *   いまの利用者。ログインしていなければ null。name は、表示の名前、avatarUrl は、アイコンの URL（どちらも、ホストが持っていれば）。
 *   isAdmin は、サーバーの管理者か、isModerator は、モデレーターか（本家の、ログインしている利用者の情報と、同じ名前。ホストが言わなければ、どちらでもないものとして扱う。
 *   画面に、管理の口を出すかを決めるためのもので、権限の確かめは、サーバーがする）
 * @property {() => string} language 表示の言語（本家の lang。`ja-JP` の形）
 * @property {string} origin API の送り先の origin（`https://example.social` の形。末尾に / を付けない）
 * @property {() => string | null} token 利用者のトークン。ログインしていなければ null
 * @property {(provide: ProvideNoteMenu) => void} noteMenu
 *   ノートのメニューの差し込み口へ、項目を出す関数を登録する。ホストは、メニューを組み立てるたびに、指されたノートと、もう呼んである notes/state の答えを渡して、provide を呼ぶ
 * @property {(page: HostPage) => void} page 経路を、ホストのページの枠に登録する
 * @property {(item: NavigationItem) => NavigationHandle} navigation ナビゲーションに、項目を 1 つ足す。ログインしている利用者にだけ、出る
 * @property {(surface: HostPersistent) => PersistentHandle} persistent どのページにも残る面を 1 つ足す。足した順に、同じ角に、積む
 * @property {<TName extends keyof Places>(name: TName, provider: PlaceProvider<Places[TName]>) => void} place
 *   名前つきの置き場所へ、描くものを登録する。登録は、置き場所ごとに、いくつでも受ける（プラグインが、いくつ在っても、同じ口。登録ごとに、置く先の要素を、別に用意する）。
 *   ホストは、登録の中身（何の印か、どの機能か）を知らない
 * @property {(widget: HostWidget) => WidgetHandle} widget
 *   ウィジェットを 1 つ足す。ウィジェットの一覧に、名前が出て、利用者が置くと、本家のウィジェットと同じ枠の中に、描かれる。同じ名前は、1 度だけ足せる（2 度めは、投げる）。
 *   ホストは、中身（何の一覧か、どの機能か）を知らない
 * @property {(button: HostTimelineButton) => WidgetHandle} [timelineButton]
 *   タイムラインの見出し（チャンネルの右）のボタンに、押すと開く小さな窓の中身を足す。ボタン自体（絵と名前）は、manifest の client.timelineButton の宣言から、ホストが出す。
 *   返るのは、ボタンを出す・隠すの口。宣言の無いプラグインの分は、何もしない。古いホストには無い
 * @property {(settings: HostSettings) => void} [settings]
 *   利用者ごとの設定の面を 1 つ足す。この口と storage は、プラグインごとに束ねて渡す（起こす口 launch が受け取る host だけが持つ。古いホストと、古い形の入口には、無い）
 * @property {HostStorage} [storage] このプラグインの保存の置き場
 * @property {(endpoint: string, params?: Record<string, unknown>) => Promise<unknown>} [api]
 *   本家の misskeyApi で送る。本文の無い答え（204）は null。サーバーが断ったら `{ code, id, message }` を投げる（届かなかったときなどは、そのままの例外）。
 *   `PLUGIN_BUSY`（プラグインの実体がふさがっていて、code が動く前の断り）は、100ms くらいから倍々に延ばして（1 回 1 秒まで）送り直し、合わせて 8 秒を過ぎたら投げる。
 *   この口から下の 5 つは、サーバーの一覧で起こすプラグインにだけ渡る（起こす口 launch が受け取る host。古いホストと、古い形の入口には、無い）
 * @property {HostStream | null} [stream] 知らせの口。利用者がリアルタイムモードを切っていれば null（pollingIntervalInMs の間隔で取り直す）。起こした時に決まる
 * @property {() => number} [pollingIntervalInMs] 取り直す間隔（本家の「ポーリング間隔」の設定の値）
 * @property {() => HostAccount | null} [account] ログインしていなければ null。通信しない（呼び出すたびに、写しを返す）
 * @property {(changed: () => void) => () => void} [watchAccount] account の中身が変わったら呼ぶ（`meUpdated` など）。返るのは、止める関数
 * @property {(turnedOff: () => void) => () => void} [watchDisabled] このプラグインが、この画面で切られた時に呼ぶ（管理 → プラグインの「無効にする」「取り消す」を、サーバーが受け付けた後に、受け付けるたびに 1 回。断られた時は呼ばない）。
 *   サーバーは、この後の要求を断るので、手元の後片付け（マイクを放すなど）は、要求の返事に頼らない。呼んだ先の例外で、管理の画面は止まらない。ほかの画面・ほかの人は、知らせない。返るのは、止める関数
 * @property {() => boolean} animation 動きの設定（本家の「アニメーション」。偽なら、利用者が、動きを減らしている）。Misskey の部品が、動く飾りを、止まった形に替える
 * @property {(element: HTMLElement, text: () => string | null) => void} [tooltip] 要素に、本家の吹き出し（v-tooltip と同じ箱・同じ間・同じ触り方）を付ける。text は出すたびに読み、null なら出さない。
 *   要素が文書から外れたら、出ている吹き出しは消す。この口の無いホストでは、部品は title 属性を使う
 * @property {(element: HTMLElement, name: 'avatar' | 'userName', props: PartProps) => PartHandle | null} [part]
 *   本家の部品（MkAvatar・MkUserName）を 1 つ、element の中に描く。大きさは element が決める（avatar は element いっぱい）。
 *   知らない利用者（knowUsers で知らせていず、自分でもない）か、element がホストの置き場の外にあれば null。
 *   element は、ホストが渡した置く先の要素（か、その中の要素の子孫）で、呼ぶ時には、そこに入っていること（文書に繋がっていなくてよい）。
 *   影の木の中の `<slot>` に見せるなら、element は、影の木を持つ要素の子にする（本家の CSS は、影の木の中に届かない）
 * @property {(users: readonly HostUser[]) => void} [knowUsers]
 *   このプラグインが、いま画面に出しうる利用者の全部（本家の UserLite のまま）。呼ぶたびに置き換わる。自分はホストが足す。
 *   サーバーの一覧で起こすプラグインにだけ渡る（起こす口 launch が受け取る host。古いホストには無い）
 * @property {(event: MouseEvent, link: HTMLAnchorElement, path: string) => void} [openLink]
 *   クライアントの中のリンクの動きを、本家の MkA と同じにする。path は、開く経路（pathOf で読み替えた物）。click と contextmenu の両方を渡す
 *   （click は、置かれた画面の中で移る。Ctrl などはブラウザーに任せ、Shift はウィンドウで開く。contextmenu は、本家と同じメニュー）。
 *   呼ぶのは、同じ origin の、別の窓でも保存でもないリンクだけ
 * @property {HostDialog} [dialog]
 * @property {(text: string) => void} [toast] 本家のトースト。見るためだけの物（読み上げはしない）
 * @property {HostTips} [tips] サーバーの一覧で起こすプラグインにだけ渡る
 * @property {(path: string) => string} [pathOf]
 *   プラグインが名乗った経路（`?` や `#` が付いていてもよい）を、開く経路へ読み替える。管理者が、ほかのプラグインとの重なりを避けて、別の経路を選んだ時に違う。
 *   page・navigation・navigate・ウィジェットの link は、ホストが読み替えるので、ここを呼ぶのは、画面の中の `<a href>` を作る時だけ。名乗っていない経路は、そのまま返る。
 *   この口と titleOf は、サーバーの一覧で起こすプラグインにだけ渡る。無ければ、経路はそのまま
 * @property {(path: string) => string | null} [titleOf]
 *   その経路のページの、管理者が選んだ題（選んでいなければ、宣言の先頭）。題の候補の宣言が無ければ null で、プラグインの題を使う
 * @property {(name: string) => void} claimAchievement 実績を付ける。もう付いているかは、ホストが見る
 * @property {(path: string) => void} navigate
 *   クライアントの中の経路（`/@alice` の形。問い合わせと、# より後も、付いていてよい）へ、ページを読み込み直さずに移る。
 *   ページの中の、同じ origin へのリンクが押されたときに、アダプターが呼ぶ（読み込み直すと、続いている処理（配信など）が、切れる）
 *
 * ホストが配っていて、Misskey の部品（kit/misskey）が頼るもの（口では、ない。文書の origin から読む）:
 * - 書体の絵（tabler-icons）の CSS。文書に読み込まれていること。部品は、絵の名前（ti-…）の字を、文書の CSS に聞く
 * - 絵文字の絵（Twemoji）。`/twemoji/<符号位置を - でつないだもの>.svg`（本家の char2twemojiFilePath と同じ決まり）
 * - 通知の小さい絵 `/static-assets/tabler-badges/bell.png`
 *
 * 配る側の約束（プラグインの束を置く人）: 通知の Service Worker `kit/misskey/notification-sw.js` は、kit/misskey/notification.js の隣に、同じ origin の、別のファイルとして置く
 * （部品が、自分のモジュールの場所 import.meta.url から、`./notification-sw.js` を登録する。束ねて配る人は、この 1 ファイルを、束ねた結果の隣に、そのまま置く）。
 * JavaScript の content-type で返し、古い控えを持たせない（毎回、確かめさせる）。範囲は既定（そのファイルの在るディレクトリ）で、ページを支配しないので、Service-Worker-Allowed は要らない。
 * 置いていなければ、通知は、ページから出す形（new Notification）になり、ボタンの付く通知は、出ない
 */

/**
 * 入口に添えるもの。
 *
 * @typedef {object} Provided ホストの実行ファイル（host/misskey.js）が、入口（globalThis.msie）の provided に添えて、アプリのインフラ層へ差し出すもの
 * @property {string} origin API の送り先の origin
 * @property {() => string | null} token 利用者のトークン。ログインしていなければ null
 * @property {() => string} language 表示の言語（本家の lang）
 * @property {() => readonly NotePointed[]} shown
 *   いま、ホストが見せているノート。ここで持つのは、いちばん新しく、メニューで指されたノート 1 つと、その notes/state の答え（まだ、メニューが開かれていなければ、空）
 */

export {}
