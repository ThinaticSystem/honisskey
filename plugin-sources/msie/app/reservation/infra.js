/**
 * reservation のインフラ層。時計、ID、タイマー。
 */

/**
 * @typedef {import('./app.js').ReservationInfra} ReservationInfra
 */

/**
 * @param {Partial<ReservationInfra>} [ports] 差し替えるポート。時計やタイマーを偽物にして確かめるときに渡す
 * @returns {ReservationInfra}
 */
export function createInfra(ports = {}) {
  let sequence = 0
  return {
    clock: () => Date.now(),
    nextId: () => `hold-${++sequence}`,
    every: (intervalInMs, callback) => {
      // NOTE: callback の Promise は拒否されない約束なので、待たずに進める
      const timer = setInterval(() => { void callback() }, intervalInMs)
      // Node では、このタイマーだけが残っているプロセスを引き止めない。ブラウザーのタイマーは数値なので何もしない
      if (typeof timer === 'object') timer.unref()
    },
    ...ports,
  }
}
