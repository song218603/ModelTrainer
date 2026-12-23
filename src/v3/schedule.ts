import { dual, type Job, type Slot } from '../deepseek/dualpipe.ts'
import { chunks, capacity, type Config, type Sample } from './plan.ts'

export function measure(c: Config, { pl, net, b }: Sample) {
  const count = b.routes.length
  const skew = (Math.max(...pl.load) * c.ep) / (8 * count)
  const scale = (c.micro * c.seq) / count
  // FP8 dispatch + BF16 return. Assume 40 GB/s effective IB bandwidth per GPU.
  const ib = (scale * (net.dispatch + net.combine)) / 40e6
  const nv = (scale * net.nv * 7168 * 3) / ((c.chip === 'H800' ? 250 : 450) * 1e6)
  return { skew, ib, nv, copies: net.copies, forwarded: net.nv }
}
export type Load = ReturnType<typeof measure>
export function schedule(c: Config, loads: Load[]) {
  const n = c.micro * c.seq
  const link = c.chip === 'H800' ? 250 : 450
  const tp = (((4 * 2 * (c.tp - 1)) / c.tp) * n * 7168 * 2) / (link * 1e6)
  const boundary = (n * 7168 * 2) / 40e6
  const parts = chunks(c).map(({ first, end, dense, moe }) => {
    const layers = loads.slice(Math.max(0, first - 3), Math.max(0, end - 3))
    const skew = moe ? layers.reduce((a, x) => a + x.skew, 0) / moe : 1
    // Sample skew affects routed MLP work, not the attention or shared FFN.
    const active =
      dense * 0.58 + moe * (0.235 + 0.352 * (1 + 0.25 * (skew - 1))) + Number(end === 61) * 1.5
    const compute = (2 * active * n) / (420 * c.tp)
    const a2a = layers.reduce((s, l) => s + l.ib + l.nv, 0)
    const comm = a2a + tp * (end - first)
    return { first, end, compute, comm, a2a, skew }
  })
  function cost(j: Job, rank: number) {
    const p = j.dir ? c.pp - 1 - rank : rank
    const { compute, comm } = parts[p]
    const send = (j.kind === 'F' ? p !== c.pp - 1 : j.kind !== 'W' && p !== 0) ? boundary : 0
    return { compute: compute * (j.kind === 'B' ? 2 : 1), comm: (j.kind === 'W' ? 0 : comm) + send }
  }
  function duration(s: Slot) {
    const tasks = s.jobs.map((j) => cost(j, s.rank))
    const [a, b] = tasks
    if (!b) return a.compute + a.comm
    const serial = a.compute + b.compute + a.comm + b.comm
    return c.overlap
      ? serial - 0.8 * (Math.min(a.compute, b.comm) + Math.min(b.compute, a.comm))
      : serial
  }
  const pipeline = dual(c.pp, c.batches, c.overlap, duration)
  // Logical ring payload for dense and routed gradients, including both mirrored chunks.
  const sync = Math.max(
    ...capacity(c).map(({ params, optimizer }) => (4 * (params - optimizer / 12) * 1000) / 40),
  )
  const update = Math.max(
    ...capacity(c).map(({ params, optimizer }) => (params * 4 + optimizer * 2) / 1.5),
  )
  return { parts, pipeline, sync, update, ms: pipeline.span + sync + update }
}
