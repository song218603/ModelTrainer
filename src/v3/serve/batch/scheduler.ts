import { series } from '../../../deepseek/moe.ts'
import { kvBytes, pool, type Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { Pages } from './pages.ts'
import type { Verification } from '../spec/throughput.ts'

export const options = {
  users: [32, 128, 512, 1024],
  mix: [0, 1, 2],
  interval: [0, 2, 10, 40],
  continuous: [0, 1],
  slots: [4, 8, 16, 32, 64],
  budget: [64, 128, 256, 512, 1024],
  size: [8, 16, 32, 64],
  quota: [1024, 2048, 4096, 8192, 16384],
}
export type Plan = Record<keyof typeof options, number>
export const defaults = (): Plan => ({
  users: 128,
  mix: 0,
  interval: 0,
  continuous: 1,
  slots: 16,
  budget: 256,
  size: 16,
  quota: 4096,
})
export function allowed(c: Cluster) {
  const max = Math.max(pool(c, true).weights, pool(c, false).weights)
  return Math.floor(((80 - 6 - max) * 1e9) / kvBytes)
}
export type Phase = 'wait' | 'prefill' | 'move' | 'decode' | 'done'
export type Task = {
  id: number
  arrival: number
  prompt: number
  length: number
  read: number
  sent: number
  phase: Phase
  start: number
  first: number
  last: number
  end: number
  blocked: number
}
// The workload is replayable. One work unit represents a short answer under the final policy.
export function traffic(plan: Plan, model: Model): Task[] {
  let seed = 13285
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  return series(plan.users).map((id) => {
    const long = plan.mix === 2 ? id % 3 === 0 : plan.mix === 0 && id % 8 === 0
    const prompt =
      plan.mix === 1
        ? 17 + Math.floor(random() * 14)
        : long
          ? 320 + Math.floor(random() * 65)
          : 24 + Math.floor(random() * 49)
    let draw = random()
    const answer = [5, 2, 4, 1][model.dist.findIndex((p) => (draw -= p) < 0)] ?? 5
    const length = long ? 44 + answer * 3 : 4 + answer + Math.floor(random() * 5)
    return {
      id,
      arrival: id * plan.interval,
      prompt,
      length,
      phase: 'wait',
      sent: 0,
      read: 0,
      start: -1,
      first: -1,
      last: -1,
      end: -1,
      blocked: 0,
    }
  })
}
export type Step = {
  number: number
  ms: number
  prefills: number[]
  moves: number[]
  decodes: number[]
  added: number[]
  done: number[]
  blocked: number[]
  tokens: number
  freed: number
  transfer: number
}
const emptyStep = (): Step => ({
  number: 0,
  ms: 0,
  prefills: [],
  moves: [],
  decodes: [],
  added: [],
  done: [],
  blocked: [],
  tokens: 0,
  freed: 0,
  transfer: 0,
})
const p95 = (xs: number[]) =>
  xs.length ? xs.slice().sort((a, b) => a - b)[Math.ceil(0.95 * xs.length) - 1] : 0

// A synchronous iteration. Split pools run their work concurrently, then synchronize.
export class Scheduler {
  verification?: Verification
  // Optional MoE dispatch, expert compute and combine on the selected stage.
  expertCost?: (frame: Step) => { pre: number; dec: number }
  c: Cluster
  plan: Plan
  tasks: Task[]
  active: Task[] = []
  pre: Pages
  dec: Pages
  clock = 0
  admitted = 0
  cohortEnd = 0
  arrived = 0
  completed = 0
  outputs = 0
  waits = 0
  waste = 0
  frame = emptyStep()
  recent: Step[] = []
  ttft: number[] = []
  itl: number[] = []
  latency: number[] = []
  constructor(
    c: Cluster,
    plan: Plan,
    model: Model,
    workload?: { tasks: Task[]; pre: Pages; dec: Pages },
  ) {
    this.c = c
    if (plan.quota > allowed(c)) throw Error('KV quota exceeds available memory')
    this.plan = { ...plan }
    this.tasks = workload?.tasks ?? traffic(plan, model)
    const max = plan.mix === 1 ? 48 : 448
    this.pre =
      workload?.pre ?? new Pages(plan.quota, plan.size, c.split ? max - (plan.mix === 1 ? 16 : 64) : max)
    this.dec = workload?.dec ?? (c.split ? new Pages(plan.quota, plan.size, max) : this.pre)
    this.arrive()
  }
  get finished() {
    return this.completed === this.tasks.length
  }
  get pools() {
    return this.c.split ? [this.pre, this.dec] : [this.pre]
  }
  arrive() {
    while (this.arrived < this.tasks.length && this.tasks[this.arrived].arrival <= this.clock)
      this.arrived++
  }
  metrics() {
    return {
      rate: this.clock ? (1000 * this.outputs) / this.clock : 0,
      first: p95(this.ttft),
      gap: p95(this.itl),
      end: p95(this.latency),
      wait: this.waits,
      waste: this.frame.number
        ? this.waste / (this.frame.number * this.pools.length * this.plan.quota)
        : 0,
    }
  }
  private emit(r: Task, f: Step) {
    if (!r.sent) {
      r.first = this.clock
      this.ttft.push(r.first - r.arrival)
    } else this.itl.push(this.clock - r.last)
    r.last = this.clock
    r.sent++
    this.outputs++
    if (r.sent === r.length) {
      r.phase = 'done'
      r.end = this.clock
      this.latency.push(r.end - r.arrival)
      this.completed++
      this.dec.release(r.id)
      f.done.push(r.id)
    } else r.phase = this.c.split && r.sent === 1 ? 'move' : 'decode'
  }
  step() {
    if (this.finished) return
    const { plan, c, pre, dec } = this
    if (!this.active.length && this.admitted === this.arrived) {
      this.clock = this.tasks[this.admitted].arrival
      this.arrive()
    }
    const f = emptyStep()
    f.number = this.frame.number + 1
    for (const p of this.pools) p.begin()
    const block = (r: Task) => {
      f.blocked.push(r.id)
      r.blocked++
      this.waits++
    }
    const verify = this.verification
    verify?.begin()
    let remaining = this.active.filter((r) => r.phase === 'decode').length
    let history = 0
    for (const r of this.active) {
      if (r.phase !== 'decode') continue
      const next = r.prompt + r.sent
      const room = Math.floor((plan.budget - (verify?.positions ?? 0)) / remaining--)
      if (!(verify ? verify.reserve(dec, r, room) : dec.grow(r.id, next))) {
        block(r)
        continue
      }
      history += next
      f.decodes.push(r.id)
    }
    for (const r of this.active) {
      if (r.phase !== 'move') continue
      const reused = dec.match(r.id)
      if (!dec.grow(r.id, r.prompt, pre)) {
        block(r)
        continue
      }
      f.moves.push(r.id)
      f.transfer += (r.prompt - reused) * kvBytes
    }
    let left = plan.budget - (c.split ? 0 : (verify?.positions ?? f.decodes.length))
    if (!this.active.length && this.admitted === this.cohortEnd)
      this.cohortEnd = Math.min(this.arrived, this.admitted + plan.slots)
    const prefill = (r: Task) => {
      const prefix = r.read || pre.match(r.id)
      const n = Math.min(r.prompt - prefix, left)
      if (n === 0) return false
      if (!pre.grow(r.id, prefix + n)) {
        block(r)
        return false
      }
      if (r.start < 0) r.start = this.clock
      r.phase = 'prefill'
      r.read = prefix + n
      f.tokens += n
      left -= n
      f.prefills.push(r.id)
      return true
    }
    let blocked = false
    for (const r of this.active)
      if (r.phase === 'prefill' && !prefill(r)) {
        blocked = true
        break
      }
    while (
      !blocked &&
      (plan.continuous || this.admitted < this.cohortEnd) &&
      this.active.length < plan.slots &&
      this.admitted < this.arrived &&
      left > 0
    ) {
      const r = this.tasks[this.admitted]
      if (!prefill(r)) break
      f.added.push(r.id)
      this.active.push(r)
      this.admitted++
    }
    const n = f.decodes.length
    const p = pool(c, false),
      d = pool(c, true)
    const overhead = (gb: number) => Math.min(gb, 37 * c.bytes) / 2.5 + 0.35 + 0.122 * Math.log2(c.tp)
    const extra = this.expertCost?.(f)
    const preCost = (extra?.pre ?? 0) + f.tokens * (0.18 / c.tp + 0.015) * (1 + f.tokens / 4096)
    const decodeCost =
      n * (0.035 + (0.028 * 50) / c.ib) +
      (history * kvBytes) / 2.5e9 +
      (verify?.extraCost(overhead(d.weights), c.ib) ?? 0) +
      (extra?.dec ?? 0)
    const moveCost = f.transfer ? 0.008 + f.transfer / (c.ib * 1e6) : 0
    f.ms = c.split
      ? Math.max(
          f.tokens ? overhead(p.weights) + preCost : 0,
          n ? overhead(d.weights) + decodeCost : 0,
          moveCost,
        )
      : overhead(p.weights) + preCost + decodeCost
    if (!f.tokens && !n && !f.moves.length) throw Error('No progress in scheduler')
    this.clock += f.ms
    verify?.commit(dec)
    for (const p of this.pools) p.publish()
    this.waste += this.pools.reduce((v, p) => v + p.waste, 0)
    for (const id of f.moves) {
      pre.release(id)
      this.tasks[id].phase = 'decode'
    }
    for (const id of f.prefills) {
      const r = this.tasks[id]
      if (r.read === r.prompt) this.emit(r, f)
    }
    for (const id of f.decodes) {
      const count = verify?.issued.get(id)?.count ?? 1
      for (let i = 0; i < count; i++) this.emit(this.tasks[id], f)
    }
    this.active = this.active.filter((r) => r.phase !== 'done')
    this.arrive()
    f.freed = this.pools.reduce((v, p) => v + p.freed.length, 0)
    this.frame = f
    this.recent.push(f)
    if (this.recent.length > 36) this.recent.shift()
  }
  run(steps = Infinity) {
    for (let i = 0; i < steps && !this.finished; i++) this.step()
    return this
  }
}
export type Metrics = ReturnType<Scheduler['metrics']>
