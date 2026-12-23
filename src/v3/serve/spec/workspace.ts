import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { options, type Plan } from '../batch/scheduler.ts'
import {
  compare,
  depths,
  initialExperiment,
  quality,
  type Experiment,
  type Comparison,
} from './settings.ts'
import { trace, type Trace } from './trace.ts'
import { specView } from './view.ts'
import './style.css'

export function speculation(
  c: Cluster,
  m: Model,
  u: Experiment,
  current: () => { text?: string; plan?: Plan },
  save: () => void,
) {
  let playback: Trace, report: Comparison | undefined
  let inspect = -1
  function rebuild() {
    playback = trace(m, c, u.text, u, u.lesson === 1)
    inspect = -1
    report = undefined
    u.step = Math.min(u.step, playback.moments.length - 1)
  }
  rebuild()
  const boundary = () => playback.moments.findIndex((x) => x.phase === 'commit') - 1
  const locked = () => u.lesson === 1 && u.guess !== playback.rounds[0].keep
  const finished = () => u.step === (locked() ? boundary() : playback.moments.length - 1)
  function seek(n: number) {
    u.step = Math.min(Math.max(0, n), locked() ? boundary() : playback.moments.length - 1)
    inspect = -1
    save()
  }
  function change(key: string, n: number) {
    if (key === 'depth' && depths.includes(n)) u.depth = n
    else if (key === 'quality' && quality.includes(n)) u.quality = n
    else if (key === 'sample' && [0, 1].includes(n)) u.sample = n
    else if (Object.hasOwn(options, key) && options[key as keyof Plan].includes(n)) {
      u.plan[key as keyof Plan] = n
      report = undefined
      save()
      return
    } else return
    u.step = 0
    rebuild()
    save()
  }
  function select(i: number, inherit = false) {
    const wins = u.wins
    Object.assign(u, initialExperiment(i), { wins })
    if (!i) {
      u.text = current().text ?? u.text
      if (inherit) u.plan = { ...(current().plan ?? u.plan) }
    }
    rebuild()
    save()
  }
  function click(action: string, n: number) {
    switch (action) {
      case 'slevel':
        select(n)
        break
      case 'sload':
        select(0, true)
        break
      case 'step':
        seek(u.step + 1)
        break
      case 'sback':
        seek(u.step - 1)
        break
      case 'sjump':
        seek(n)
        break
      case 'send':
        seek(playback.moments.length - 1)
        break
      case 'sinspect':
        inspect = n
        break
      case 'sseed':
        u.seed = (u.seed + 1) >>> 0
        u.step = 0
        rebuild()
        save()
        break
      case 'sreject': {
        const k = playback.moments.findIndex(
          (x, i) =>
            i > u.step && x.phase === 'check' && !playback.rounds[x.round].checks[x.count - 1].ok,
        )
        if (k >= 0) seek(k)
        break
      }
      case 'sanswer':
        if (locked() && u.step === boundary()) {
          u.guess = n
          if (!locked()) {
            u.wins[0] = true
            seek(u.step + 1)
          }
          save()
        }
        break
      case 'sbench':
        report = compare(c, m, u)
        if (report.pass) u.wins[u.lesson - 1] = true
        save()
        break
    }
  }
  return {
    change,
    click,
    seek,
    finished,
    view: (playing: boolean) => specView(u, playback, inspect, playing, report, locked() && finished()),
  }
}
