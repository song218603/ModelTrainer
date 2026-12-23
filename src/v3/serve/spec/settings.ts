import { defaults, options, type Plan, Scheduler } from '../batch/scheduler.ts'
import type { Cluster } from '../cluster.ts'
import { factors, type Model } from '../engine.ts'
import { example, type Tuning } from './trace.ts'
import { Verification } from './throughput.ts'

export const depths = [0, 1, 2, 4]
export const quality = [0.9, 0.65, 0.25]
export const levels = ['自由实验', '01　跨页回滚', '02　越猜越慢', '03　并发延迟']
export type Experiment = Tuning & {
  open: boolean
  lesson: number
  text: string
  step: number
  plan: Plan
  wins: boolean[]
  guess: number
}
export function initialExperiment(lesson = 0): Experiment {
  const plan = defaults()
  if (lesson >= 2) Object.assign(plan, { slots: 32, quota: 8192, budget: lesson === 3 ? 64 : 256 })
  return {
    open: true,
    text: example,
    lesson,
    step: 0,
    depth: lesson ? 4 : 1,
    quality: lesson === 2 ? 0.25 : 0.9,
    seed: 42,
    sample: 0,
    plan,
    wins: [false, false, false],
    guess: -1,
  }
}
export function validExperiment(v: Experiment) {
  if (!v.plan || !Number.isInteger(v.lesson) || !levels[v.lesson]) return false
  return (
    typeof v.open === 'boolean' &&
    typeof v.text === 'string' &&
    v.text.length <= 96 &&
    !!factors(v.text) &&
    Number.isInteger(v.step) &&
    v.step >= 0 &&
    v.step <= 160 &&
    depths.includes(v.depth) &&
    quality.includes(v.quality) &&
    [0, 1].includes(v.sample) &&
    Number.isInteger(v.seed) &&
    v.seed >= 0 &&
    v.seed <= 4294967295 &&
    Number.isInteger(v.guess) &&
    v.guess >= -1 &&
    v.guess <= 160 &&
    Array.isArray(v.wins) &&
    v.wins.length === 3 &&
    v.wins.every((a) => typeof a === 'boolean') &&
    (Object.keys(options) as (keyof Plan)[]).every((k) => options[k].includes(v.plan[k]))
  )
}
function measure(c: Cluster, m: Model, v: Experiment, depth: number, plan = v.plan) {
  const s = new Scheduler(c, plan, m)
  const verify = new Verification({ ...v, depth })
  s.verification = verify
  s.run()
  const { proposed, accepted, calls, rolled, freed, throttled, rejected } = verify
  return {
    depth,
    ...s.metrics(),
    proposed,
    accepted,
    calls,
    rolled,
    freed,
    throttled,
    rejected,
    outputs: s.outputs,
    peak: s.dec.peak,
    iterations: s.frame.number,
  }
}
export function compare(c: Cluster, m: Model, v: Experiment) {
  const rows = depths.map((k) => measure(c, m, v, k))
  const current = rows[depths.indexOf(v.depth)]
  const base = rows[0]
  const target = v.lesson === 3 ? measure(c, m, v, 1, { ...v.plan, budget: 256 }) : base
  const rate = Math.floor(target.rate * (v.lesson === 3 ? 0.96 : 0.98))
  const gap = Math.ceil(target.gap * 1.05)
  const pass =
    v.lesson === 2
      ? current.rate >= rate && current.rolled / current.outputs <= 0.85
      : v.lesson === 3 && !!v.depth && current.rate >= rate && current.gap <= gap
  return { rows, base, current, rate, gap, pass }
}
export type Comparison = ReturnType<typeof compare>
