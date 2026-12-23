// Eight logical routing groups. Each lives on one physical node, which may hold several groups.
export const series = (n: number) => Array.from({ length: n }, (_, i) => i)
export const tokens = series(128)
export const experts = series(256)
export const nodes = series(8)
export type Layout = 'block' | 'stripe' | 'balance'
const origin = (i: number) => i % 64
export const nodeOf = (gpu: number) => Math.floor(gpu / 8)
function signal(t: number, e: number, layer: number) {
  let x = Math.imul(t + 1021, 0x3bea2d5b) ^ Math.imul(e + 588, 0x37a2dcab) ^ Math.imul(layer, 0x6fa35d91)
  x = Math.imul(x ^ (x >>> 16), 0x7feb352d)
  x = Math.imul(x ^ (x >>> 15), 0x846ca68b)
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296
}
export function route(t: number, bias: number[], limit: number, layer: number, topic = -1) {
  const source = origin(t)
  const scores = experts.map((id) => {
    // Correlated demand on the first four experts in each group.
    const boost = topic >= 0 && id >= topic && id < topic + 4 ? 6 : 0
    const logit = 4.6 * signal(t, id, layer) - 2.8 + (id % 32 < 4 ? 0.85 : 0) + boost
    const raw = 1 / (1 + Math.exp(-logit))
    return { id, logit, raw, adjusted: raw + bias[id] }
  })
  const compare = (a: number, b: number) => scores[b].adjusted - scores[a].adjusted || a - b
  const groups = nodes
    .map((node) => {
      const ids = experts.slice(node * 32, node * 32 + 32).sort(compare)
      return { node, ids, score: scores[ids[0]].adjusted + scores[ids[1]].adjusted }
    })
    .sort((a, b) => b.score - a.score || a.node - b.node)
  const chosen = groups
    .slice(0, limit)
    .flatMap((g) => g.ids)
    .sort(compare)
    .slice(0, 8)
  const sum = chosen.reduce((a, e) => a + scores[e].raw, 0)
  const picks = chosen.map((id) => {
    const weight = (2.5 * scores[id].raw) / sum
    const value = signal(t, id + 300, layer) * 2 - 1
    return { ...scores[id], weight, value }
  })
  const shared = signal(t, 600, layer) * 2 - 1
  return {
    source,
    scores,
    groups,
    picks,
    shared,
    output: shared + picks.reduce((a, p) => a + p.weight * p.value, 0),
  }
}
export function model(layer = 3, limit = 4, bias = experts.map(() => 0), window = 0) {
  const routes = tokens.map((t) => route(t + window * tokens.length, bias, limit, layer))
  const hits = experts.map(() => 0)
  for (const r of routes) for (const p of r.picks) hits[p.id]++
  return { routes, hits, bias, layer, limit }
}
export type Batch = ReturnType<typeof model>
export function adjust(b: Batch, gamma: number) {
  const mean = (tokens.length * 8) / 256
  return model(
    b.layer,
    b.limit,
    b.bias.map((v, i) => v + Math.sign(mean - b.hits[i]) * gamma),
  )
}
export function place(b: Batch, layout: Layout, manual?: number[], ep = 64, tp = 1) {
  const perGroup = ep / 8,
    capacity = 256 / ep
  const load = series(ep).map(() => 0)
  const cards = series(ep).map(() => [] as number[])
  const gpu = experts.map(() => 0)
  for (const e of layout === 'balance' ? [...experts].sort((a, z) => b.hits[z] - b.hits[a]) : experts) {
    const base = (e >> 5) * perGroup
    let id = manual?.[e] ?? (layout === 'stripe' ? base + (e % perGroup) : Math.floor(e / capacity))
    if (!manual && layout === 'balance') {
      id = series(perGroup)
        .map((i) => base + i)
        .filter((i) => cards[i].length < capacity)
        .sort((a, z) => load[a] - load[z] || cards[a].length - cards[z].length || a - z)[0]
    }
    if (!cards[id] || nodeOf(id * tp) !== nodeOf(base * tp) || cards[id].length >= capacity)
      throw Error('Invalid expert placement')
    gpu[e] = id
    cards[id].push(e)
    load[id] += b.hits[e]
  }
  return { load, cards, gpu }
}
export type Placement = ReturnType<typeof place>
export function traffic(b: Batch, layout: Placement, merge: boolean) {
  const matrix = nodes.map(() => nodes.map(() => 0))
  let copies = 0,
    local = 0,
    nv = 0
  const legs = b.routes.map((r) => {
    const seen = new Set<number>(),
      forwarded = new Set<number>()
    return r.picks.map((p) => {
      const dest = layout.gpu[p.id],
        from = nodeOf(r.source),
        to = nodeOf(dest)
      const bridge = to * 8 + (r.source % 8)
      const remote = to !== from,
        ib = remote && (!merge || !seen.has(to))
      const link = bridge !== dest && (!merge || !forwarded.has(dest))
      if (ib) {
        copies++
        matrix[from][to]++
      }
      if (!remote) local++
      if (link) nv++
      seen.add(to)
      forwarded.add(dest)
      return { dest, bridge, ib, remote, link, to }
    })
  })
  return { matrix, copies, local, nv, legs, dispatch: copies * 7168, combine: copies * 7168 * 2 }
}
