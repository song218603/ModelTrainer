import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { editable, initialPlan, targets, type Session } from './missions.ts'
import { options, Scheduler, type Plan, type Metrics } from './scheduler.ts'
import { batchView, initialFocus } from './view.ts'

export function laboratory(c: Cluster, m: Model, u: Session, save: () => void) {
  let s = new Scheduler(c, u.plan, m).run(u.step)
  let goal = targets(u.lesson, c, m)
  let other: Metrics | undefined
  let a = initialFocus()
  function follow() {
    a.group = Math.floor(u.selected / 32)
    const pool = s.pools.findIndex((p) => p.tables.has(u.selected))
    if (pool >= 0) a.pool = pool
    const table = s.pools[a.pool].tables.get(u.selected)
    a.block = -1
    a.page = Math.floor((table?.at(-1) ?? 0) / 64)
  }
  follow()
  function sync() {
    u.step = s.frame.number
    if (s.finished && goal?.meets(s.metrics())) u.wins[u.lesson - 1] = true
    const index = s.pools.findIndex((p) => p.tables.has(u.selected))
    if (index >= 0 && index !== a.pool) follow()
    if (a.block >= 0 && s.pools[a.pool].owner[a.block] !== u.selected) a.block = -1
    save()
  }
  function seek(n: number) {
    if (n <= u.step) {
      s = new Scheduler(c, u.plan, m)
      a = initialFocus()
      other = undefined
    }
    s.run(Math.max(0, n - s.frame.number))
    follow()
    sync()
  }
  function select(id: number) {
    u.selected = id
    follow()
    save()
  }
  function change(key: string, n: number) {
    if (key === 'group') {
      select(n * 32)
      return
    }
    if (key === 'page') {
      a.page = n
      a.block = -1
      return
    }
    const k = key as keyof Plan
    if (!Object.hasOwn(options, k) || !options[k].includes(n) || !editable(u.lesson, k)) return
    u.plan[k] = n
    u.selected = 0
    seek(0)
  }
  function click(action: string, n: number) {
    switch (action) {
      case 'blesson':
      case 'breset':
        u.lesson = action === 'blesson' ? n : u.lesson
        u.plan = initialPlan(u.lesson)
        goal = targets(u.lesson, c, m)
        u.selected = 0
        seek(0)
        return
      case 'step':
        s.step()
        sync()
        return
      case 'bback':
        seek(Math.max(0, u.step - 1))
        return
      case 'bseek':
        seek(n)
        return
      case 'bend':
        seek(Infinity)
        return
      case 'bfinish':
        do {
          s.step()
        } while (!s.finished && !s.frame.done.length)
        sync()
        return
      case 'bchange':
        do {
          s.step()
        } while (!s.finished && !s.frame.freed)
        sync()
        return
      case 'bhint':
        a.hint = !a.hint
        return
      case 'bid':
        select(n)
        return
      case 'bbusy':
        if (s.active.length) select(s.active[0].id)
        return
      case 'bpool':
        a.pool = n
        a.page = 0
        a.block = -1
        return
      case 'bblock': {
        const id = s.pools[a.pool].owner[n]
        if (id >= 0) select(id)
        a.page = Math.floor(n / 64)
        a.block = n
      }
    }
  }
  function view(playing: boolean) {
    if (s.finished && !goal && !other)
      other = new Scheduler(c, { ...u.plan, continuous: 1 - u.plan.continuous }, m).run().metrics()
    return batchView(s, u, a, playing, goal, other)
  }
  return { view, change, click, seek, finished: () => s.finished }
}
