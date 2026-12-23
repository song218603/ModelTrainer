import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'

import { simulatePD, workload, type Layout, type Run } from './engine.ts'
import { pageMap } from './pages.ts'
import { initialPD, hardware, splits, validPD, editable, objectives, type Session } from './settings.ts'
import { pdView } from './view.ts'
import './style.css'

export type Comparison = { plan: Layout; metrics: Run['metrics'] }
export function dispatch(c: Cluster, m: Model, u: Session, save: () => void) {
  let run: Run, pages: ReturnType<typeof pageMap>, baseline: Comparison
  let sweep: Comparison[] = []
  let hint = false,
    page = -1
  function rebuild(reset = false) {
    const a = u.plan,
      base = hardware(c, u.lesson)
    const requests = workload(a, m)
    run = simulatePD(base, a, requests)
    pages = pageMap(run, a.size)
    if (reset || !baseline) baseline = { plan: { ...a }, metrics: run.metrics }
    page = -1
    sweep = []
  }
  rebuild()
  const seek = (i: number) => {
    u.step = Math.max(0, Math.min(9, i))
    save()
  }
  const focus = (id: number, step = 4) => {
    page = -1
    u.focus = id
    seek(step)
  }
  function change(key: string, n: number) {
    if (key === 'focus') return focus(n)
    const k = key as keyof Layout
    if (!Object.hasOwn(u.plan, k) || !editable(u.lesson, k)) return
    const plan = { ...u.plan, [k]: n }
    if (k === 'nodes') {
      const viable = splits(hardware(c, u.lesson), n)
      if (!viable.length) return
      plan.pre = viable.reduce((p, t) => (Math.abs(t - n / 2) < Math.abs(p - n / 2) ? t : p))
    }
    const reset = ['users', 'mix', 'interval', 'nodes'].includes(k)
    const next = { ...u, plan, focus: reset ? 0 : u.focus, checked: false }
    if (!validPD(next, c)) return
    Object.assign(u, next)
    rebuild(reset)
    save()
  }
  function click(action: string, n: number) {
    switch (action) {
      case 'plevel':
        Object.assign(u, initialPD(c, n), { wins: u.wins })
        hint = false
        rebuild(true)
        break
      case 'phint':
        hint = !hint
        break
      case 'pcheck':
        u.checked = true
        if (u.lesson && objectives(u.lesson, run, u.plan).every((x) => x[1])) u.wins[u.lesson - 1] = true
        break
      case 'pbase':
        baseline = { plan: { ...u.plan }, metrics: run.metrics }
        break
      case 'psweep': {
        const a = u.plan,
          b = hardware(c, u.lesson)
        const requests = workload(a, m)
        sweep = splits(b, a.nodes)
          .map((pre) => {
            const plan = { ...a, pre }
            return { plan, metrics: simulatePD(b, plan, requests).metrics }
          })
          .sort((x, y) => x.metrics.latency - y.metrics.latency)
        break
      }
      case 'papply':
        return change('pre', n)
      case 'pnode': {
        const rows = run.rows.filter((r) => (n < u.plan.pre ? r.p === n : r.d === n - u.plan.pre))
        if (rows.length) return focus(rows.reduce((x, y) => (x.end > y.end ? x : y)).id)
        break
      }
      case 'pfind': {
        const f = [
          (r: Run['rows'][number]) => r.start - r.arrival,
          (r: Run['rows'][number]) => r.tx - r.first,
          (r: Run['rows'][number]) => r.startD - r.ack,
        ]
        const r = run.rows.reduce((x, y) => (f[n](x) > f[n](y) ? x : y))
        return focus(r.id, [0, 2, 6][n])
      }
      case 'ppage':
        page = n
        break
      case 'pjump':
        return seek(n)
      case 'step':
        return seek(u.step + 1)
      case 'pprev':
        return seek(u.step - 1)
    }
    save()
  }
  return {
    click,
    change,
    seek,
    finished: () => u.step === 9,
    view: (playing: boolean) => pdView(c, u, run, pages, baseline, sweep, hint, page, playing),
  }
}
