/**
 * モゴモゴの宣言が、外に求めるもの（ポート）の形。
 * 音そのもの（マイク・通話・再生）と、サーバーとの通信は、UI ではないので、このポートの向こうに置く。宣言が言うのは、状態と操作だけ。
 * 実装は 2 つ: 偽物（infra.fake.js。元の作者の操作感プレビューの偽のバックエンドを元にした、通信もマイクも使わないもの）と、
 * 本物（real/。プラグイン版の mogomogo の API と、ライブラリ mogomogo/client に繋ぐ）。
 * 元との対応（元は honisskey 9bf26d94d の packages/frontend/src/utility/mogomogo/。muttering.ts・ears.ts・users.ts・config.ts ほか）は、木の直下の MOGOMOGO.md
 */

/**
 * @typedef {import('./texts.js').Language} Language
 * @typedef {'left' | 'right' | 'mono' | 'stereo'} ChannelMode 入力の、どのチャンネルを送るか（元の CHANNEL_MODES）
 * @typedef {{ speak: boolean, listen: boolean }} Availability
 *   この利用者が、モゴモゴ出来るか（speak）・聞けるか（listen）。別々に決まる（元の utility/mogomogo/config.ts の canMogomogo・canListen = サーバーで使えて、ロールの決まり
 *   $i.policies.canMogomogo・canListenMogomogo が許す）。組み合わせは 4 つ: どちらも・聞くだけ・話すだけ・どちらも出来ない
 * @typedef {{ id: string, label: string }} InputDevice 入力の機器。label は、機器の名前（マイクの許可の前は、空のことがある）
 * @typedef {{ reconnecting: boolean, unreachable: boolean }} Troubled
 *   つながりの乱れ。reconnecting は、接続が切れて、つなぎ直している途中（元の myMogomogo.reconnecting・PrickedEar.reconnecting。そのあいだ、音は届かない）。
 *   unreachable は、生きている知らせ（キープアライブ）が、サーバーに届いていない（元の backendReachable が偽。続くと、終わる）。2 つは、別々に起こる。どちらの間も、止める・聞くのをやめるは、できる
 * @typedef {Troubled & { id: string, avatarUrl: string | null, live: boolean, listeners: number | null, deviceUnavailable: boolean, stopping: boolean, url: string }} Own
 *   自分のモゴモゴ。id は、利用者の id。live は、配信中か（元の myMogomogo.status が live）。listeners は、聞いている人数（配信中でなければ null）。
 *   deviceUnavailable は、前に選んだ入力の機器が見つからず、既定の機器を使っているか。stopping は、止めている途中か（元の myMogomogo.status が stopping。そのあいだも live は真）。url は、自分のモゴモゴを見る・変えるページの場所（サーバーの origin と、/mogomogo）
 * @typedef {{ devices: readonly InputDevice[], deviceId: string | null, channelMode: ChannelMode, monoInput: boolean, locked: boolean }} Inputs
 *   入力の設定。deviceId は、選んでいる機器（null は、既定の機器）。channelMode は、選んであるモード（機器がモノラルのあいだも、覚えたまま）。monoInput は、配信中の機器が、モノラルか
 *   （そのあいだ、送られるのは、どのモードでも同じ音。元の画面は、選択肢を「モノラル」1 つだけにする）。
 *   locked は、始めている・止めている・入力を替えている途中で、設定を変えられないか（元の isInputLocked）
 * @typedef {{ id: string, name: string, acct: string, url: string, avatarUrl: string | null, live: boolean, listening: boolean, connecting: boolean }} Broadcaster
 *   モゴモゴ中の人（自分を除く）。acct は、@ を付けた利用者名。url は、その利用者のページの場所（サーバーの origin と、/@利用者名）。live は、モゴモゴ中か（一覧に居るあいだ、真）。
 *   listening は、自分が、その人を聞いているか（繋いでいる途中も、真）。connecting は、繋いでいる途中か（元の prickedEars の status が connecting）
 * @typedef {{ reminder: boolean, reminderIntervalMinutes: number, statusNotification: boolean }} NotificationSettings
 *   アカウントに保存する、通知の設定（元の mogomogoNotificationSettings と同じ形）。無い・形が違う値は、インフラ層が、既定（有効・15 分・有効）にする
 * @typedef {{ id: string, enabled: boolean, intervalMinutes: number }} ReminderSettings リマインドの設定の、いまの姿
 * @typedef {{ id: string, enabled: boolean, notPermitted: boolean }} StatusNotificationSettings
 *   常時表示の通知の設定の、いまの姿。notPermitted は、この端末で、通知が許可されていないか（端末の事実。元の isReminderLimitedToForeground）
 * @typedef {{ reminder: ReminderSettings, statusNotification: StatusNotificationSettings | null }} Settings
 *   statusNotification の null は、この端末が、通知のボタンに対応しないこと（元の isStatusNotificationSupported が偽。元は、節ごと出さない）
 * @typedef {{ id: string, minutes: number, avatarUrl: string | null, url: string }} Reminder
 *   配信中のお知らせ 1 回分。id は、回ごとに違う。minutes は、始めてからの分（元の notifyStillMogomogoing の、経過を丸めた値）。avatarUrl は自分の絵、url は、押したときの行き先（モゴモゴのページ）
 * @typedef {{ mogomogoing: boolean, listeners: number, hosts: readonly string[], avatarUrl: string | null, url: string }} Ongoing
 *   続いていること（常時表示の通知の中身の元）。mogomogoing は、配信中か。listeners は、聞いている人数（配信中のとき）。hosts は、聞いている相手の名前（聞き始めた順。繋いでいる途中も含む）
 * @typedef {'sessionLost' | 'replaced' | 'rejected' | 'backendUnreachable' | 'connectionFailed' | 'moderator'} EndReason
 *   自分が止めたのでは、ないのに、終わったわけ（元の mogomogo/client の SessionEndReason の、stopped の外と、モデレーターに止められた = main の mogomogoStoppedByModerator）。
 *   聞き耳では、相手がやめた（流れてくる更新の stopped。モデレーターに止められた、も含む）は sessionLost
 * @typedef {{ id: string, role: 'speak' | 'listen', reason: EndReason, name: string | null }} Ended
 *   終わり 1 回分。id は、回ごとに違う。role は、自分のモゴモゴ（speak）か、聞き耳（listen）か。name は、聞いていた相手の名前（speak では null）
 * @typedef {Omit<Broadcaster, 'listening'> & Troubled & { listeners: number | null, volume: number, blocked: boolean }} Listened
 *   自分が聞いている相手（元の PrickedEar）。connecting は、繋いでいる途中か（そのあいだ、乱れは、どちらも偽）。listeners は、その人を聞いている人数（繋いでいる途中は null）。volume は、音量（0〜1。初めは 1）。
 *   blocked は、ブラウザーが自動再生を止めていて、利用者の操作が要るか（元の needsUserGesture）
 * @typedef {{ id: string, username: string, name?: string | null, host?: string | null, avatarUrl?: string | null, isMuted?: boolean }} Pointed
 *   本家の画面が指した利用者（本家の形のまま。isMuted は、利用者のページ・小窓・管理のページの詳しい形だけが持つ）
 */

