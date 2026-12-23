import { defaults, Scheduler, type Task } from '../batch/scheduler.ts'
import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { PrefixPool } from './cache.ts'
import { buildTurns, type Settings, type Message, type Turn } from './conversation.ts'

export class Dialogue {
  turns: Turn[]
  pre: PrefixPool
  dec: PrefixPool
  s: Scheduler
  computed = 0
  transfer = 0
  flushed = false
  flush: number[]
  constructor(
    c: Cluster,
    model: Model,
    config: Settings,
    messages: Message[],
    system: string,
    flush: number[] = [],
  ) {
    this.flush = flush
    const split = !!c.split
    this.turns = buildTurns(messages, system, config, model, split)
    this.pre = new PrefixPool(this.turns, config, split)
    this.dec = split ? new PrefixPool(this.turns, config, false) : this.pre
    const tasks = this.turns.map(
      (t): Task => ({
        id: t.id,
        arrival: Infinity,
        prompt: t.input,
        length: t.tokens.length - t.input,
        read: 0,
        sent: 0,
        phase: 'wait',
        start: -1,
        first: -1,
        last: -1,
        end: -1,
        blocked: 0,
      }),
    )
    this.s = new Scheduler(
      c,
      {
        ...defaults(),
        users: tasks.length,
        budget: 128,
        slots: config.users,
        size: config.size,
        quota: config.quota,
      },
      model,
      { tasks, pre: this.pre, dec: this.dec },
    )
    this.admit()
  }
  get pools() {
    return this.s.c.split ? [this.pre, this.dec] : [this.pre]
  }
  // One user warms the first block before peers arrive. Later waves follow the previous replies.
  private admit() {
    const { s, turns } = this
    const i = s.completed
    if (s.finished || s.tasks[i].arrival !== Infinity) return
    for (let j = i; j < turns.length && turns[j].wave === turns[i].wave; j++)
      s.tasks[j].arrival = s.clock + (j > 0 && !turns[j].wave ? 0.01 : 0)
    s.arrive()
  }
  step() {
    if (this.s.finished) return
    this.admit()
    this.s.step()
    this.flushed = false
    if (
      !this.s.active.length &&
      this.s.completed === this.s.arrived &&
      this.flush.includes(this.s.completed)
    ) {
      for (const p of this.pools) p.clearIdle()
      this.flushed = true
    }
    this.computed += this.s.frame.tokens
    this.transfer += this.s.frame.transfer
  }
  run(limit = Infinity) {
    while (!this.s.finished && this.s.frame.number < limit) this.step()
    return this
  }
  get evictions() {
    return this.pools.reduce((v, p) => v + p.evictions, 0)
  }
  get peak() {
    return Math.max(...this.pools.map((p) => p.peakRefs))
  }
  get reused() {
    return Array.from(this.pre.hits.values()).reduce((n, bs) => n + bs.length * this.pre.size, 0)
  }
  get historyHits() {
    let n = 0
    for (const [id, blocks] of this.pre.hits) {
      const t = this.turns[id]
      if (t.included.length)
        n += Math.max(
          0,
          Math.min(t.input - Array.from(t.text).length - 2, blocks.length * this.pre.size) - t.publicEnd,
        )
    }
    return n
  }
  get rate() {
    return this.reused / Math.max(1, this.reused + this.computed)
  }
  get recalled() {
    return new Set(
      this.turns.filter((t) => t.recalled && this.s.tasks[t.id].phase === 'done').map((t) => t.user),
    ).size
  }
}
