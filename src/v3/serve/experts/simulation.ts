import { series, route, nodeOf } from '../../../deepseek/moe.ts'
import { pool, payload, type Cluster, type Pool } from '../cluster.ts'
import { Scheduler, type Plan } from '../batch/scheduler.ts'
import type { Model } from '../engine.ts'
import { place, changes, choose, warm, type Mapping, type Policy } from './placement.ts'

export type Scenario = Policy & { stage: number; layer: number; heat: number; drift: number; plan: Plan }
export const windows = 6
const zero = (n: number) => Array<number>(n).fill(0)
function logical(key: number, topic: number, m: Model, layer: number) {
  const r = route(key, m.bias[layer - 3], 4, layer, topic)
  return [...r.picks.map(({ id, weight }) => ({ id, weight })), { id: 256, weight: 1 }]
}
type Gate = ReturnType<typeof logical>
type Lane = { id: number; weight: number; dest: number; via: number; kind: string }
type Trace = { user: number; pos: number; src: number; lanes: Lane[] }
function frame(p: Pool, map: Mapping, update: ReturnType<typeof changes>, topic: number) {
  return {
    map,
    update,
    topic,
    tokens: 0,
    hits: zero(257),
    load: zero(p.ep),
    cards: series(p.ep).map(() => new Map<number, number>()),
    links: series(p.ep / 8).map(() => zero(p.ep / 8)),
    ib: 0,
    nv: 0,
    compute: 0,
    network: 0,
    traces: [] as Trace[],
    steps: 0,
  }
}
export type Frame = ReturnType<typeof frame>
export const skew = (f: Frame) => (Math.max(...f.load) * f.load.length) / (9 * f.tokens)
function microbatch(p: Pool) {
  return { loads: zero(p.ep), ibOut: zero(p.ep), ibIn: zero(p.ep), nvOut: zero(p.ep), nvIn: zero(p.ep) }
}
type Batch = ReturnType<typeof microbatch>
function token(f: Frame, b: Batch, p: Pool, a: Scenario, gate: Gate, user: number, pos: number) {
  const src = (Math.imul(user + 1, 37) + pos) % p.ep
  const seen = new Set<number>(),
    forwarded = new Set<number>()
  const lanes: Lane[] = []
  const capture = f.traces.length < 64
  for (const { id, weight } of gate) {
    const shared = id === 256
    const dest = shared
      ? p.direct
        ? 288 + (f.hits[id] % 32)
        : src
      : choose(f.map.hosts[id], a.routing, b.loads, f.hits[id], src, seen, p.direct)
    const from = nodeOf(src),
      to = nodeOf(dest),
      remote = from !== to
    const via = !remote ? src : p.direct ? dest : to * 8 + (src % 8)
    const ib = remote && (p.direct || !seen.has(to))
    seen.add(to)
    if (ib) {
      f.ib++
      f.links[from][to]++
      b.ibOut[src]++
      b.ibIn[via]++
    }
    if (via !== dest && !forwarded.has(dest)) {
      forwarded.add(dest)
      f.nv++
      b.nvOut[via]++
      b.nvIn[dest]++
    }
    f.hits[id]++
    f.load[dest]++
    b.loads[dest]++
    f.cards[dest].set(id, (f.cards[dest].get(id) ?? 0) + 1)
    if (capture)
      lanes.push({
        id,
        weight,
        dest,
        via,
        kind: remote ? (ib ? 'IB' : '复用 IB') : dest === src ? '本卡' : 'NVLink',
      })
  }
  if (capture) f.traces.push({ user, pos, src, lanes })
  f.tokens++
}
// A sampled layer stands in for the distribution of all 58 MoE layers.
// Barrier cost follows the busiest rank and the most loaded communication port.
function finish(c: Cluster, b: Batch, f: Frame) {
  const ib = Math.max(...b.ibOut, ...b.ibIn)
  const nv = Math.max(...b.nvOut, ...b.nvIn)
  const compute = (Math.max(...b.loads) * 58 * 6 * 7168 * 2048) / 420e9
  const network =
    2 *
    58 *
    ((ib ? 0.004 + (payload * ib) / (c.ib * 1e6) : 0) +
      (nv ? 0.002 + (payload * nv) / ((c.chip === 800 ? 250 : 450) * 1e6) : 0))
  f.compute += compute
  f.network += network
  f.steps++
  return compute + network
}
// Preserve the activation of each request position if a different latency changes admission order.
function schedule(c: Cluster, m: Model, a: Scenario, bank: Map<number, Gate>, assignments: number[][]) {
  const decode = !!a.stage,
    p = pool(c, decode)
  const sim = new Scheduler(c, a.plan, m)
  const total = sim.tasks.reduce((n, r) => n + (decode ? r.length - 1 : r.prompt), 0)
  const frames: Frame[] = []
  const read = zero(sim.tasks.length)
  let done = 0
  sim.expertCost = (step) => {
    let cost = 0,
      batch: Batch | undefined
    let f = frames.at(-1)
    const send = (user: number, pos: number) => {
      const index = Math.floor((done * windows) / total)
      if (!f || index === frames.length) {
        if (f && batch) cost += finish(c, batch, f)
        batch = undefined
        const prev = f?.map.copies ?? []
        const topic = a.drift && index >= windows / 2 ? 128 : 0
        const update = a.refresh && index % a.refresh === 0
        const map =
          update && f ? place(p, a, f.hits.slice(0, 256), prev) : (f?.map ?? place(p, a, warm(), []))
        const delta = changes(p, c, f ? prev : map.copies, map.copies)
        cost += delta.cost
        f = frame(p, map, delta, topic)
        frames.push(f)
      }
      // Fixed stream of activation templates keeps physical policies comparable.
      const key = (done * 317 + 71) % 512
      const topic = (done * 73 + 17) % 100 < a.heat ? f.topic : -1
      const cache = (assignments[user][pos] ??= key + 512 * (1 + topic))
      let gate = bank.get(cache)
      if (!gate) {
        gate = logical(key, topic, m, a.layer)
        bank.set(cache, gate)
      }
      batch ??= microbatch(p)
      token(f, batch, p, a, gate, user, pos)
      done++
    }
    if (decode) {
      for (const id of step.decodes) send(id, sim.tasks[id].sent)
    } else {
      for (const id of step.prefills) while (read[id] < sim.tasks[id].read) send(id, read[id]++)
    }
    if (batch && f) cost += finish(c, batch, f)
    return decode ? { pre: 0, dec: cost } : { pre: cost, dec: 0 }
  }
  sim.run()
  const sum = (fn: (x: Frame) => number) => frames.reduce((v, f) => v + fn(f), 0)
  return {
    frames,
    p,
    metrics: {
      ...sim.metrics(),
      total,
      outputs: sim.outputs,
      skew: sum((f) => skew(f) * f.tokens) / total,
      ib: sum((f) => f.ib) * payload * 2,
      nv: sum((f) => f.nv) * payload * 2,
      compute: sum((f) => f.compute),
      network: sum((f) => f.network),
      migrated: sum((f) => f.update.bytes),
      updates: sum((f) => f.update.cost),
      moved: sum((f) => f.update.moved.length),
    },
  }
}
export type Result = ReturnType<typeof schedule>
export function compare(c: Cluster, m: Model, a: Scenario) {
  const assignments = series(a.plan.users).map(() => [] as number[])
  const bank = new Map<number, Gate>()
  const base = schedule(c, m, { ...a, copies: 0, refresh: 0, routing: 0, pin: -1 }, bank, assignments)
  const run = a.copies ? schedule(c, m, a, bank, assignments) : base
  const fixed =
    a.refresh && a.copies ? schedule(c, m, { ...a, refresh: 0 }, bank, assignments) : undefined
  return { base, run, fixed }
}
export type Comparison = ReturnType<typeof compare>