/** リマインドの間隔（分）の、受け付ける範囲と既定（元の utility/mogomogo/notification-settings.ts） */
export const REMINDER_INTERVAL_MINUTES = Object.freeze({ min: 1, max: 1440, initial: 15 })

/**
 * @typedef {object} MogomogoSession 音と通信の向こう。状態の持ち主。失敗は、failure.js の failed(わけ) で作った例外を投げる。
 *   モゴモゴする・聞くための設定（mogomogo/config。ICE サーバーなど）は、初めて、始める・聞くときに、中で読む（元の utility/mogomogo/config.ts の loadConfig。起動のときには、読まない）。
 *   続いている配信と、聞いているものを、サーバーが終わらせたと分かったら（キープアライブの答えが、終わっている・相手がやめた・MOGOMOGO_DISABLED = 管理の設定で切られた）、畳む
 *   （own は、配信中でなくなり、listening は、その相手を持たなくなる）。終わったわけは ended で読める。subscribe の相手を呼ぶ
 * @property {() => Availability} availability
 *   モゴモゴ出来るか・聞けるか。手元で分かる（通信しない。ロールの決まりは、ログインしている利用者の情報に入っている）。変わったら、subscribe の相手も呼ぶ。
 *   サーバーで有効かは、含まない（ホストのプラグインの管理が、起こす前に決める。無効なら、このポートは、作られない）
 * @property {() => Own} own 自分のモゴモゴの、いまの姿（この画面で始めた分。ほかの端末で始めた分は、含まない = 元の utility/mogomogo/muttering.ts の myMogomogo）
 * @property {() => boolean} listed サーバーのモゴモゴ中の一覧に、自分が居るか（どこで始めた分でも）。アバターの印だけが読む（元は一覧で印を描く）。変わったら、subscribe の相手も呼ぶ
 * @property {() => Inputs} inputs 入力の設定の、いまの姿
 * @property {(changed: () => void) => () => void} subscribe own か inputs が変わるたびに呼ぶ。返るのは、止める関数
 * @property {() => Promise<void>} start 始める（マイクを取り、繋ぐ）。配信中になったら、解決する。サーバーが断ったら（管理の設定で切られた）、わけ disabled で失敗する
 * @property {() => Promise<void>} stop 止める
 * @property {(options?: { requestPermission?: boolean }) => Promise<void>} loadDevices
 *   入力の機器の一覧を取り直す（inputs の devices）。requestPermission は、利用者が機器の欄を開いた時: 許可の前なら、先にマイクの許可を求め（元の pages/mogomogo.vue の
 *   loadDevices(true)）、断られたら、わけ micNotAllowed などで失敗する。偽（既定）なら、求めず、失敗もしない
 * @property {(deviceId: string | null) => Promise<void>} selectInputDevice 入力の機器を選ぶ（null は、既定の機器）。配信中なら、途切れずに替える
 * @property {(mode: ChannelMode) => Promise<void>} setChannelMode 送るチャンネルを替える
 * @property {() => Promise<Broadcaster[]>} broadcasters モゴモゴ中の人（mogomogo/users。新しく始めた順）。見ている相手（watchBroadcasters）がいるあいだは、通信を分け合ってよい
 * @property {(changed: (users: Broadcaster[]) => void) => () => void} watchBroadcasters
 *   モゴモゴ中の人が変わるたび（だれかが始めた・止めた、自分が聞き始めた・聞くのをやめた）に、新しい一覧を渡して呼ぶ。返るのは、止める関数
 * @property {(userId: string) => boolean} listeningTo 自分が、その人を聞いているか（繋いでいる途中も、真）。変わったら、subscribe の相手も呼ぶ
 * @property {(userId: string) => Promise<void>} listen 聞く（聞き耳を立てる）。繋がったら、解決する。サーバーが断ったら、わけ disabled で失敗する
 * @property {(userId: string) => Promise<void>} unlisten 聞くのをやめる
 * @property {() => Listened[]} listening 自分が聞いている相手（聞き始めた順）。手元で分かる（通信しない）。変わったら、subscribe の相手も呼ぶ
 * @property {() => boolean} moderator
 *   いまの利用者が、モデレーターか管理者か。手元で分かる（通信しない。ログインしている利用者の情報 isModerator・isAdmin に入っている）
 * @property {(userId: string) => Promise<void>} stopAsModerator
 *   モデレーターとして、その人のモゴモゴを止める（admin/mogomogo/stop。元の utility/mogomogo/users.ts の stopMogomogoAsModerator の、通信と、そのあと）。済んだら、その人を、モゴモゴ中の人から外して
 *   （元の removeMogomogoingUser。サーバーの知らせを、待たない）、watchBroadcasters の相手を呼ぶ。その人が、もう止めていても、失敗しない（元のサーバーは wasMogomogoing: false を返す）。
 *   モデレーターでない利用者の呼び出しは、サーバーが断る（宣言は、その前に、実行条件で断る）
 * @property {() => Promise<ReminderSettings>} reminderSettings
 *   リマインドの設定（既定を埋めた値）。アカウントの保存は、初めて要るときに 1 度読み、あとは、変化の知らせで追う（起動のときには、読まない）
 * @property {() => Promise<StatusNotificationSettings | null>} statusNotificationSettings 常時表示の通知の設定。読みは、上と分け合う
 * @property {(changes: Partial<NotificationSettings>) => Promise<void>} updateSettings
 *   いまの値に重ねて、丸ごと保存する（元の updateMogomogoNotificationSettings と同じ）。ほかの端末・タブには、保存の変化の知らせで届く
 * @property {(changed: (next: Settings) => void) => () => void} watchSettings 保存が変わるたび（自分の保存・ほかの端末やタブ）に呼ぶ。返るのは、止める関数
 * @property {() => Ongoing | null} ongoing
 *   配信中か聞き耳中で、常時表示の通知の設定が入なら、その中身。ほかは null。保存された設定を読み終えるまでは null（切ってある人に、一瞬でも出さない。始める・聞くときに読む。起動では、読まない）。
 *   変わるたびに、subscribe の相手を呼ぶ（設定が変わったときも）
 * @property {() => Promise<void>} unlistenAll 聞いている相手の全部を、聞くのをやめる（元の foldAllEars）
 * @property {() => Reminder | null} reminder
 *   いちばん新しいお知らせ。配信中でなければ null。時計は、インフラ層が持つ（元の mogomogo/client の MutteringSession）: 始めた時から、設定の間隔ごとに 1 回。設定が変わったら、配信中でも、すぐ、
 *   始めた時から数えた次の時刻に直す（切ってあれば、鳴らさない）。鳴るたびに、subscribe の相手を呼ぶ
 * @property {() => Ended | null} ended
 *   いちばん新しい、終わり（自分で止めた・畳んだものは、入らない）。まだ無ければ null。1 回終わるごとに、subscribe の相手を呼ぶ（いくつも続けて終わるときも、1 回ずつ）
 * @property {(userId: string, volume: number) => void} setVolume
 *   その相手の音量を変える（0〜1）。すぐ効く（通信しない。元の setEarsVolume）。聞いていない相手なら、何もしない。変わったら、subscribe の相手も呼ぶ
 * @property {() => boolean} volumeAdjustable
 *   この端末のブラウザーが、ページに音量を変えさせるか（元の isVolumeAdjustable。iOS は変えさせない）。手元で分かる。偽なら、音量の欄を出さない
 * @property {() => Promise<void>} resumePlayback
 *   止められている全部の再生を、始め直す（利用者の操作の中で呼ぶ。元の resumePlayback）。止められたままでも、失敗しない（blocked が真のまま）
 * @property {() => { id: string } | null} inputLost
 *   配信中に入力の機器が使えなくなって、既定の機器に切り替えるかを問うている間、その問い 1 回分（id は、回ごとに違う）。問うていなければ null。
 *   勝手には切り替えない。配信が終わったら null。問うている間に、また使えなくなっても、問いは 1 つ（元の askToSwitchInputDevice）。変わったら、subscribe の相手も呼ぶ
 * @property {() => Promise<void>} switchToDefaultInput
 *   問いに「切り替える」と答えた: 途切れずに既定の機器へ。端末に覚えた機器は変えない。deviceUnavailable は真になる。問うていなければ（もう終わった）、何もしない
 * @property {(user: Pointed) => Promise<void>} lookUp
 *   一覧に出ない人（ミュートしている人）がモゴモゴしているかを調べる（元の lookUpMogomogoing。mogomogo/show）。ミュートしていない人・一覧に居る人では、要求を出さない。
 *   モゴモゴ中なら lookedUp に入る。一覧（broadcasters）には入らない
 * @property {() => Broadcaster[]} lookedUp
 *   調べてモゴモゴ中と分かった人（アバターの印と、聞くの口のため。一覧には出さない）。やめた知らせで外れる。手元で分かる。変わったら、subscribe の相手も呼ぶ
 */

/**
 * @typedef {object} MogomogoInfra
 * @property {MogomogoSession} session
 * @property {() => Promise<boolean>} configured
 *   サーバーで、モゴモゴが設定されているか（設定ファイルに、設定が在って、不備が無いか。元の admin/meta の mogomogoConfigured）。偽なら、管理者は、モゴモゴを有効にできない。
 *   読むのは、ホストの、プラグインの管理の画面が開かれたときだけ（起動のときには、読まない。plugin.js の mogomogoUsable へ渡す）。管理者の要求（admin/meta）
 * @property {() => Language} language 表示名の言語
 */
