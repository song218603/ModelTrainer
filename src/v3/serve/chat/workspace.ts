import type { Cluster } from '../cluster.ts'
import type { Model } from '../engine.ts'
import { options, supported, type Settings } from './conversation.ts'
import { editable, initialChat, script, solved, type Chat } from './missions.ts'
import { Dialogue } from './simulation.ts'
import { chatView } from './view.ts'
import './style.css'

export function conversations(c: Cluster, m: Model, u: Chat, save: () => void) {
  const build = () => new Dialogue(c, m, u.settings, script(u), u.system, u.flush)
  let d = build().run(u.step),
    pool = 0,
    block = -1,
    hint = false
  let baseline: Dialogue | undefined
  function sync() {
    u.step = d.s.frame.number
    if (solved(u, d)) u.wins[u.lesson - 1] = true
    if (!d.pools[pool].blocks.has(block)) block = -1
    save()
  }
  function seek(n: number) {
    if (n <= u.step) {
      d = build()
      baseline = undefined
      pool = 0
      block = -1
    }
    d.run(Math.max(0, n))
    sync()
  }
  function reset(lesson: number, manual = false) {
    if (u.manual?.length && !confirm('切换场景会替换当前的手动对话记录。继续吗？')) return
    const wins = u.wins
    delete u.manual
    Object.assign(u, initialChat(lesson), { wins })
    if (manual) u.manual = []
    hint = false
    seek(0)
  }
  function change(key: string, n: number) {
    const k = key as keyof Settings
    if (!Object.hasOwn(options, k) || !editable(u.lesson, k) || !options[k].includes(n)) return
    if (u.manual?.length && key === 'users') return
    u.settings[k] = n
    if (u.user >= u.settings.users) u.user = 0
    u.flush = []
    seek(0)
  }
  function click(action: string, n: number) {
    switch (action) {
      case 'clesson':
        reset(n)
        return
      case 'cmanual':
        reset(0, true)
        return
      case 'creset':
        reset(u.lesson, !!u.manual)
        return
      case 'chint':
        hint = !hint
        return
      case 'cuser':
        u.user = n
        block = -1
        save()
        return
      case 'cpool':
        pool = n
        block = -1
        return
      case 'cblock':
        block = n
        return
      case 'cback':
        seek(u.step - 1)
        return
      case 'cend':
        seek(Infinity)
        return
      case 'cclear':
        if (d.s.active.length || !d.s.completed || d.s.completed !== d.s.arrived || d.flushed) return
        u.flush.push(d.s.completed)
        seek(u.step)
        return
      case 'cwave':
        do {
          d.step()
        } while (!d.s.finished && (d.s.active.length || d.s.completed !== d.s.arrived))
        break
      case 'cshare':
      case 'cevict': {
        const share = action === 'cshare'
        while (!d.s.finished) {
          d.step()
          const i = d.pools.findIndex((p) =>
            share
              ? [...p.blocks.values()].some((e) => e.refs.size >= 2)
              : p.events.some((e) => e.type === '淘汰'),
          )
          if (i < 0) continue
          pool = i
          block = share
            ? [...d.pools[i].blocks].find(([, e]) => e.refs.size >= 2)![0]
            : d.pools[i].events.find((e) => e.type === '淘汰')!.block
          if (share) u.user = d.turns[d.pools[i].blocks.get(block)!.refs.values().next().value!].user
          break
        }
        break
      }
      case 'step':
        d.step()
        break
    }
    sync()
  }
  function submit(form: HTMLFormElement) {
    const text = form.querySelector<HTMLInputElement>('#ccPrompt')!.value.trim()
    const system = form.querySelector<HTMLInputElement>('#ccHeader')?.value.trim() ?? u.system
    if (
      !u.manual ||
      !d.s.finished ||
      u.manual.length >= 32 ||
      !system ||
      system.length > 72 ||
      text.length > 28 ||
      !supported(text)
    )
      return false
    u.system = system
    u.manual.push({ wave: u.manual.length, user: u.user, text })
    const step = u.step
    seek(step)
    seek(Infinity)
    return true
  }
  function view(playing: boolean) {
    if (d.s.finished && d.turns.length && !baseline)
      baseline = new Dialogue(c, m, { ...u.settings, cache: 0 }, script(u), u.system).run()
    return chatView(d, u, pool, block, playing, hint, baseline)
  }
  return { view, submit, click, seek, change, finished: () => d.s.finished }
}
