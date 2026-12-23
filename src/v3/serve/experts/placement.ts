import { experts, series, nodeOf } from '../../../deepseek/moe.ts'
import { expertGB, type Cluster, type Pool } from '../cluster.ts'

export type Policy = {
  copies: number
  refresh: number
  routing: number
  pin: number
  target: number
}
export const primary = (p: Pool, id: number) => (p.direct ? id : Math.floor((id * p.ep) / 256))
export function capacity(c: Cluster, p: Pool) {
  if (p.direct || p.extra) return 32
  return p.gb + expertGB * c.bytes <= 80 ? Math.min(p.ep, 32) : 0
}
export const spares = (p: Pool) => (p.direct ? series(32).map((i) => i + 256) : series(p.ep))
export const warm = () => experts.map((e) => Number(e < 4))
export type Replica = { id: number; rank: number }
export function place(p: Pool, a: Policy, hits: number[], last: Replica[]) {
  const slots = spares(p),
    used = new Set<number>()
  const hosts = experts.map((e) => [primary(p, e)])
  const copies: Replica[] = []
  function assign(id: number, rank: number) {
    used.add(rank)
    hosts[id].push(rank)
    copies.push({ id, rank })
  }
  if (a.copies && a.pin >= 0 && slots.includes(a.target) && primary(p, a.pin) !== a.target)
    assign(a.pin, a.target)
  // Greedily split the largest estimated load per remaining physical copy.
  const sorted = experts.slice().sort((x, y) => hits[y] - hits[x] || x - y)
  while (copies.length < a.copies) {
    let best = -1,
      peak = -1
    for (const e of sorted) {
      if (hits[e] <= peak) break
      const value = hits[e] / hosts[e].length
      if (value > peak && slots.some((r) => !used.has(r) && primary(p, e) !== r)) {
        best = e
        peak = value
      }
    }
    if (best < 0) break
    const prior = last.find((v) => v.id === best && !used.has(v.rank))
    // Spread copies across nodes, then reuse an unchanged slot when possible.
    const eligible = slots.filter((r) => !used.has(r) && primary(p, best) !== r)
    const count = (r: number) => hosts[best].filter((h) => nodeOf(h) === nodeOf(r)).length
    const rank = prior?.rank ?? eligible.reduce((a, b) => (count(b) < count(a) ? b : a))
    assign(best, rank)
  }
  return { copies, hosts }
}
export type Mapping = ReturnType<typeof place>
export function changes(p: Pool, c: Cluster, before: Replica[], after: Replica[]) {
  const moved = after.filter((v) => !before.some((x) => v.rank === x.rank && v.id === x.id))
  const bySource = series(p.ep).map(() => 0)
  for (const x of moved) bySource[primary(p, x.id)]++
  const bytes = moved.length * expertGB * c.bytes * 1e9
  // A refresh represents 100 similar serving windows between control-plane updates.
  const cost = (Math.max(...bySource) * expertGB * c.bytes * 1000) / c.ib / 100
  return { moved, bytes, cost }
}
export function choose(
  hosts: number[],
  mode: number,
  load: number[],
  occurrence: number,
  source: number,
  arrived: Set<number>,
  direct: boolean,
) {
  if (!mode || hosts.length === 1) return hosts[occurrence % hosts.length]
  const score = (r: number) => {
    const local = nodeOf(source) === nodeOf(r) || (!direct && arrived.has(nodeOf(r)))
    return load[r] + (mode === 2 && !local ? 6 : 0)
  }
  return hosts.reduce((a, b) => (score(b) < score(a) ? b : a))
}
