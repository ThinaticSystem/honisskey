/**
 * 接続先の検証。作者の宣言（app.js）から分けた純粋関数。
 */

/**
 * インスタンスURLを検証し、origin に揃える。
 * HTTPS だけを受け付け、ループバックに限って HTTP も受け付ける。認証情報・パス・クエリ・フラグメントを含むものは受け付けない。
 * @param {string} input
 * @returns {{ ok: true, origin: string } | { ok: false, message: string }}
 */
export function instanceOrigin(input) {
  if (!URL.canParse(input)) return { ok: false, message: 'ホストURLが不正です' }
  const url = new URL(input)
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  const schemeAllowed = url.protocol === 'https:' || (loopback && url.protocol === 'http:')
  if (!schemeAllowed || url.username || url.password || url.search || url.hash || url.pathname !== '/' || !url.hostname) {
    return { ok: false, message: 'HTTPSのインスタンスURLを指定してください（ローカルホストのみHTTP可）' }
  }
  return { ok: true, origin: url.origin }
}
