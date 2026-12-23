import { nodeOf, series } from '../../deepseek/moe.ts'

export const options = {
  split: [1, 0],
  chip: [800, 100],
  pre: [1, 2, 4, 8],
  dec: [1, 2, 4, 8, 40],
  tp: [1, 2, 4, 8],
  bytes: [1, 2],
  ib: [12.5, 25, 50],
  context: [4096, 32768, 131072],
}
export type Cluster = Record<keyof typeof options, number>
export function reference(): Cluster {
  return { split: 1, chip: 800, pre: 4, dec: 40, tp: 4, bytes: 1, ib: 50, context: 131072 }
}
export const compact = (): Cluster => ({ ...reference(), split: 0, pre: 2, context: 4096 })
export const kvBytes = 61 * (512 + 64) * 2
export const cards = (c: Cluster) => 8 * (c.pre + (c.split ? c.dec : 0))
export const expertGB = (58 * 3 * 7168 * 2048) / 1e9
const commonGB = 671 - 257 * expertGB
export function pool(c: Cluster, decode: boolean) {
  const ep = 8 * (decode && c.split ? c.dec : c.pre)
  const direct = decode && !!c.split && ep === 320
  const extra = !!c.split && !decode && ep === 32
  const local = direct ? 1 : 256 / ep + (extra ? 1 : 0)
  const weights = (commonGB / c.tp + expertGB * (local + (direct ? 0 : 1))) * c.bytes
  const cache = (c.context * kvBytes) / 1e9
  return {
    ep,
    dp: ep / c.tp,
    local,
    direct,
    extra,
    weights,
    cache,
    gb: weights + cache + 6,
    offset: decode && c.split ? 8 * c.pre : 0,
  }
}
export function ready(c: Cluster) {
  return [pool(c, false), pool(c, true)].every((p) => p.gb <= 80)
}
export type Pool = ReturnType<typeof pool>
export function residents(p: Pool, rank: number) {
  if (p.direct)
    return [rank < 256 ? 'E' + rank : rank < 288 ? 'E' + hot(rank - 256) + ' 副本' : '共享专家']
  const primary = 256 / p.ep
  return [
    ...series(primary).map((i) => 'E' + (rank * primary + i)),
    ...(p.extra ? ['E' + hot(rank) + ' 副本'] : []),
    '共享专家',
  ]
}
// Four frequently selected experts in each of the eight routing groups.
const hot = (slot: number) => 32 * Math.floor(slot / 4) + (slot % 4)
function owner(p: Pool, id: number, salt: number) {
  if (id === -1) return 288 + (salt % 32)
  const slot = (id >> 5) * 4 + (id % 4)
  if (id % 32 < 4 && (salt + id) % 2) {
    if (p.direct) return 256 + slot
    if (p.extra) return slot
  }
  return Math.floor(id / (256 / Math.min(p.ep, 256)))
}
export type Pick = { id: number; weight: number; value: number }
export function exchange(p: Pool, source: number, picks: Pick[], shared: number, pos: number) {
  const lanes = [...picks, { id: -1, weight: 1, value: shared }].map((pick) => {
    const dest = pick.id < 0 && !p.direct ? source : owner(p, pick.id, pos)
    const remote = nodeOf(source) !== nodeOf(dest)
    // Prefill batches share the IB copy for each destination node.
    const via = remote && !p.direct ? nodeOf(dest) * 8 + (source % 8) : remote ? dest : source
    return { ...pick, dest, via, remote }
  })
  const ib = new Set(lanes.filter((a) => a.remote).map((a) => a.via)).size
  const nv = new Set(lanes.filter((a) => a.dest !== a.via).map((a) => a.dest)).size
  return { lanes, ib, nv }
}
export type Network = ReturnType<typeof exchange>
export const payload = 7168 * 2 // BF16 on each leg
export function linkTime(c: Cluster, ib: number, nv: number) {
  return (
    (ib ? 0.004 * 58 + (2 * payload * ib) / (c.ib * 1e6) : 0) +
    (nv ? 0.002 * 58 + (2 * payload * nv) / ((c.chip === 800 ? 250 : 450) * 1e6) : 0)
  )
}
