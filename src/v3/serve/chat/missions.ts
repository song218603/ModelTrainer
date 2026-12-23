import { options, scenario, supported, systemText, type Settings, type Message } from './conversation.ts'
import type { Dialogue } from './simulation.ts'

export const missions = [
  {
    name: '自由观察',
    task: '先点「到共享」查看多人的页表，再点「本轮结束」查看零引用页。试着清空 KV 后开始下一轮。',
    hint: '',
  },
  {
    name: '01　公共前缀失效',
    task: '业务把用户标记放在模板开头。保留标记，让三个用户同时引用同一物理页。',
    hint: '从首个 token 起就要完全匹配。把每人不同的标记放到稳定的系统指令后面。',
  },
  {
    name: '02　缓存反复淘汰',
    task: '六名用户反复追问。找到最小的可用配额，让淘汰归零，并复用至少 300 个历史 token。',
    hint: '观察黄色待复用页。空间不足时，先前轮次的页会在下一次追问之前被顶掉。',
  },
  {
    name: '03　助手忘记代号',
    task: '三人都能命中系统前缀，最后却记不起代号。用最多 160 token 的输入窗口，让三个人都答对。',
    hint: '对照已裁出的消息与仍在显存中的页。只扩大 KV 池无法让已经移出的消息再次进入输入。',
  },
]
export function config(lesson: number): Settings {
  return {
    cache: 2,
    layout: lesson === 1 ? 1 : 0,
    quota: lesson === 2 ? 256 : 768,
    users: lesson === 2 ? 6 : 3,
    window: lesson === 3 ? 112 : 224,
    size: 16,
  }
}
export function editable(lesson: number, k: keyof Settings) {
  return (
    !lesson ||
    (lesson === 1 && k === 'layout') ||
    (lesson === 2 && k === 'quota') ||
    (lesson === 3 && (k === 'quota' || k === 'window'))
  )
}
export type Chat = {
  open: boolean
  lesson: number
  settings: Settings
  system: string
  step: number
  user: number
  wins: boolean[]
  manual?: Message[]
  flush: number[]
}
export function initialChat(lesson = 0): Chat {
  return {
    open: true,
    lesson,
    settings: config(lesson),
    step: 0,
    user: 0,
    system: systemText,
    wins: [false, false, false],
    flush: [],
  }
}
export const script = (u: Chat) => u.manual ?? scenario(u.settings.users)
export function validChat(u: Chat) {
  if (!Number.isInteger(u.lesson) || !missions[u.lesson] || !u.settings) return false
  const init = config(u.lesson)
  return (
    typeof u.open === 'boolean' &&
    typeof u.system === 'string' &&
    u.system.length > 0 &&
    u.system.length <= 72 &&
    Number.isInteger(u.step) &&
    u.step >= 0 &&
    u.step <= 2048 &&
    Number.isInteger(u.user) &&
    u.user >= 0 &&
    u.user < u.settings.users &&
    Array.isArray(u.wins) &&
    u.wins.length === 3 &&
    u.wins.every((x) => typeof x === 'boolean') &&
    Array.isArray(u.flush) &&
    u.flush.length <= 32 &&
    u.flush.every((x) => Number.isInteger(x) && x >= 1 && x <= 32) &&
    (Object.keys(options) as (keyof Settings)[]).every(
      (k) => options[k].includes(u.settings[k]) && (editable(u.lesson, k) || u.settings[k] === init[k]),
    ) &&
    (u.manual === undefined ||
      (!u.lesson &&
        Array.isArray(u.manual) &&
        u.manual.length <= 32 &&
        u.manual.every(
          (v, i) =>
            v &&
            v.wave === i &&
            Number.isInteger(v.user) &&
            v.user >= 0 &&
            v.user < u.settings.users &&
            typeof v.text === 'string' &&
            v.text.length <= 28 &&
            supported(v.text),
        )))
  )
}
export function solved(u: Chat, d: Dialogue) {
  if (!d.s.finished) return false
  switch (u.lesson) {
    case 1:
      return u.settings.layout === 2 && d.peak >= 3
    case 2:
      return d.historyHits >= 300 && d.evictions === 0 && u.settings.quota <= 768
    case 3:
      return d.recalled === 3 && u.settings.window <= 160
    default:
      return false
  }
}
