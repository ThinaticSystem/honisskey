/**
 * 公開面。作者は宣言の語彙と独自キーと関係の語彙を、アダプターは JSON Schema と操作の changes を読む共通の関数と、
 * 先に済ませる操作・結果が項目である一覧の項目の名前と、結果を渡せる操作を読む関数を、入口とホストは登録の関数を使う
 */
export { createHost, start } from './host.js'
export {
  app, state, target, operation, present, actor, derived, refTo, reread, itemOf, changedNames, isReadOnly, rereadNames, takersOf, FIRST, ITEM_OF,
  relations, group, relate, supports,
  // 試し書き: もの（仮の名前 entity）。宣言（スキーマの道具が使う）と、表現から、ものについての事実を読む関数
  entityOf, holdersOf, resultOf, subjectOf,
  // 試し書き: 関数で確かめる条件（仮の名前 check）と、条件のスキーマの中に関数の検査を見つけた道具が投げる例外
  check, functionInCondition,
  // 試し書き（第4版）: 呼び出し元（仮の名前 caller）。derived の依存先に書く
  caller,
  // 試し書き（語の一式・段 1）: 外から読む状態の、続きの向き（pages に書く定数）と、作者の断り（種類と、作る関数）
  before, after, refuse, refusalKind,
  // 試し書き（語の一式・段 2）: 操作の重み（present の weight に書く定数）、確かめが要る断りの種類、表現から、排他な操作の組を読む関数
  weight, CONFIRMATION_REQUIRED, exclusiveSetsOf,
} from './app.js'
export {
  secret, multiline, itemKey, choiceLabels, fieldOrder, richTextMark, shapeOf, unwrap, parseText, project, withoutDialect, instancesOf, ENTITY_KEY,
  // 試し書き（名前は仮）: どのアプリにも要る、項目の添え書き。項目の役・値を埋める文言（と、短い形）・項目の調子・入力の、いまの値の出どころと、値を埋める関数（アダプターが使う）
  itemprop, ITEMPROPS, valueText, shortValueText, filledValueText, tone, TONES, current, unitText,
} from './shape.js'
// 試し書き（名前は仮）: レンダラーごとの語彙。宣言するのは、レンダラーの側。作者は、返った印を、スキーマのメタデータか、present の options に、展開して書く
export { vocabulary, keyword } from './vocabulary.js'
// 試し書き: ものの条件（形を狭めた JSON Schema）を、狭め方として読む関数と、狭め方を文にする関数（表示名の出どころを集める関数と組）
export { narrowingsOf, clauseOf, entityFields } from './condition.js'
