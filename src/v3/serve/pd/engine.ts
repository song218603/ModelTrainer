import { series } from '../../../deepseek/moe.ts'
import { kvBytes, pool, type Cluster } from '../cluster.ts'
import { defaults, traffic, type Task } from '../batch/scheduler.ts'
import type { Model } from '../engine.ts'

export type Layout = {
  nodes: number
  pre: number
  ib: number
  rails: number
  route: number
  users: number
  mix: number
  interval: number
  size: number
}
export type Demand = Pick<Task, 'id' | 'arrival' | 'prompt' | 'length'>
export const slots = 4
export const setupMs = 0.08
// A pool owns its experts jointly. For uneven EP use the fullest rank for the memory bound.
export function fits(c: Cluster, nodes: number, pre: number) {
  if (pre < 1 || pre >= nodes) return false
  const cluster = { ...c, split: 1, pre, dec: nodes - pre }
  return [false, true].every((side) => {
    const p = pool(cluster, side)
    const slack = ((Math.ceil(p.local) - p.local) * 58 * 3 * 7168 * 2048 * c.bytes) / 1e9
    return p.gb + slack <= 80
  })
}
export function workload(a: Layout, m: Model): Demand[] {
  return traffic({ ...defaults(), ...a, mix: a.mix > 2 ? 0 : a.mix }, m).map(
    ({ id, arrival, prompt, length }) => {
      if (a.mix === 3) return { id, arrival, prompt: 2048 + prompt * 5, length: 8 + (length % 12) }
      if (a.mix === 4) return { id, arrival, prompt: 48 + (prompt % 96), length: 112 + length * 2 }
      return { id, arrival, prompt, length }
    },
  )
}
function earliest(times: number[]) {
  let j = 0
  for (let i = 1; i < times.length; i++) if (times[i] < times[j]) j = i
  return j
}
function pick(route: number, seq: number, tenant: number, times: number[]) {
  if (route === 0) return tenant % times.length
  if (route === 1) return seq % times.length
  return earliest(times)
}
function prefill(c: Cluster, a: Layout, requests: Demand[]) {
  const ready = series(a.pre).map(() => 0)
  return requests
    .map((r) => {
      // One busy tenant accounts for about two thirds of this synthetic stream.
      const tenant = r.id % 3 === 2 ? r.id + 1 : 0
      const p = pick(a.route, r.id, tenant, ready)
      const start = Math.max(ready[p], r.arrival)
      const first = start + 1.6 + r.prompt * (0.14 / c.tp + 0.005) * (1 + r.prompt / 8192)
      ready[p] = first
      return { ...r, tenant, p, start, first }
    })
    .sort((x, y) => x.first - y.first || x.id - y.id)
}
const zeros = (n: number) => Array<number>(n).fill(0)
export function simulatePD(c: Cluster, a: Layout, requests: Demand[]) {
  const dec = a.nodes - a.pre
  const send = zeros(a.pre),
    recv = zeros(dec),
    fabric = zeros(a.rails)
  const lanes = series(dec).map(() => zeros(slots))
  const preBusy = zeros(a.pre),
    decBusy = zeros(dec),
    wireBusy = zeros(a.rails)
  const rows = prefill(c, a, requests)
    .map((r, seq) => {
      const { id, p, first, prompt, length } = r
      const bytes = prompt * kvBytes
      // Reserve a source NIC, one shared uplink and a destination NIC in dispatch order.
      const rail = earliest(fabric)
      const gate = Math.max(first, send[p], fabric[rail])
      const copy = setupMs + bytes / (a.ib * 1e6)
      const seats = lanes.map(earliest)
      const available = lanes.map((times, i) => times[seats[i]])
      const deliveries = recv.map((t) => Math.max(gate, t) + copy)
      const estimates = available.map((t, i) => Math.max(t, deliveries[i]))
      // Among equally early destinations, prefer the one with less work reserved.
      const pressure = lanes.map((times) => times.reduce((n, t) => n + Math.max(0, t - first), 0))
      const best = estimates.reduce(
        (j, t, i) =>
          t < estimates[j] ||
          (t === estimates[j] &&
            (pressure[i] < pressure[j] || (pressure[i] === pressure[j] && decBusy[i] < decBusy[j])))
            ? i
            : j,
        0,
      )
      const d = a.route === 2 ? best : pick(a.route, seq, r.tenant, estimates)
      const tx = Math.max(gate, recv[d])
      const ack = tx + copy
      const startD = estimates[d]
      const cause =
        tx === first ? '无' : tx === send[p] ? '源网卡' : tx === recv[d] ? '目标网卡' : '共享上行'
      const slot = seats[d]
      const itl = (7.5 + 9 / c.tp + prompt * 0.0005) * (c.bytes === 2 ? 1.35 : 1)
      const second = startD + itl
      const end = startD + itl * (length - 1)

      const saving = startD - estimates[best]
      lanes[d][slot] = end
      send[p] = recv[d] = fabric[rail] = ack
      preBusy[p] += first - r.start
      decBusy[d] += (end - startD) / slots
      wireBusy[rail] += copy
      return {
        ...r,
        id,
        d,
        rail,
        slot,
        bytes,
        tx,
        ack,
        startD,
        second,
        end,
        itl,
        cause,
        best,
        saving,
        available,
        deliveries,
        pages: Math.ceil(prompt / a.size),
      }
    })
    .sort((x, y) => x.id - y.id)
  const end = Math.max(...rows.map((r) => r.end))
  const total = (v: number[]) => v.reduce((s, n) => s + n, 0)
  const p95 = (v: number[]) => v.sort((x, y) => x - y)[Math.ceil(0.95 * v.length) - 1]
  const imbalance = (v: number[]) => (Math.max(...v) * v.length) / total(v)
  const rate = (1000 * total(rows.map((r) => r.length))) / end
  const share = (v: number[]) => total(v) / end / v.length
  const metrics = {
    rate,
    end,
    first: p95(rows.map((r) => r.first - r.arrival)),
    gap: p95(rows.map((r) => r.second - r.first)),
    latency: p95(rows.map((r) => r.end - r.arrival)),
    transfer: p95(rows.map((r) => r.ack - r.first)),
    skew: imbalance(decBusy),
    bytes: total(rows.map((r) => r.bytes)),
    pre: share(preBusy),
    wire: share(wireBusy),
    dec: share(decBusy),
  }
  return { rows, metrics, preBusy, decBusy, wireBusy }
}
export type Run = ReturnType<typeof simulatePD>
export type Route = Run['rows'][number]
export function stages(r: Route) {
  return [
    r.arrival,
    r.start,
    r.first,
    r.tx,
    r.tx + setupMs + (r.ack - r.tx - setupMs) * 0.25,
    r.tx + setupMs + (r.ack - r.tx - setupMs) * 0.75,
    r.ack,
    r.startD,
    r.second,
    r.end,
  ]
}
export function status(r: Route, time: number, size: number) {
  const delivered = Math.max(0, Math.min(1, (time - r.tx - setupMs) / (r.ack - r.tx - setupMs)))
  const bytes = time >= r.ack ? r.bytes : Math.floor(delivered * r.bytes + 1e-4)
  const pages = time >= r.ack ? r.pages : Math.floor(bytes / (kvBytes * size))
  const sent =
    time < r.first
      ? 0
      : time >= r.end
        ? r.length
        : time < r.second
          ? 1
          : Math.min(r.length, 1 + Math.floor((time - r.startD) / r.itl + 1e-8))
  return { bytes, pages, sent }
}
