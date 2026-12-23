import type { Model } from '../engine.ts'
import { pool, type Cluster } from '../cluster.ts'
import { capacity, spares, primary } from './placement.ts'
import { windows, compare, type Comparison } from './simulation.ts'
import { choices, initialExperts, hardware, validExperts, goals, type Session } from './settings.ts'
import { expertView } from './view.ts'
import './style.css'

export type Focus = {
  gpu: number
  expert: number
  token: number
  reverse: boolean
  hint: boolean
  target: number
}
export function balancing(c: Cluster, m: Model, u: Session, save: () => void) {
  let result: Comparison
  const x: Focus = { gpu: 0, expert: 0, token: 0, reverse: false, hint: false, target: -1 }
  const frame = () => result.run.frames[u.step]
  function expert(id: number) {
    x.expert = id
    const p = result.run.p
    const valid = spares(p).filter((g) => g !== primary(p, id))
    x.target = valid.includes(u.a.target) ? u.a.target : valid[0]
  }
  function inspect(gpu: number) {
    x.gpu = gpu
    const hits = [...frame().cards[gpu]].filter(([id]) => id < 256).sort((a, b) => b[1] - a[1])
    const resident = frame().map.hosts.findIndex((h) => h.includes(gpu))
    expert(hits[0]?.[0] ?? (resident < 0 ? x.expert : resident))
  }
  function auto() {
    const loads = frame().load
    inspect(loads.indexOf(Math.max(...loads)))
    x.token = 0
  }
  function rebuild() {
    result = compare(hardware(c, u.lesson), m, u.a)
    auto()
  }
  rebuild()
  function seek(n: number) {
    u.step = Math.min(windows - 1, Math.max(n, 0))
    auto()
    save()
  }
  function change(key: string, n: number) {
    if (key === 'target') {
      x.target = n
      return
    }
    if (key === 'token') {
      x.token = n
      return
    }
    if (key === 'expert') {
      expert(n)
      x.gpu = frame().map.hosts[n][0]
      return
    }
    const a = { ...u.a, plan: { ...u.a.plan } }
    if (key === 'users' || key === 'mix') a.plan[key] = n
    else if (Object.hasOwn(choices, key)) a[key as keyof typeof choices] = n
    else return
    if (key === 'stage' || !a.copies) {
      a.pin = a.target = -1
      const cap = capacity(hardware(c, u.lesson), pool(hardware(c, u.lesson), !!a.stage))
      a.copies = Math.min(a.copies, cap)
    }
    if (!validExperts({ ...u, a }, c)) return
    u.a = a
    u.checked = false
    rebuild()
    save()
  }
  function click(action: string, n: number) {
    switch (action) {
      case 'elevel':
        Object.assign(u, initialExperts(n), { wins: u.wins })
        x.hint = false
        x.reverse = false
        rebuild()
        break
      case 'step':
        return seek(u.step + 1)
      case 'eback':
        return seek(u.step - 1)
      case 'ewindow':
        return seek(n)
      case 'elane': {
        const lane = frame().traces[x.token].lanes[n]
        inspect(lane.dest)
        if (lane.id < 256) expert(lane.id)
        break
      }
      case 'egpu':
        inspect(n)
        break
      case 'eexpert':
        return change('expert', n)
      case 'ehost':
        x.gpu = n
        break
      case 'ehot':
        auto()
        break
      case 'ereverse':
        x.reverse = !!n
        break
      case 'ehint':
        x.hint = !x.hint
        break
      case 'epin':
      case 'efree': {
        const pin = action === 'epin' ? x.expert : -1
        const target = pin < 0 ? -1 : x.target
        const a = { ...u.a, pin, target }
        if (!validExperts({ ...u, a }, c)) return
        u.a = a
        rebuild()
        if (pin >= 0) {
          expert(pin)
          x.gpu = target
        }
        break
      }
      case 'echeck':
        u.checked = true
        if (u.lesson && goals(u, result).every((g) => g[1])) u.wins[u.lesson - 1] = true
        break
    }
    save()
  }
  return {
    seek,
    finished: () => u.step === windows - 1,
    change,
    click,
    view: (playing: boolean) => expertView(hardware(c, u.lesson), u, result, x, playing),
  }
}
